import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { RestSender } from "../dist/sender.js";

const duration = Number(process.env.BENCH_DURATION_MS ?? 300);
const iterations = Number(process.env.BENCH_ALLOCATION_ITERATIONS ?? 50_000);
const rounds = Number(process.env.BENCH_ROUNDS ?? 3);
for (const value of [duration, iterations, rounds]) {
  assert.ok(Number.isSafeInteger(value) && value > 0, "Expected positive benchmark settings");
}
const sampler = process.versions.bun
  ? undefined
  : (await import("./allocations.mjs")).measureAllocations;
const sender = new RestSender();
const ctx = { requestId: "bench", startTime: 0, meta: {}, state: {} };
const input = { protocol: "rest", input: { method: "GET", url: "/bench" } };
const bytes = new Uint8Array([42]);
const response = { status: 200, headers: {}, body: bytes };
const transport = { execute: () => Promise.resolve(response) };
const prepared = sender.prepare(input, ctx);
const signalPrepared = sender.prepare({ ...input, signal: new AbortController().signal }, ctx);
const arrayResponse = { ...response, body: bytes.buffer };
const arrayTransport = { execute: () => Promise.resolve(arrayResponse) };
const stringResponse = { ...response, body: "text" };
const stringTransport = { execute: () => Promise.resolve(stringResponse) };
const streamPrepared = sender.prepare({ ...input, input: { ...input.input, stream: true } }, ctx);
const signalStreamPrepared = { ...streamPrepared, signal: new AbortController().signal };
const streamTransport = {
  execute: () =>
    Promise.resolve({
      ...response,
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(bytes);
          controller.close();
        },
      }),
    }),
};
const chunkCount = 32;
const chunkedTransport = {
  execute() {
    let remaining = chunkCount;
    return Promise.resolve({
      ...response,
      body: new ReadableStream({
        pull(controller) {
          controller.enqueue(bytes);
          if (--remaining === 0) controller.close();
        },
      }),
    });
  },
};
/**
 * @ru Создаёт одинаковые отменяемые источники для сравнения с REST-обёрткой и без неё.
 * @en Creates equivalent cancellable sources for comparison with and without REST wrapping.
 * @param {number} count - Number of chunks emitted before completion.
 * @param {boolean} declareBinding - Whether to expose the bodySignal guarantee, without changing source behavior.
 * @returns A synthetic transport that releases its abort listener on completion or cancellation.
 */
function signalBoundTransport(count, declareBinding = true) {
  return {
    execute(request) {
      let remaining = count;
      let onAbort;
      const cleanup = () => request.signal.removeEventListener("abort", onAbort);
      const body = new ReadableStream({
        start(controller) {
          onAbort = () => {
            controller.error(request.signal.reason);
            cleanup();
          };
          if (request.signal.aborted) onAbort();
          else request.signal.addEventListener("abort", onAbort);
        },
        pull(controller) {
          controller.enqueue(bytes);
          if (--remaining === 0) {
            cleanup();
            controller.close();
          }
        },
        cancel: cleanup,
      });
      return Promise.resolve({
        ...response,
        body,
        bodySignal: declareBinding ? request.signal : undefined,
      });
    },
  };
}
const boundSingleTransport = signalBoundTransport(1);
const boundChunkedTransport = signalBoundTransport(chunkCount);
const wrappedSingleTransport = signalBoundTransport(1, false);
const wrappedChunkedTransport = signalBoundTransport(chunkCount, false);
/**
 * @ru Проверяет число и идентичность чанков вне измеряемого участка.
 * @en Validates chunk count and identity outside measured regions.
 * @param {() => Promise<{ body: ReadableStream }>} operation - Operation returning a streaming response.
 * @param {number} expectedChunks - Expected number of chunks.
 * @returns A promise resolved after validation and reader lock release.
 */
