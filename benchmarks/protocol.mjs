import { performance } from "node:perf_hooks";
import { RestSender } from "../dist/sender.js";
import { RestReceiver } from "../dist/receiver.js";

// Build first with `bun x tsc`. Both runtimes benchmark the same emitted code.
const duration = Number(process.env.BENCH_DURATION_MS ?? 500);
const iterations = Number(process.env.BENCH_ALLOCATION_ITERATIONS ?? 50_000);
if (
  !Number.isSafeInteger(duration) ||
  duration <= 0 ||
  !Number.isSafeInteger(iterations) ||
  iterations <= 0
) {
  throw new Error("Benchmark duration and iterations must be positive integers.");
}
const ctx = { requestId: "bench", startTime: 0, meta: {}, state: {} };
const sender = new RestSender();
const receiver = new RestReceiver({ handler: () => ({ body: { ok: true } }) });
const headers = {
  "Content-Type": "application/json",
  "X-Token": "abc",
  Accept: "application/json",
};
const query = { tag: ["one", "two"], page: 2, search: "hello world", omitted: undefined };
const request = { protocol: "rest", input: { method: "GET", url: "/bench" } };
const withHeaders = { ...request, input: { ...request.input, headers } };
const withQuery = { ...request, input: { ...request.input, query } };
const raw = { method: "POST", url: "/bench", headers: {}, body: undefined };
const queried = { ...raw, url: "/bench?tag=a&tag=b&q=hello+world" };
const json = { ...raw, headers, body: new TextEncoder().encode('{"ok":true}') };
const response = { body: { ok: true }, headers: { "X-Test": "yes" } };
const typedResponse = { ...response, headers };
const prepared = sender.prepare(request, ctx);
const rawResponse = { status: 200, headers: {}, body: new Uint8Array([42]) };
const transport = { execute: () => Promise.resolve(rawResponse) };
const cases = [
  ["sender.prepare / GET", () => sender.prepare(request, ctx)],
  ["sender.prepare / record headers", () => sender.prepare(withHeaders, ctx)],
  ["sender.prepare / query", () => sender.prepare(withQuery, ctx)],
  ["receiver.receive / no query", () => receiver.receive(raw, ctx)],
  ["receiver.receive / repeated query", () => receiver.receive(queried, ctx)],
  ["receiver.receive / JSON", () => receiver.receive(json, ctx)],
  ["receiver.respond / JSON", () => receiver.respond(response, ctx)],
  ["receiver.respond / typed JSON", () => receiver.respond(typedResponse, ctx)],
  [
    "receiver pipeline",
    () => receiver.respond(receiver.handle(receiver.receive(json, ctx), ctx), ctx),
  ],
  ["sender.send / bytes", () => sender.send(prepared, transport, ctx), true],
  [
    "sender pipeline",
    async () => sender.parse(await sender.send(sender.prepare(request, ctx), transport, ctx), ctx),
    true,
  ],
];
let sink;
async function run(fn, asyncMode, ms) {
  let count = 0;
  const start = performance.now();
  do {
    if (asyncMode) {
      for (let i = 0; i < 128; i++) sink = await fn();
    } else {
      for (let i = 0; i < 128; i++) sink = fn();
    }
    count += 128;
  } while (performance.now() - start < ms);
  return (count * 1000) / (performance.now() - start);
}
const measureAllocations = process.versions.bun
  ? undefined
  : (await import("./allocations.mjs")).measureAllocations;
console.log(
  `REST synthetic benchmark | ${process.versions.bun ? `Bun ${process.versions.bun}` : `Node ${process.version}`} | ${duration} ms | ${iterations} allocation iterations`,
);
const rows = [];
for (const [scenario, operation, asyncMode = false] of cases) {
  await run(operation, asyncMode, duration);
  const ops = await run(operation, asyncMode, duration);
  const allocation = measureAllocations
    ? await measureAllocations(
        asyncMode
          ? async () => {
              sink = await operation();
            }
          : () => {
              sink = operation();
            },
        iterations,
        { synchronous: !asyncMode },
      )
    : undefined;
  rows.push({
    scenario,
    "ops/sec": Math.round(ops),
    "sampled B/op": allocation ? Number(allocation.bytesPerOperation.toFixed(2)) : "unsupported",
  });
}
console.table(rows);
// Keep returned values observable without adding per-operation logging.
if (!sink) throw new Error("No benchmark result");
