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
];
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
