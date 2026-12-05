// Run with Node: see --help. Only one runtime and one request run at a time.
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";

const file = fileURLToPath(import.meta.url);
const smoke = process.argv.includes("--smoke");
const settings = {
  rounds: smoke ? 2 : 6,
  requestsPerRound: smoke ? 3 : 60,
  warmupPerVariant: smoke ? 2 : 20,
  bodyBytes: 64 * 1024,
  workerDeadlineMs: 30_000,
  totalDeadlineMs: 110_000,
  serverRequestLimit: 12_000,
};
const payload = Uint8Array.from({ length: settings.bodyBytes }, (_, i) => (i * 31 + 17) & 255);
const scenarios = [
  { name: "stream/1-write", stream: true, writes: 1 },
  { name: "stream/32-writes", stream: true, writes: 32 },
  { name: "buffered/1-write", stream: false, writes: 1 },
  { name: "buffered/32-writes", stream: false, writes: 32 },
];
const percentile = (values, p) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)];
};
const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

async function serve() {
  const { createServer } = await import("node:http");
  let requests = 0;
  let connections = 0;
  const server = createServer((req, res) => {
    assert.equal(req.httpVersion, "1.1");
    if (++requests > settings.serverRequestLimit) {
      res.writeHead(503).end();
      return;
    }
    const writes = req.url === "/32" ? 32 : req.url === "/1" ? 1 : 0;
    if (!writes) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, {
      "content-type": "application/octet-stream",
      "content-length": payload.byteLength,
      "cache-control": "no-store",
    });
    const width = payload.byteLength / writes;
    let index = 0;
    const next = () => {
      if (res.destroyed) return;
      const ready = res.write(payload.subarray(index * width, ++index * width));
      if (index === writes) res.end();
      else if (ready) setImmediate(next);
      else res.once("drain", () => setImmediate(next));
    };
    next();
  });
  server.on("connection", (socket) => {
    connections++;
    socket.setNoDelay(true);
  });
  server.requestTimeout = 0;
  server.headersTimeout = 0;
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  process.send({ port: server.address().port });
  process.on("message", (message) => {
    if (message !== "close") return;
    server.closeAllConnections();
    server.close(() => {
      process.send({ requests, connections });
      process.disconnect();
    });
  });
  process.on("disconnect", () => {
    server.closeAllConnections();
    server.close();
  });
}