async function validateStream(operation, expectedChunks) {
  const result = await operation();
  const reader = result.body.getReader();
  let count = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      assert.equal(value, bytes, "Stream binding must preserve chunk identity");
      count++;
    }
  } finally {
    reader.releaseLock();
  }
  assert.equal(count, expectedChunks);
}
async function drain(response) {
  const reader = response.body.getReader();
  try {
    while (!(await reader.read()).done) {}
  } finally {
    reader.releaseLock();
  }
  return response;
}
const cases = [
  ["control / resolved response", () => Promise.resolve(response)],
  ["transport.execute / bytes", () => transport.execute(prepared)],
  ["async wrapper / bytes", async () => await transport.execute(prepared)],
  ["sender.send / bytes", () => sender.send(prepared, transport, ctx)],
  ["sender.send / bytes + signal", () => sender.send(signalPrepared, transport, ctx)],
  ["sender.send / ArrayBuffer", () => sender.send(prepared, arrayTransport, ctx)],
  ["sender.send / string", () => sender.send(prepared, stringTransport, ctx)],
  ["transport / stream + consume", async () => drain(await streamTransport.execute())],
  [
    "sender.send / stream + consume",
    async () => drain(await sender.send(streamPrepared, streamTransport, ctx)),
  ],
  [
    "sender.send / stream + signal + consume",
    async () => drain(await sender.send(signalStreamPrepared, streamTransport, ctx)),
  ],
  ["transport / 32 chunks + consume", async () => drain(await chunkedTransport.execute())],
  [
    "sender.send / 32 chunks + consume",
    async () => drain(await sender.send(streamPrepared, chunkedTransport, ctx)),
  ],
  [
    "sender.send / 32 chunks + signal + consume",
    async () => drain(await sender.send(signalStreamPrepared, chunkedTransport, ctx)),
  ],
  [
    "sender.send / wrapped bound 1 chunk + consume",
    async () => drain(await sender.send(signalStreamPrepared, wrappedSingleTransport, ctx)),
  ],
  [
    "sender.send / wrapped bound 32 chunks + consume",
    async () => drain(await sender.send(signalStreamPrepared, wrappedChunkedTransport, ctx)),
  ],
  [
    "sender.send / bound 1 chunk + signal + consume",
    async () => drain(await sender.send(signalStreamPrepared, boundSingleTransport, ctx)),
  ],
  [
    "sender.send / bound 32 chunks + signal + consume",
    async () => drain(await sender.send(signalStreamPrepared, boundChunkedTransport, ctx)),
  ],
];
for (const [source, count] of [
  [boundSingleTransport, 1],
  [boundChunkedTransport, chunkCount],
  [wrappedSingleTransport, 1],
  [wrappedChunkedTransport, chunkCount],
]) {
  await validateStream(() => sender.send(signalStreamPrepared, source, ctx), count);
}
for (const source of [streamTransport, chunkedTransport]) {
  const count = source === streamTransport ? 1 : chunkCount;
  await validateStream(() => source.execute(), count);
  for (const request of [streamPrepared, signalStreamPrepared]) {
    await validateStream(() => sender.send(request, source, ctx), count);
  }
}
assert.equal(await sender.send(prepared, transport, ctx), response);
assert.deepEqual((await sender.send(prepared, arrayTransport, ctx)).body, bytes);
assert.equal((await sender.send(prepared, stringTransport, ctx)).body, "text");
let sink;
async function measure(operation) {
  const start = performance.now();
  let count = 0;
  do {
    for (let i = 0; i < 128; i++) sink = await operation();
    count += 128;
  } while (performance.now() - start < duration);
  return (count * 1000) / (performance.now() - start);
}
const results = [];
for (let round = 0; round < rounds; round++) {
  for (const [scenario, operation] of round % 2 ? [...cases].reverse() : cases) {
    await measure(operation);
    const rate = await measure(operation);
    // Match protocol.mjs: retain results inside an async measurement callback.
    const allocations = sampler
      ? await sampler(async () => {
          sink = await operation();
        }, iterations)
      : undefined;
    results.push({ scenario, rate, allocations });
  }
}
const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
console.log(
  `REST sender breakdown | ${process.versions.bun ? `Bun ${process.versions.bun}` : process.version} | ${rounds} rounds`,
);
console.log(
  "Synthetic transport, no network. Stream cases include creation and full consumption. Sampled allocations include async harness overhead; rows are not additive.",
);
console.table(
  cases.map(([scenario]) => {
    const rows = results.filter((row) => row.scenario === scenario);
    return {
      scenario,
      "median ops/s": Math.round(median(rows.map((row) => row.rate))),
      "sampled B/op": sampler
        ? Number(median(rows.map((row) => row.allocations.bytesPerOperation)).toFixed(2))
        : "n/a",
    };
  }),
);
if (sampler) {
  for (const [scenario] of cases) {
    const rows = results.filter((row) => row.scenario === scenario);
    const sites = new Map();
    for (const row of rows)
      for (const site of row.allocations.topSites) {
        const key = `${site.url}:${site.line}:${site.functionName}`;
        sites.set(key, site);
      }
    console.log(scenario);
    console.table(
      [...sites.entries()]
        .map(([key, site]) => ({
          function: site.functionName,
          file: site.url,
          line: site.line,
          "sampled B/op": Number(
            median(
              rows.map(
                (row) =>
                  (row.allocations.topSites.find(
                    (item) => `${item.url}:${item.line}:${item.functionName}` === key,
                  )?.sampledBytes ?? 0) / iterations,
              ),
            ).toFixed(2),
          ),
        }))
        .sort((a, b) => b["sampled B/op"] - a["sampled B/op"])
        .slice(0, 5),
    );
  }
}
assert.ok(sink);
