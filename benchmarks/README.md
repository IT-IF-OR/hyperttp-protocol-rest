# REST benchmarks

Build the package before running benchmarks:

```sh
bun run build
node benchmarks/protocol.mjs
node benchmarks/sender-breakdown.mjs
node benchmarks/server-breakdown.mjs
node benchmarks/stream-scaling.mjs
```

- `protocol.mjs`: request preparation, response parsing, and client/server pipelines.
- `sender-breakdown.mjs`: transport baselines, response body types, and stream consumption with and without an abort signal.
- `server-breakdown.mjs`: receive/handle/respond stages and diagnostic primitive baselines. Primitive results are not additive pipeline costs.
- `stream-scaling.mjs`: transport and REST streams with 0, 1, 32, and 1024 chunks. Includes stream creation and complete consumption of reused 1 KiB payloads; excludes request preparation and signal creation.
- `allocations.mjs`: shared V8 allocation sampling helper.

These are synthetic benchmarks without network traffic. Run benchmarks sequentially, without competing workloads. Throughput is measured separately from allocation profiling. Sampled bytes are statistical V8 heap allocation estimates, not retained memory or exact allocation counts; runtime-native allocations outside that heap are excluded.

Common positive-integer environment variables:

| Variable                      | Purpose                                                                 |
| ----------------------------- | ----------------------------------------------------------------------- |
| `BENCH_DURATION_MS`           | Duration of each throughput measurement                                 |
| `BENCH_ALLOCATION_ITERATIONS` | Allocation operations for protocol/sender/server benchmarks             |
| `BENCH_ROUNDS`                | Rounds for sender/server/stream-scaling benchmarks                      |
| `BENCH_ALLOCATION_READS`      | Allocation read budget for stream scaling; at least 32 streams per case |

Stream scaling supports Node, Bun, and Deno. Allocation sampling is enabled only on Node:

```sh
bun benchmarks/stream-scaling.mjs
deno run -A benchmarks/stream-scaling.mjs
BENCH_SITES=1 node benchmarks/stream-scaling.mjs
```

`BENCH_SITES=1` adds sampled allocation sites to the stream-scaling report. The sender breakdown always reports sampled sites on Node; the server breakdown reports sites for its mixed-header pipeline.

Reports can be redirected to `benchmarks/*.results.txt`; these generated files are ignored by Git. Before/after experimental implementations are not retained in the benchmark code.