async function worker(runtime, origin) {
  const expected = { bun: "1.4.5", deno: "2.9.8", node: "26." };
  const version =
    runtime === "bun"
      ? process.versions.bun
      : runtime === "deno"
        ? globalThis.Deno?.version.deno
        : process.versions.node;
  assert.ok(
    version &&
      (runtime === "node" ? version.startsWith(expected.node) : version === expected[runtime]),
    `Unexpected ${runtime} version: ${version}`,
  );
  const { RestSender } = await import("../dist/sender.js");
  const network = {
    timeout: 0,
    http2: false,
    maxConcurrent: 1,
    pipelining: 1,
    cache: { enabled: false },
    cookieCache: { enabled: false },
  };
  let transport;
  let pool;
  if (runtime === "node") {
    const { UndiciTransport } = await import("../../hyperttp-transport-undici/dist/index.js");
    const { Pool } = await import("../../hyperttp-transport-undici/node_modules/undici/index.js");
    // Explicit dispatcher disables Undici's default header/body deadlines too.
    pool = new Pool(origin, {
      connections: 1,
      pipelining: 1,
      allowH2: false,
      headersTimeout: 0,
      bodyTimeout: 0,
    });
    transport = new UndiciTransport({ baseUrl: origin, network, dispatcher: pool });
  } else if (runtime === "bun") {
    const { BunTransport } = await import("../../hyperttp-transport-bun/dist/index.js");
    transport = new BunTransport({ baseUrl: origin, http2: false, network });
  } else {
    const { DenoTransport } = await import("../../hyperttp-transport-deno/dist/index.js");
    transport = new DenoTransport({ baseUrl: origin, network });
  }
  const sender = new RestSender();
  const controller = new AbortController();
  const signal = controller.signal;
  const ctx = { requestId: "body-signal-bench", startTime: 0, meta: {}, state: {} };
  const records = new Map();
  let completed = 0;
  let assertedSignals = 0;
  // Destructure/reconstruct BOTH responses: identical copy shape and wrapper work.
  // Only the field value differs; masked mode presents undefined to RestSender.
  const wrappers = Object.fromEntries(
    ["bodySignal", "masked"].map((variant) => [
      variant,
      {
        async execute(request) {
          const response = await transport.execute(request);
          const { bodySignal, ...rest } = response;
          if (request.stream) {
            assert.equal(
              bodySignal,
              signal,
              "Missing native bodySignal: rebuild dist before benchmarking",
            );
            assertedSignals++;
          }
          return { ...rest, bodySignal: variant === "bodySignal" ? bodySignal : undefined };
        },
      },
    ]),
  );
  async function operation(scenario, variant) {
    const input = {
      protocol: "rest",
      signal,
      input: {
        method: "GET",
        url: `${origin}/${scenario.writes}`,
        stream: scenario.stream,
        timeout: 0,
      },
    };
    const chunks = [];
    const start = performance.now();
    const prepared = sender.prepare(input, ctx);
    const raw = await sender.send(prepared, wrappers[variant], ctx);
    const parsed = sender.parse(raw, ctx);
    if (scenario.stream) {
      const reader = parsed.data.getReader();
      try {
        while (true) {
          const item = await reader.read();
          if (item.done) break;
          chunks.push(item.value);
        }
      } finally {
        reader.releaseLock();
      }
    } else chunks.push(parsed.data);
    const elapsed = performance.now() - start;
    // Full byte-by-byte validation is deliberately outside the measured interval.
    assert.equal(prepared.signal, signal);
    assert.equal(parsed.status, 200);
    let offset = 0;
    for (const chunk of chunks) {
      assert.ok(chunk instanceof Uint8Array);
      for (let i = 0; i < chunk.byteLength; i++) {
        if (chunk[i] !== payload[offset + i]) throw new Error(`Invalid byte at ${offset + i}`);
      }
      offset += chunk.byteLength;
    }
    assert.equal(offset, payload.byteLength);
    completed++;
    return { elapsed, chunks: chunks.length };
  }
  try {
    for (const scenario of scenarios) {
      for (let i = 0; i < settings.warmupPerVariant; i++) {
        for (const variant of i % 2 ? ["masked", "bodySignal"] : ["bodySignal", "masked"])
          await operation(scenario, variant);
      }
      for (const variant of ["bodySignal", "masked"])
        records.set(`${scenario.name}/${variant}`, {
          scenario: scenario.name,
          variant,
          samples: [],
          chunks: [],
          rounds: [],
        });
    }
    for (let round = 0; round < settings.rounds; round++) {
      const rotated = [
        ...scenarios.slice(round % scenarios.length),
        ...scenarios.slice(0, round % scenarios.length),
      ];
      for (const scenario of rotated) {
        const order =
          (round + scenarios.indexOf(scenario)) % 2
            ? ["masked", "bodySignal"]
            : ["bodySignal", "masked"];
        for (const variant of order) {
          const record = records.get(`${scenario.name}/${variant}`);
          let totalMs = 0;
          for (let i = 0; i < settings.requestsPerRound; i++) {
            const sample = await operation(scenario, variant);
            totalMs += sample.elapsed;
            record.samples.push(sample.elapsed);
            record.chunks.push(sample.chunks);
          }
          record.rounds.push({ round, totalMs, rps: (settings.requestsPerRound * 1000) / totalMs });
        }
      }
    }
  } finally {
    controller.abort();
    try {
      await transport.destroy();
    } finally {
      if (pool) await pool.close();
    }
  }
  return {
    runtime,
    version,
    v8: runtime === "bun" ? undefined : process.versions.v8,
    completed,
    assertedSignals,
    measurements: [...records.values()].map(({ samples, chunks, ...record }) => ({
      ...record,
      count: samples.length,
      p50Ms: percentile(samples, 0.5),
      p95Ms: percentile(samples, 0.95),
      rps: (samples.length * 1000) / samples.reduce((a, b) => a + b, 0),
      clientChunks: record.scenario.startsWith("stream/")
        ? {
            min: Math.min(...chunks),
            p50: percentile(chunks, 0.5),
            p95: percentile(chunks, 0.95),
            max: Math.max(...chunks),
          }
        : null,
    })),
    paired: scenarios.map(({ name }) => {
      const fast = records.get(`${name}/bodySignal`);
      const masked = records.get(`${name}/masked`);
      const reductions = fast.rounds.map(
        (r, i) => 100 * (1 - r.totalMs / masked.rounds[i].totalMs),
      );
      return {
        scenario: name,
        meanLatencyReductionPct: reductions,
        medianReductionPct: median(reductions),
        positiveRounds: reductions.filter((n) => n > 0).length,
      };
    }),
  };
}

