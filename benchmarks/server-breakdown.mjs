import { performance } from "node:perf_hooks";
import { RestReceiver } from "../dist/receiver.js";

// Run `bun x tsc` first. No sockets, transport, core, or plugins are measured.
const duration = Number(process.env.BENCH_DURATION_MS ?? 500);
const iterations = Number(process.env.BENCH_ALLOCATION_ITERATIONS ?? 100_000);
const rounds = Number(process.env.BENCH_ROUNDS ?? 3);
for (const value of [duration, iterations, rounds]) {
  if (!Number.isSafeInteger(value) || value <= 0)
    throw new Error("Expected positive integer benchmark settings.");
}
const ctx = { requestId: "bench", startTime: 0, meta: {}, state: {} };
const text = '{"ok":true}';
const bytes = new TextEncoder().encode(text);
const decoder = new TextDecoder();
const mixedHeaders = {
  "Content-Type": "application/json",
  "X-Token": "abc",
  Accept: "application/json",
};
const lowerHeaders = {
  "content-type": "application/json",
  "x-token": "abc",
  accept: "application/json",
};
const raw = { protocol: "rest", method: "POST", url: "/bench", headers: mixedHeaders, body: bytes };
const lower = { ...raw, headers: lowerHeaders };
const stringBody = { ...raw, body: text };
const noBody = { ...raw, body: undefined };
const query = { ...raw, url: "/bench?tag=a&tag=b&q=hello+world" };
const response = { body: { ok: true } };
const encoded = { body: bytes, headers: lowerHeaders };
const receiver = new RestReceiver({ handler: () => ({ body: { ok: true } }) });
const parsed = receiver.receive(raw, ctx);
const pipeline = (request) =>
  receiver.respond(receiver.handle(receiver.receive(request, ctx), ctx), ctx);
const cases = [
  ["receive / no body, no query", () => receiver.receive(noBody, ctx)],
  ["receive / JSON string", () => receiver.receive(stringBody, ctx)],
  ["receive / JSON Uint8Array, mixed headers", () => receiver.receive(raw, ctx)],
  ["receive / JSON Uint8Array, lower headers", () => receiver.receive(lower, ctx)],
  ["receive / JSON + repeated query", () => receiver.receive(query, ctx)],
  ["handle / allocating application handler", () => receiver.handle(parsed, ctx)],
  ["respond / JSON, no custom headers", () => receiver.respond(response, ctx)],
  ["respond / pre-encoded bytes", () => receiver.respond(encoded, ctx)],
  ["pipeline / mixed headers", () => pipeline(raw)],
  ["pipeline / lower headers", () => pipeline(lower)],
  ["pipeline / JSON string input", () => pipeline(stringBody)],
  ["primitive / URL pathname", () => new URL(raw.url, "http://hyperttp.local").pathname],
  ["primitive / fresh empty query", () => Object.create(null)],
  [
    "primitive / Buffer view + UTF8 decode",
    () => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("utf8"),
  ],
  ["primitive / TextDecoder", () => decoder.decode(bytes)],
  ["primitive / JSON.parse", () => JSON.parse(text)],
  ["primitive / JSON.stringify", () => JSON.stringify(response.body)],
  ["primitive / Buffer encode", () => Buffer.from(text)],
];
if (typeof Buffer !== "undefined") {
  const buffered = { ...raw, body: Buffer.from(bytes) };
  cases.push(["pipeline / Buffer input", () => pipeline(buffered)]);
}
let sink;
function measure(operation, ms) {
  const start = performance.now();
  let count = 0;
  do {
    for (let i = 0; i < 128; i++) sink = operation();
    count += 128;
  } while (performance.now() - start < ms);
  return (count * 1000) / (performance.now() - start);
}
function median(values) {
  return [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
}
const allocationSampler = process.versions.bun
  ? undefined
  : (await import("./allocations.mjs")).measureAllocations;
console.log(
  `REST server breakdown | ${process.versions.bun ? `Bun ${process.versions.bun}` : `Node ${process.version}`} | ${rounds} rounds | ${duration} ms | ${iterations} allocation iterations`,
);
console.log(
  "Primitive rows are diagnostic probes, not additive pipeline costs. V8 sampled B/op includes the measurement callback; no retained-heap estimate is used.",
);
const results = [];
const sites = [];
for (const [scenario, operation] of cases) {
  measure(operation, duration);
  const rates = [];
  const allocations = [];
  for (let round = 0; round < rounds; round++) {
    rates.push(measure(operation, duration));
    if (allocationSampler) {
      // Match the throughput loop: make returned objects escape consistently.
      const result = await allocationSampler(
        () => {
          sink = operation();
        },
        iterations,
        { synchronous: true },
      );
      allocations.push(result.bytesPerOperation);
      if (round === rounds - 1 && scenario.startsWith("pipeline / mixed"))
        sites.push(...result.topSites);
    }
  }
  results.push({
    scenario,
    "median ops/sec": Math.round(median(rates)),
    "median sampled B/op": allocations.length
      ? Number(median(allocations).toFixed(2))
      : "unsupported",
  });
}
console.table(results);
if (sites.length) {
  console.log("Pipeline / mixed headers: top V8 allocation sites (last round, self allocation)");
  console.table(
    sites.map(({ functionName, url, line, sampledBytes }) => ({
      function: functionName,
      file: url,
      line,
      "sampled B/op": Number((sampledBytes / iterations).toFixed(2)),
    })),
  );
}
if (sink === undefined) throw new Error("Missing benchmark result");
