import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { RestSender } from "../dist/sender.js";

function positiveInteger(name, fallback) {
  const value = Number(process.env[name] ?? fallback);
  assert.ok(Number.isSafeInteger(value) && value > 0, `${name} must be a positive safe integer`);
  return value;
}

const duration = positiveInteger("BENCH_DURATION_MS", 300);
const rounds = positiveInteger("BENCH_ROUNDS", 3);
// Bound total reads under the allocation profiler, not just the number of streams.
const allocationReads = positiveInteger("BENCH_ALLOCATION_READS", 50_000);
const sampler =
  process.versions.bun || process.versions.deno
    ? undefined
    : (await import("./allocations.mjs")).measureAllocations;
const sender = new RestSender();
const ctx = { requestId: "stream-scaling", startTime: 0, meta: {}, state: {} };
const request = { protocol: "rest", input: { method: "GET", url: "/bench", stream: true } };
const prepared = sender.prepare(request, ctx);
const signalPrepared = sender.prepare({ ...request, signal: new AbortController().signal }, ctx);
// Reuse payload bytes to isolate stream/protocol overhead from payload allocation.
const chunk = new Uint8Array(1024);
chunk.fill(42);

function makeTransport(chunks) {
  return {
    execute() {
      let produced = 0;
      const body = new ReadableStream({
        pull(controller) {
          if (produced < chunks) {
            controller.enqueue(chunk);
            produced++;
          }
          if (produced === chunks) controller.close();
        },
      });
      return Promise.resolve({ status: 200, headers: {}, body });
    },
  };
}

async function drain(response) {
  const reader = response.body.getReader();
  let bytes = 0;
  try {
    while (true) {
      const result = await reader.read();
      if (result.done) break;
      bytes += result.value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  return bytes;
}

const cases = [];
for (const chunks of [0, 1, 32, 1024]) {
  const transport = makeTransport(chunks);
  for (const [backend, execute] of [
    ["transport", () => transport.execute(prepared)],
    ["REST", () => sender.send(prepared, transport, ctx)],
    ["REST + signal", () => sender.send(signalPrepared, transport, ctx)],
  ]) {
    const operation = async () => drain(await execute());
    const iterations = Math.max(32, Math.floor(allocationReads / Math.max(1, chunks)));
    const scenario = `${backend} / ${chunks} chunks`;
    assert.equal(await operation(), chunks * chunk.byteLength, scenario);
    cases.push({ scenario, backend, chunks, operation, iterations });
  }
}

let sink = 0;
async function measure(spec) {
  const start = performance.now();
  let count = 0;
  do {
    // Small batches keep long-stream runs near the requested measurement duration.
    for (let i = 0; i < 8; i++) sink = await spec.operation();
    count += 8;
  } while (performance.now() - start < duration);
  assert.equal(sink, spec.chunks * chunk.byteLength, spec.scenario);
  return (count * 1000) / (performance.now() - start);
}

const results = [];
for (let round = 0; round < rounds; round++) {
  for (const spec of round % 2 ? [...cases].reverse() : cases) {
    await measure(spec);
    const rate = await measure(spec);
    const allocations = sampler
      ? await sampler(async () => {
          sink = await spec.operation();
        }, spec.iterations)
      : undefined;
    assert.equal(sink, spec.chunks * chunk.byteLength, spec.scenario);
    results.push({ scenario: spec.scenario, rate, allocations });
  }
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}
const rounded = (value) => Number(value.toFixed(2));
const runtime = process.versions.bun
  ? `Bun ${process.versions.bun}`
  : process.versions.deno
    ? `Deno ${process.versions.deno}`
    : `Node ${process.version}`;
console.log(`REST stream scaling | ${runtime} | ${rounds} rounds | ${duration} ms`);
console.log(
  "No network. Pull-driven source, reused 1 KiB payload, stream creation and full consumption included.",
);
console.log(
  "Signal and prepared requests are reused; controller creation and request preparation are excluded.",
);
console.log(
  "B/stream includes async harness overhead. B/chunk and µs/chunk are amortized totals, not marginal per-read costs.",
);
console.log(
  "Sampled allocation is a statistical V8 heap estimate, not retained memory or exact allocation counts.",
);
console.table(
  cases.map((spec) => {
    const rows = results.filter((row) => row.scenario === spec.scenario);
    const rate = median(rows.map((row) => row.rate));
    const bytes = sampler
      ? median(rows.map((row) => row.allocations.bytesPerOperation))
      : undefined;
    return {
      backend: spec.backend,
      chunks: spec.chunks,
      "streams/s": Math.round(rate),
      "µs/stream": rounded(1e6 / rate),
      "µs/chunk": spec.chunks ? rounded(1e6 / rate / spec.chunks) : "n/a",
      "sampled B/stream": bytes === undefined ? "n/a" : rounded(bytes),
      "sampled B/chunk": bytes === undefined || !spec.chunks ? "n/a" : rounded(bytes / spec.chunks),
      "allocation streams/round": sampler ? spec.iterations : "n/a",
    };
  }),
);

if (sampler && process.env.BENCH_SITES === "1") {
  for (const spec of cases) {
    const rows = results.filter((row) => row.scenario === spec.scenario);
    const sites = new Map();
    const key = (site) => `${site.url}:${site.line}:${site.functionName}`;
    for (const row of rows) {
      for (const site of row.allocations.topSites) sites.set(key(site), site);
    }
    console.log(spec.scenario);
    console.table(
      [...sites]
        .map(([id, site]) => ({
          function: site.functionName,
          file: site.url,
          line: site.line,
          "sampled B/stream": rounded(
            median(
              rows.map(
                (row) =>
                  (row.allocations.topSites.find((item) => key(item) === id)?.sampledBytes ?? 0) /
                  spec.iterations,
              ),
            ),
          ),
        }))
        .sort((a, b) => b["sampled B/stream"] - a["sampled B/stream"])
        .slice(0, 5),
    );
  }
}