async function coordinate() {
  assert.ok(!process.versions.bun && !globalThis.Deno, "Coordinator must run with Node");
  const { fork, spawn } = await import("node:child_process");
  const { once } = await import("node:events");
  const { cpus, platform, release, loadavg } = await import("node:os");
  const { readFile, writeFile } = await import("node:fs/promises");
  const { createHash } = await import("node:crypto");
  const started = new Date().toISOString();
  const loadBefore = loadavg();
  const server = fork(file, ["--server"], { stdio: ["ignore", "ignore", "inherit", "ipc"] });
  let active;
  const totalTimer = setTimeout(() => {
    active?.kill("SIGKILL");
    server.kill("SIGKILL");
    console.error("Total benchmark deadline exceeded");
    process.exitCode = 1;
  }, settings.totalDeadlineMs);
  const runs = [];
  let serverStats;
  try {
    const [{ port }] = await once(server, "message");
    const origin = `http://127.0.0.1:${port}`;
    for (const runtime of ["bun", "deno", "node"]) {
      const args =
        runtime === "deno"
          ? [
              "run",
              "--no-config",
              "--no-lock",
              "--node-modules-dir=manual",
              "--cached-only",
              "--no-prompt",
              "--allow-net=127.0.0.1",
              "--allow-read",
              "--allow-env",
              "--allow-sys",
              file,
            ]
          : [file];
      args.push("--worker", runtime, origin);
      if (smoke) args.push("--smoke");
      console.error(`Running ${runtime}, sequential, deadline ${settings.workerDeadlineMs} ms`);
      active = spawn(runtime, args, { stdio: ["ignore", "pipe", "inherit"] });
      let output = "";
      active.stdout.setEncoding("utf8");
      active.stdout.on("data", (chunk) => {
        output += chunk;
      });
      const child = active;
      const timer = setTimeout(() => child.kill("SIGKILL"), settings.workerDeadlineMs);
      let code, signal;
      try {
        [code, signal] = await once(child, "exit");
      } finally {
        clearTimeout(timer);
        active = undefined;
      }
      assert.equal(code, 0, `${runtime} failed (signal=${signal})`);
      runs.push(JSON.parse(output));
    }
  } finally {
    active?.kill("SIGKILL");
    if (server.connected) {
      const stats = once(server, "message");
      const exited = once(server, "exit");
      const cleanupTimer = setTimeout(() => server.kill("SIGKILL"), 2000);
      try {
        server.send("close");
        // Do not hang awaiting a stats message if shutdown fails.
        const outcome = await Promise.race([stats, exited.then(() => [])]);
        serverStats = outcome[0];
        await exited;
      } finally {
        clearTimeout(cleanupTimer);
      }
    }
    clearTimeout(totalTimer);
  }
  const expectedPerWorker =
    scenarios.length *
    2 *
    (settings.warmupPerVariant + settings.rounds * settings.requestsPerRound);
  assert.equal(serverStats?.requests, expectedPerWorker * runs.length);
  for (const run of runs) {
    assert.equal(run.completed, expectedPerWorker);
    assert.equal(run.assertedSignals, expectedPerWorker / 2);
    for (const measurement of run.measurements)
      assert.equal(measurement.count, settings.rounds * settings.requestsPerRound);
  }
  const artifacts = {};
  for (const path of [
    "../dist/sender.js",
    "../../hyperttp-transport-bun/dist/bun.js",
    "../../hyperttp-transport-deno/dist/deno.js",
    "../../hyperttp-transport-undici/dist/undici.js",
  ]) {
    artifacts[path] = createHash("sha256")
      .update(await readFile(new URL(path, import.meta.url)))
      .digest("hex");
  }
  const result = {
    started,
    smoke,
    settings,
    host: {
      platform: platform(),
      kernel: release(),
      cpu: cpus()[0]?.model,
      logicalCpus: cpus().length,
      loadBefore,
      loadAfter: loadavg(),
    },
    artifacts,
    server: serverStats,
    runs,
  };
  const lines = [
    "# RestSender + native HTTP/1.1 transports: bodySignal",
    "",
    `Started: ${started}. Smoke: ${smoke}.`,
    "",
    "One worker at a time; one request in flight; separate shared Node HTTP/1.1 loopback server.",
    "64 KiB deterministic binary body. 1 or 32 server writes, subsequent writes scheduled with setImmediate (backpressure respected).",
    "Transport/REST timeout = 0; Undici Pool headersTimeout/bodyTimeout = 0. No response/cookie cache, no compression, no TLS/H2.",
    "Same never-aborted request signal for both variants; both execute wrappers copy the response symmetrically and differ only in bodySignal value.",
    "Stream variant asserts transport bodySignal identity on every request (inside timing, symmetrically). Buffered mode is a negative control.",
    "Timing: prepare + send + parse + full read through EOF. Input construction, byte validation, warmup, startup and cleanup excluded.",
    "Throughput = N / sum(timed request durations), not wall-clock throughput including validation.",
    "Warmup alternates variants; measured paired blocks reverse order each round, scenario order rotates. p50/p95 use nearest-rank pooled requests.",
    "Paired delta = 100 * (1 - mean bodySignal latency / mean masked latency), per round; positive means bodySignal faster.",
    "Server writes are NOT client chunks. Chunks below are observed by the REST consumer after wrapping; buffered transport chunks are unobserved.",
    "No allocation measurements. No claims about cancellation correctness or WAN/production performance. Cross-runtime rankings include runtime/transport differences.",
    "",
    "## Reproduce",
    "",
    "From `/home/dirold2/dev/git/Hyperttp/hyperttp-protocol-rest`:",
    "",
    "```sh",
    "node benchmarks/body-signal-transports.mjs --smoke",
    "node benchmarks/body-signal-transports.mjs --report",
    "```",
    "",
    "Build each package first, sequentially (no publishing/version/build-hook steps):",
    "",
    "```sh",
    "# In hyperttp-protocol-rest:",
    "./node_modules/.bin/tsc && ./node_modules/.bin/esbuild 'dist/**/*.js' --outdir=dist --allow-overwrite --minify --sourcemap",
    "# Separately in hyperttp-transport-bun, then -deno, then -undici:",
    "./node_modules/.bin/tsc -p tsconfig.build.json && ./node_modules/.bin/esbuild 'dist/**/*.js' --outdir=dist --allow-overwrite --minify --sourcemap",
    "```",
    "",
    "## Measured latency / timed throughput",
    "",
    "| Runtime | Scenario | Variant | p50 ms | p95 ms | req/s | Client chunks min/p50/p95/max |",
    "|---|---|---|---:|---:|---:|---|",
  ];
  for (const run of runs)
    for (const m of run.measurements) {
      const c = m.clientChunks;
      lines.push(
        `| ${run.runtime} ${run.version} | ${m.scenario} | ${m.variant} | ${m.p50Ms.toFixed(3)} | ${m.p95Ms.toFixed(3)} | ${m.rps.toFixed(0)} | ${c ? `${c.min}/${c.p50}/${c.p95}/${c.max}` : "not observed"} |`,
      );
    }
  lines.push(
    "",
    "## Paired mean-latency reductions",
    "",
    "| Runtime | Scenario | Median reduction % | Positive rounds | Each round % |",
    "|---|---|---:|---:|---|",
  );
  for (const run of runs)
    for (const p of run.paired)
      lines.push(
        `| ${run.runtime} | ${p.scenario} | ${p.medianReductionPct.toFixed(2)} | ${p.positiveRounds}/${settings.rounds} | ${p.meanLatencyReductionPct.map((n) => n.toFixed(2)).join(", ")} |`,
      );
  lines.push(
    "",
    "## Interpretation limits",
    "",
    "This is a bounded exploratory run, not a confidence interval or proof of a causal latency gain.",
    "Buffered controls take the same REST path regardless of bodySignal: any measured delta there exposes noise, JIT/GC, or order effects.",
    "Compare per-round consistency and control deltas before attributing streaming improvements to bodySignal; small gains are not established by pooled p50 alone.",
    "Runtime order is fixed (Bun, Deno, Node), so cross-runtime numbers also reflect temporal host-load differences. No CPU affinity or frequency isolation is applied.",
    "",
    "## Raw results / environment / artifact SHA-256",
    "",
    "```json",
    JSON.stringify(result, null, 2),
    "```",
    "",
  );
  if (process.argv.includes("--report")) {
    assert.ok(!smoke, "Do not overwrite full results with smoke results");
    await writeFile(
      new URL("./body-signal-transports.results.md", import.meta.url),
      lines.join("\n"),
    );
  }
  console.log(JSON.stringify(result, null, 2));
}

if (process.argv.includes("--help")) {
  console.log(
    "node benchmarks/body-signal-transports.mjs [--smoke | --report]\nFixed safety caps: 30s/runtime, 110s total, 12000 server requests; no concurrency or unbounded options.\nRequires built sibling packages and local dependencies; launches Bun, Deno, Node sequentially.\n--report writes body-signal-transports.results.md next to this script.",
  );
} else if (process.argv.includes("--server")) {
  await serve();
} else if (process.argv.includes("--worker")) {
  const index = process.argv.indexOf("--worker");
  console.log(JSON.stringify(await worker(process.argv[index + 1], process.argv[index + 2])));
} else {
  await coordinate();
}
