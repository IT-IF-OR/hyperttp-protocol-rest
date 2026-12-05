# RestSender + native HTTP/1.1 transports: bodySignal

Started: 2026-12-05T21:20:23.536Z. Smoke: false.

One worker at a time; one request in flight; separate shared Node HTTP/1.1 loopback server.
64 KiB deterministic binary body. 1 or 32 server writes, subsequent writes scheduled with setImmediate (backpressure respected).
Transport/REST timeout = 0; Undici Pool headersTimeout/bodyTimeout = 0. No response/cookie cache, no compression, no TLS/H2.
Same never-aborted request signal for both variants; both execute wrappers copy the response symmetrically and differ only in bodySignal value.
Stream variant asserts transport bodySignal identity on every request (inside timing, symmetrically). Buffered mode is a negative control.
Timing: prepare + send + parse + full read through EOF. Input construction, byte validation, warmup, startup and cleanup excluded.
Throughput = N / sum(timed request durations), not wall-clock throughput including validation.
Warmup alternates variants; measured paired blocks reverse order each round, scenario order rotates. p50/p95 use nearest-rank pooled requests.
Paired delta = 100 * (1 - mean bodySignal latency / mean masked latency), per round; positive means bodySignal faster.
Server writes are NOT client chunks. Chunks below are observed by the REST consumer after wrapping; buffered transport chunks are unobserved.
No allocation measurements. No claims about cancellation correctness or WAN/production performance. Cross-runtime rankings include runtime/transport differences.

## Reproduce

From `/home/dirold2/dev/git/Hyperttp/hyperttp-protocol-rest`:

```sh
node benchmarks/body-signal-transports.mjs --smoke
node benchmarks/body-signal-transports.mjs --report
```

Build each package first, sequentially (no publishing/version/build-hook steps):

```sh
# In hyperttp-protocol-rest:
./node_modules/.bin/tsc && ./node_modules/.bin/esbuild 'dist/**/*.js' --outdir=dist --allow-overwrite --minify --sourcemap
# Separately in hyperttp-transport-bun, then -deno, then -undici:
./node_modules/.bin/tsc -p tsconfig.build.json && ./node_modules/.bin/esbuild 'dist/**/*.js' --outdir=dist --allow-overwrite --minify --sourcemap
```

## Measured latency / timed throughput

| Runtime | Scenario | Variant | p50 ms | p95 ms | req/s | Client chunks min/p50/p95/max |
|---|---|---|---:|---:|---:|---|
| bun 1.4.5 | stream/1-write | bodySignal | 0.172 | 0.533 | 4357 | 1/2/2/2 |
| bun 1.4.5 | stream/1-write | masked | 0.191 | 0.539 | 4256 | 1/2/2/2 |
| bun 1.4.5 | stream/32-writes | bodySignal | 0.429 | 0.752 | 2106 | 2/17/29/31 |
| bun 1.4.5 | stream/32-writes | masked | 0.454 | 0.912 | 1974 | 2/15/28/31 |
| bun 1.4.5 | buffered/1-write | bodySignal | 0.195 | 0.648 | 4009 | not observed |
| bun 1.4.5 | buffered/1-write | masked | 0.196 | 0.625 | 3969 | not observed |
| bun 1.4.5 | buffered/32-writes | bodySignal | 0.451 | 1.192 | 1775 | not observed |
| bun 1.4.5 | buffered/32-writes | masked | 0.482 | 1.015 | 1814 | not observed |
| deno 2.9.8 | stream/1-write | bodySignal | 0.245 | 0.509 | 3598 | 1/1/1/2 |
| deno 2.9.8 | stream/1-write | masked | 0.276 | 0.502 | 3289 | 1/1/1/2 |
| deno 2.9.8 | stream/32-writes | bodySignal | 0.452 | 0.773 | 1875 | 1/8/12/20 |
| deno 2.9.8 | stream/32-writes | masked | 0.484 | 0.804 | 1796 | 1/6/10/13 |
| deno 2.9.8 | buffered/1-write | bodySignal | 0.265 | 0.411 | 3433 | not observed |
| deno 2.9.8 | buffered/1-write | masked | 0.288 | 0.540 | 3087 | not observed |
| deno 2.9.8 | buffered/32-writes | bodySignal | 0.494 | 0.644 | 1889 | not observed |
| deno 2.9.8 | buffered/32-writes | masked | 0.499 | 0.720 | 1815 | not observed |
| node 26.13.1 | stream/1-write | bodySignal | 0.186 | 0.385 | 4308 | 2/2/2/2 |
| node 26.13.1 | stream/1-write | masked | 0.202 | 0.339 | 3955 | 2/2/2/2 |
| node 26.13.1 | stream/32-writes | bodySignal | 0.392 | 0.510 | 2431 | 2/15/19/23 |
| node 26.13.1 | stream/32-writes | masked | 0.396 | 0.642 | 2254 | 2/12/18/21 |
| node 26.13.1 | buffered/1-write | bodySignal | 0.182 | 0.349 | 4283 | not observed |
| node 26.13.1 | buffered/1-write | masked | 0.169 | 0.281 | 5363 | not observed |
| node 26.13.1 | buffered/32-writes | bodySignal | 0.400 | 0.549 | 2273 | not observed |
| node 26.13.1 | buffered/32-writes | masked | 0.397 | 0.527 | 2357 | not observed |

## Paired mean-latency reductions

| Runtime | Scenario | Median reduction % | Positive rounds | Each round % |
|---|---|---:|---:|---|
| bun | stream/1-write | 2.12 | 3/6 | -8.38, 16.96, -1.08, 21.68, 5.32, -19.62 |
| bun | stream/32-writes | 2.47 | 4/6 | -0.42, 1.65, 15.41, -0.47, 3.30, 18.31 |
| bun | buffered/1-write | 2.25 | 3/6 | -9.84, 12.46, 13.48, -16.67, -2.09, 6.59 |
| bun | buffered/32-writes | 4.53 | 4/6 | 10.44, 1.75, -10.03, 7.32, 8.58, -25.73 |
| deno | stream/1-write | 11.91 | 5/6 | -1.51, 13.84, 12.56, 16.58, 3.77, 11.25 |
| deno | stream/32-writes | 2.91 | 3/6 | 11.58, 8.19, -7.62, 13.67, -4.36, -2.36 |
| deno | buffered/1-write | 12.12 | 4/6 | 24.01, 19.99, -18.70, 6.46, 17.79, -1.85 |
| deno | buffered/32-writes | 1.42 | 4/6 | 14.43, 2.52, -0.49, -7.56, 10.91, 0.32 |
| node | stream/1-write | 9.32 | 5/6 | -19.89, 0.92, 30.68, 17.49, 22.80, 1.15 |
| node | stream/32-writes | 6.47 | 6/6 | 12.29, 5.84, 13.63, 2.63, 7.09, 1.13 |
| node | buffered/1-write | -29.04 | 0/6 | -0.34, -34.48, -29.42, -44.71, -28.66, -28.53 |
| node | buffered/32-writes | -6.32 | 2/6 | -9.46, -12.62, -3.19, -14.77, 11.01, 5.86 |

## Interpretation limits

This is a bounded exploratory run, not a confidence interval or proof of a causal latency gain.
Buffered controls take the same REST path regardless of bodySignal: any measured delta there exposes noise, JIT/GC, or order effects.
Compare per-round consistency and control deltas before attributing streaming improvements to bodySignal; small gains are not established by pooled p50 alone.
Runtime order is fixed (Bun, Deno, Node), so cross-runtime numbers also reflect temporal host-load differences. No CPU affinity or frequency isolation is applied.

For this run, Node/Undici stream/32-writes improved in 6/6 paired rounds (median mean-latency reduction 6.47%). Other streaming cases improved in only 3–5/6 rounds. Buffered controls ranged from -29.04% to +12.12% median reduction, despite equivalent REST paths. Thus this run suggests a streaming benefit, most consistently for Node/Undici with 32 writes, but does not establish a general latency reduction or a reliable cross-runtime ranking. Load average was 3.97 before and 4.30 after on 6 logical CPUs.

The raw run below predates formatting and added count assertions/report caveats; the measured operation was not changed. A subsequent smoke run passed on all three runtimes. Bun's `v8` entry below is a Node-compatibility value, not its JavaScript engine; Bun uses JavaScriptCore. Future reports omit that entry.

## Raw results / environment / artifact SHA-256

```json
{
  "started": "2026-12-05T21:20:23.536Z",
  "smoke": false,
  "settings": {
    "rounds": 6,
    "requestsPerRound": 60,
    "warmupPerVariant": 20,
    "bodyBytes": 65536,
    "workerDeadlineMs": 30000,
    "totalDeadlineMs": 110000,
    "serverRequestLimit": 12000
  },
  "host": {
    "platform": "linux",
    "kernel": "7.3.6-zen1-2-zen",
    "cpu": "Intel(R) Core(TM) i5-8600K CPU @ 3.60GHz",
    "logicalCpus": 6,
    "loadBefore": [
      3.97,
      3.3,
      3.17
    ],
    "loadAfter": [
      4.3,
      3.38,
      3.19
    ]
  },
  "artifacts": {
    "../dist/sender.js": "81cc2bf405c3b4537c8b1142671f5225bb608d282b5b5f030586984fac0b0122",
    "../../hyperttp-transport-bun/dist/bun.js": "d8e1bddbec6f57da3eb40d35e8d6fda5ddaa8ce5c147dda25cba2f2d79db389b",
    "../../hyperttp-transport-deno/dist/deno.js": "bd9edfb5fbc49cccf04c95c7dfce065e94ac6dacd11d1216f96219172ae1a2fb",
    "../../hyperttp-transport-undici/dist/undici.js": "19e65992f3e638383acb089e90ee4ef6f3ba1c529c7c2934e2b282d0a33a2fdd"
  },
  "server": {
    "requests": 9120,
    "connections": 4
  },
  "runs": [
    {
      "runtime": "bun",
      "version": "1.4.5",
      "v8": "14.6.202.34-node.20",
      "completed": 3040,
      "assertedSignals": 1520,
      "measurements": [
        {
          "scenario": "stream/1-write",
          "variant": "bodySignal",
          "rounds": [
            {
              "round": 0,
              "totalMs": 14.36569200000011,
              "rps": 4176.617457759748
            },
            {
              "round": 1,
              "totalMs": 12.96504600000037,
              "rps": 4627.827776314738
            },
            {
              "round": 2,
              "totalMs": 13.166089000000511,
              "rps": 4557.161963586732
            },
            {
              "round": 3,
              "totalMs": 10.76674799999978,
              "rps": 5572.713320679673
            },
            {
              "round": 4,
              "totalMs": 12.357394000000795,
              "rps": 4855.392649938663
            },
            {
              "round": 5,
              "totalMs": 19.008033000001433,
              "rps": 3156.5601764262233
            }
          ],
          "count": 360,
          "p50Ms": 0.1721060000002126,
          "p95Ms": 0.5330629999999701,
          "rps": 4356.823769939602,
          "clientChunks": {
            "min": 1,
            "p50": 2,
            "p95": 2,
            "max": 2
          }
        },
        {
          "scenario": "stream/1-write",
          "variant": "masked",
          "rounds": [
            {
              "round": 0,
              "totalMs": 13.25455199999999,
              "rps": 4526.746735762932
            },
            {
              "round": 1,
              "totalMs": 15.613503999999693,
              "rps": 3842.827337156424
            },
            {
              "round": 2,
              "totalMs": 13.025974000000133,
              "rps": 4606.181464817862
            },
            {
              "round": 3,
              "totalMs": 13.74687399999948,
              "rps": 4364.6286421190935
            },
            {
              "round": 4,
              "totalMs": 13.051995000001398,
              "rps": 4596.998389900822
            },
            {
              "round": 5,
              "totalMs": 15.890077999998994,
              "rps": 3775.941187954131
            }
          ],
          "count": 360,
          "p50Ms": 0.19062000000008084,
          "p95Ms": 0.5388609999999971,
          "rps": 4256.175565917966,
          "clientChunks": {
            "min": 1,
            "p50": 2,
            "p95": 2,
            "max": 2
          }
        },
        {
          "scenario": "stream/32-writes",
          "variant": "bodySignal",
          "rounds": [
            {
              "round": 0,
              "totalMs": 33.68630100000016,
              "rps": 1781.1394608152352
            },
            {
              "round": 1,
              "totalMs": 31.689087999999913,
              "rps": 1893.396237846926
            },
            {
              "round": 2,
              "totalMs": 24.91079299999967,
              "rps": 2408.594539724239
            },
            {
              "round": 3,
              "totalMs": 28.32818500000019,
              "rps": 2118.0319176819694
            },
            {
              "round": 4,
              "totalMs": 26.86449199999879,
              "rps": 2233.431400824654
            },
            {
              "round": 5,
              "totalMs": 25.470306999999593,
              "rps": 2355.6842090674822
            }
          ],
          "count": 360,
          "p50Ms": 0.42928200000005745,
          "p95Ms": 0.7519760000000133,
          "rps": 2105.889185794586,
          "clientChunks": {
            "min": 2,
            "p50": 17,
            "p95": 29,
            "max": 31
          }
        },
        {
          "scenario": "stream/32-writes",
          "variant": "masked",
          "rounds": [
            {
              "round": 0,
              "totalMs": 33.546237000000076,
              "rps": 1788.5761672762242
            },
            {
              "round": 1,
              "totalMs": 32.22111099999995,
              "rps": 1862.1331834274768
            },
            {
              "round": 2,
              "totalMs": 29.447258000000033,
              "rps": 2037.5411523884475
            },
            {
              "round": 3,
              "totalMs": 28.196488000001523,
              "rps": 2127.924584082839
            },
            {
              "round": 4,
              "totalMs": 27.779958999999963,
              "rps": 2159.830401477557
            },
            {
              "round": 5,
              "totalMs": 31.179855000000543,
              "rps": 1924.3194043076517
            }
          ],
          "count": 360,
          "p50Ms": 0.45370100000013736,
          "p95Ms": 0.9124400000000605,
          "rps": 1973.99905471763,
          "clientChunks": {
            "min": 2,
            "p50": 15,
            "p95": 28,
            "max": 31
          }
        },
        {
          "scenario": "buffered/1-write",
          "variant": "bodySignal",
          "rounds": [
            {
              "round": 0,
              "totalMs": 18.17236800000012,
              "rps": 3301.7160999600937
            },
            {
              "round": 1,
              "totalMs": 15.692986000000019,
              "rps": 3823.364144975337
            },
            {
              "round": 2,
              "totalMs": 12.02617000000032,
              "rps": 4989.119561755605
            },
            {
              "round": 3,
              "totalMs": 15.764082999999346,
              "rps": 3806.120533620794
            },
            {
              "round": 4,
              "totalMs": 14.226473000000396,
              "rps": 4217.489464886928
            },
            {
              "round": 5,
              "totalMs": 13.908972000000176,
              "rps": 4313.762368635097
            }
          ],
          "count": 360,
          "p50Ms": 0.19504399999999578,
          "p95Ms": 0.6482240000000274,
          "rps": 4009.308188080907,
          "clientChunks": null
        },
        {
          "scenario": "buffered/1-write",
          "variant": "masked",
          "rounds": [
            {
              "round": 0,
              "totalMs": 16.544950000000142,
              "rps": 3626.4842142163916
            },
            {
              "round": 1,
              "totalMs": 17.926270000000102,
              "rps": 3347.043194150242
            },
            {
              "round": 2,
              "totalMs": 13.900411999999847,
              "rps": 4316.418822693936
            },
            {
              "round": 3,
              "totalMs": 13.51220500000045,
              "rps": 4440.429966833541
            },
            {
              "round": 4,
              "totalMs": 13.935011999999233,
              "rps": 4305.701351387663
            },
            {
              "round": 5,
              "totalMs": 14.889805000000024,
              "rps": 4029.602805409467
            }
          ],
          "count": 360,
          "p50Ms": 0.19561799999996765,
          "p95Ms": 0.6247499999999491,
          "rps": 3968.7503245280304,
          "clientChunks": null
        },
        {
          "scenario": "buffered/32-writes",
          "variant": "bodySignal",
          "rounds": [
            {
              "round": 0,
              "totalMs": 30.536051999999756,
              "rps": 1964.8905497017256
            },
            {
              "round": 1,
              "totalMs": 31.788150999999402,
              "rps": 1887.4957527413635
            },
            {
              "round": 2,
              "totalMs": 32.19058599999971,
              "rps": 1863.898967232238
            },
            {
              "round": 3,
              "totalMs": 29.68071399999951,
              "rps": 2021.5147115396546
            },
            {
              "round": 4,
              "totalMs": 27.310480000000553,
              "rps": 2196.958823133053
            },
            {
              "round": 5,
              "totalMs": 51.35182099999929,
              "rps": 1168.4103665963632
            }
          ],
          "count": 360,
          "p50Ms": 0.4514560000000074,
          "p95Ms": 1.1921939999999722,
          "rps": 1774.6421034903994,
          "clientChunks": null
        },
        {
          "scenario": "buffered/32-writes",
          "variant": "masked",
          "rounds": [
            {
              "round": 0,
              "totalMs": 34.094696,
              "rps": 1759.8045162215262
            },
            {
              "round": 1,
              "totalMs": 32.353950999999824,
              "rps": 1854.4875709306825
            },
            {
              "round": 2,
              "totalMs": 29.256334000000265,
              "rps": 2050.8379484592792
            },
            {
              "round": 3,
              "totalMs": 32.02487499999984,
              "rps": 1873.543612582416
            },
            {
              "round": 4,
              "totalMs": 29.87366399999928,
              "rps": 2008.4580184071644
            },
            {
              "round": 5,
              "totalMs": 40.84209599999963,
              "rps": 1469.0724981401677
            }
          ],
          "count": 360,
          "p50Ms": 0.4815489999999727,
          "p95Ms": 1.0152000000000498,
          "rps": 1814.0990325530906,
          "clientChunks": null
        }
      ],
      "paired": [
        {
          "scenario": "stream/1-write",
          "meanLatencyReductionPct": [
            -8.383082279960274,
            16.96261133951338,
            -1.0756585265744967,
            21.67857216120416,
            5.321799464377119,
            -19.622024511161218
          ],
          "medianReductionPct": 2.1230704689013113,
          "positiveRounds": 3
        },
        {
          "scenario": "stream/32-writes",
          "meanLatencyReductionPct": [
            -0.41752522048921215,
            1.651162804411177,
            15.405390206450997,
            -0.4670688065785411,
            3.295422430253314,
            18.311656677046283
          ],
          "medianReductionPct": 2.4732926173322456,
          "positiveRounds": 4
        },
        {
          "scenario": "buffered/1-write",
          "meanLatencyReductionPct": [
            -9.836342811552544,
            12.458163354674845,
            13.483355745135805,
            -16.665510921413794,
            -2.0915733693030125,
            6.587279014062619
          ],
          "medianReductionPct": 2.2478528223798033,
          "positiveRounds": 3
        },
        {
          "scenario": "buffered/32-writes",
          "meanLatencyReductionPct": [
            10.437529638041775,
            1.7487817793889415,
            -10.029458919902346,
            7.319813114025697,
            8.580079095750659,
            -25.7325799341928
          ],
          "medianReductionPct": 4.53429744670732,
          "positiveRounds": 4
        }
      ]
    },
    {
      "runtime": "deno",
      "version": "2.9.8",
      "v8": "15.0.245.2-rusty",
      "completed": 3040,
      "assertedSignals": 1520,
      "measurements": [
        {
          "scenario": "stream/1-write",
          "variant": "bodySignal",
          "rounds": [
            {
              "round": 0,
              "totalMs": 27.030777000000057,
              "rps": 2219.692019951919
            },
            {
              "round": 1,
              "totalMs": 14.871377999999936,
              "rps": 4034.5958525161727
            },
            {
              "round": 2,
              "totalMs": 14.78005700000017,
              "rps": 4059.5242629983977
            },
            {
              "round": 3,
              "totalMs": 14.73941000000059,
              "rps": 4070.71924859934
            },
            {
              "round": 4,
              "totalMs": 14.729030999999395,
              "rps": 4073.5877329610116
            },
            {
              "round": 5,
              "totalMs": 13.91794100000152,
              "rps": 4310.98249374627
            }
          ],
          "count": 360,
          "p50Ms": 0.24516400000004523,
          "p95Ms": 0.5087609999999927,
          "rps": 3597.5323086881185,
          "clientChunks": {
            "min": 1,
            "p50": 1,
            "p95": 1,
            "max": 2
          }
        },
        {
          "scenario": "stream/1-write",
          "variant": "masked",
          "rounds": [
            {
              "round": 0,
              "totalMs": 26.6277860000001,
              "rps": 2253.2853463671286
            },
            {
              "round": 1,
              "totalMs": 17.259967999999958,
              "rps": 3476.2520996562766
            },
            {
              "round": 2,
              "totalMs": 16.90308400000015,
              "rps": 3549.6480997195226
            },
            {
              "round": 3,
              "totalMs": 17.66941700000052,
              "rps": 3395.6977754273516
            },
            {
              "round": 4,
              "totalMs": 15.306490999999141,
              "rps": 3919.905613899578
            },
            {
              "round": 5,
              "totalMs": 15.682486000000836,
              "rps": 3825.9240276061337
            }
          ],
          "count": 360,
          "p50Ms": 0.27556300000014744,
          "p95Ms": 0.5016529999999761,
          "rps": 3289.1962183891587,
          "clientChunks": {
            "min": 1,
            "p50": 1,
            "p95": 1,
            "max": 2
          }
        },
        {
          "scenario": "stream/32-writes",
          "variant": "bodySignal",
          "rounds": [
            {
              "round": 0,
              "totalMs": 38.92066600000021,
              "rps": 1541.597463928281
            },
            {
              "round": 1,
              "totalMs": 33.81699600000002,
              "rps": 1774.2557618068727
            },
            {
              "round": 2,
              "totalMs": 31.63394400000027,
              "rps": 1896.6967887405847
            },
            {
              "round": 3,
              "totalMs": 27.986402000000908,
              "rps": 2143.8983117586195
            },
            {
              "round": 4,
              "totalMs": 30.748747000001913,
              "rps": 1951.29902366416
            },
            {
              "round": 5,
              "totalMs": 28.937926000000516,
              "rps": 2073.4036019028777
            }
          ],
          "count": 360,
          "p50Ms": 0.45155399999998735,
          "p95Ms": 0.7727730000000292,
          "rps": 1874.563763627449,
          "clientChunks": {
            "min": 1,
            "p50": 8,
            "p95": 12,
            "max": 20
          }
        },
        {
          "scenario": "stream/32-writes",
          "variant": "masked",
          "rounds": [
            {
              "round": 0,
              "totalMs": 44.01696899999999,
              "rps": 1363.110667615483
            },
            {
              "round": 1,
              "totalMs": 36.83289599999989,
              "rps": 1628.9786173750817
            },
            {
              "round": 2,
              "totalMs": 29.392840000000092,
              "rps": 2041.3134627344555
            },
            {
              "round": 3,
              "totalMs": 32.419456999999284,
              "rps": 1850.7404365224663
            },
            {
              "round": 4,
              "totalMs": 29.464692000000923,
              "rps": 2036.3355571474538
            },
            {
              "round": 5,
              "totalMs": 28.27125299999875,
              "rps": 2122.29716171415
            }
          ],
          "count": 360,
          "p50Ms": 0.48365100000000893,
          "p95Ms": 0.8044889999999896,
          "rps": 1796.4241548449454,
          "clientChunks": {
            "min": 1,
            "p50": 6,
            "p95": 10,
            "max": 13
          }
        },
        {
          "scenario": "buffered/1-write",
          "variant": "bodySignal",
          "rounds": [
            {
              "round": 0,
              "totalMs": 20.588223999999798,
              "rps": 2914.2873129804975
            },
            {
              "round": 1,
              "totalMs": 17.841913999999633,
              "rps": 3362.8679075575205
            },
            {
              "round": 2,
              "totalMs": 20.949191999999584,
              "rps": 2864.072275436742
            },
            {
              "round": 3,
              "totalMs": 14.348903000000519,
              "rps": 4181.504328240133
            },
            {
              "round": 4,
              "totalMs": 15.514956999999868,
              "rps": 3867.235983960543
            },
            {
              "round": 5,
              "totalMs": 15.636083999999528,
              "rps": 3837.277927133278
            }
          ],
          "count": 360,
          "p50Ms": 0.2654609999999593,
          "p95Ms": 0.4111120000000028,
          "rps": 3432.5180397416143,
          "clientChunks": null
        },
        {
          "scenario": "buffered/1-write",
          "variant": "masked",
          "rounds": [
            {
              "round": 0,
              "totalMs": 27.09392699999995,
              "rps": 2214.5184048071033
            },
            {
              "round": 1,
              "totalMs": 22.300670000000878,
              "rps": 2690.5021239271123
            },
            {
              "round": 2,
              "totalMs": 17.649222000000236,
              "rps": 3399.583279081605
            },
            {
              "round": 3,
              "totalMs": 15.339508999999907,
              "rps": 3911.4680919708944
            },
            {
              "round": 4,
              "totalMs": 18.87262200000032,
              "rps": 3179.2084851802247
            },
            {
              "round": 5,
              "totalMs": 15.352135000000317,
              "rps": 3908.251197634646
            }
          ],
          "count": 360,
          "p50Ms": 0.2876770000000306,
          "p95Ms": 0.5397560000000112,
          "rps": 3087.264489421939,
          "clientChunks": null
        },
        {
          "scenario": "buffered/32-writes",
          "variant": "bodySignal",
          "rounds": [
            {
              "round": 0,
              "totalMs": 34.032984,
              "rps": 1762.9955692395354
            },
            {
              "round": 1,
              "totalMs": 33.201363000000356,
              "rps": 1807.154724340665
            },
            {
              "round": 2,
              "totalMs": 31.649879000000055,
              "rps": 1895.741844700256
            },
            {
              "round": 3,
              "totalMs": 32.208447000002025,
              "rps": 1862.8653533030085
            },
            {
              "round": 4,
              "totalMs": 28.947476999999253,
              "rps": 2072.719498144918
            },
            {
              "round": 5,
              "totalMs": 30.495620000000372,
              "rps": 1967.4956600324658
            }
          ],
          "count": 360,
          "p50Ms": 0.49430099999995036,
          "p95Ms": 0.643730000000005,
          "rps": 1889.4090070331472,
          "clientChunks": null
        },
        {
          "scenario": "buffered/32-writes",
          "variant": "masked",
          "rounds": [
            {
              "round": 0,
              "totalMs": 39.770992000000206,
              "rps": 1508.6372499835984
            },
            {
              "round": 1,
              "totalMs": 34.060737000000586,
              "rps": 1761.559064326734
            },
            {
              "round": 2,
              "totalMs": 31.494838000000186,
              "rps": 1905.0740949993026
            },
            {
              "round": 3,
              "totalMs": 29.943621999999777,
              "rps": 2003.7656099185479
            },
            {
              "round": 4,
              "totalMs": 32.492260000000215,
              "rps": 1846.5936195266074
            },
            {
              "round": 5,
              "totalMs": 30.592420000000857,
              "rps": 1961.2701446959188
            }
          ],
          "count": 360,
          "p50Ms": 0.49898099999995793,
          "p95Ms": 0.7198580000000447,
          "rps": 1814.928979635971,
          "clientChunks": null
        }
      ],
      "paired": [
        {
          "scenario": "stream/1-write",
          "meanLatencyReductionPct": [
            -1.5134228583628895,
            13.83890167119677,
            12.559997927005274,
            16.582363753143902,
            3.772647826335762,
            11.251691855482749
          ],
          "medianReductionPct": 11.905844891244012,
          "positiveRounds": 5
        },
        {
          "scenario": "stream/32-writes",
          "meanLatencyReductionPct": [
            11.57804164116748,
            8.188061020235505,
            -7.624659610980666,
            13.674056909708499,
            -4.357944756391641,
            -2.3581303594920167
          ],
          "medianReductionPct": 2.914965330371744,
          "positiveRounds": 3
        },
        {
          "scenario": "buffered/1-write",
          "meanLatencyReductionPct": [
            24.01166504951521,
            19.99382081346017,
            -18.69753805578118,
            6.45787293452088,
            17.7911950973235,
            -1.8495733655234714
          ],
          "medianReductionPct": 12.12453401592219,
          "positiveRounds": 4
        },
        {
          "scenario": "buffered/32-writes",
          "meanLatencyReductionPct": [
            14.42762101584033,
            2.5230634322452095,
            -0.4922743212709024,
            -7.5636307458137875,
            10.909622784013607,
            0.316418250012529
          ],
          "medianReductionPct": 1.4197408411288692,
          "positiveRounds": 4
        }
      ]
    },
    {
      "runtime": "node",
      "version": "26.13.1",
      "v8": "14.6.202.34-node.40",
      "completed": 3040,
      "assertedSignals": 1520,
      "measurements": [
        {
          "scenario": "stream/1-write",
          "variant": "bodySignal",
          "rounds": [
            {
              "round": 0,
              "totalMs": 20.891251000000295,
              "rps": 2872.0156586122657
            },
            {
              "round": 1,
              "totalMs": 15.691510000000335,
              "rps": 3823.723784390331
            },
            {
              "round": 2,
              "totalMs": 11.01359699999955,
              "rps": 5447.81146432019
            },
            {
              "round": 3,
              "totalMs": 11.435033999999177,
              "rps": 5247.032934051995
            },
            {
              "round": 4,
              "totalMs": 11.233557000000474,
              "rps": 5341.139943474491
            },
            {
              "round": 5,
              "totalMs": 13.309322999999267,
              "rps": 4508.11810638327
            }
          ],
          "count": 360,
          "p50Ms": 0.18592999999987114,
          "p95Ms": 0.3854760000000397,
          "rps": 4307.5457480503555,
          "clientChunks": {
            "min": 2,
            "p50": 2,
            "p95": 2,
            "max": 2
          }
        },
        {
          "scenario": "stream/1-write",
          "variant": "masked",
          "rounds": [
            {
              "round": 0,
              "totalMs": 17.425227999999606,
              "rps": 3443.283496778427
            },
            {
              "round": 1,
              "totalMs": 15.83725800000036,
              "rps": 3788.5346061798473
            },
            {
              "round": 2,
              "totalMs": 15.88851300000033,
              "rps": 3776.3131137570113
            },
            {
              "round": 3,
              "totalMs": 13.858834999999544,
              "rps": 4329.368233332886
            },
            {
              "round": 4,
              "totalMs": 14.55068099999994,
              "rps": 4123.518342543572
            },
            {
              "round": 5,
              "totalMs": 13.463961999999356,
              "rps": 4456.340563052901
            }
          ],
          "count": 360,
          "p50Ms": 0.20182099999999537,
          "p95Ms": 0.33900399999998854,
          "rps": 3954.980153305395,
          "clientChunks": {
            "min": 2,
            "p50": 2,
            "p95": 2,
            "max": 2
          }
        },
        {
          "scenario": "stream/32-writes",
          "variant": "bodySignal",
          "rounds": [
            {
              "round": 0,
              "totalMs": 25.98275099999995,
              "rps": 2309.2243003829776
            },
            {
              "round": 1,
              "totalMs": 25.13099299999999,
              "rps": 2387.4902197457945
            },
            {
              "round": 2,
              "totalMs": 23.120276999999987,
              "rps": 2595.12461723534
            },
            {
              "round": 3,
              "totalMs": 25.493153999999777,
              "rps": 2353.5730416095444
            },
            {
              "round": 4,
              "totalMs": 24.02650399999925,
              "rps": 2497.2422121837567
            },
            {
              "round": 5,
              "totalMs": 24.3353419999994,
              "rps": 2465.5498985796658
            }
          ],
          "count": 360,
          "p50Ms": 0.39152899999999136,
          "p95Ms": 0.509617999999989,
          "rps": 2430.970220270441,
          "clientChunks": {
            "min": 2,
            "p50": 15,
            "p95": 19,
            "max": 23
          }
        },
        {
          "scenario": "stream/32-writes",
          "variant": "masked",
          "rounds": [
            {
              "round": 0,
              "totalMs": 29.62442200000004,
              "rps": 2025.3559715021586
            },
            {
              "round": 1,
              "totalMs": 26.689742999999453,
              "rps": 2248.054617835819
            },
            {
              "round": 2,
              "totalMs": 26.768380999999295,
              "rps": 2241.450463515204
            },
            {
              "round": 3,
              "totalMs": 26.182042000000365,
              "rps": 2291.647076266976
            },
            {
              "round": 4,
              "totalMs": 25.860207999999375,
              "rps": 2320.166953026884
            },
            {
              "round": 5,
              "totalMs": 24.612359999999626,
              "rps": 2437.799544619082
            }
          ],
          "count": 360,
          "p50Ms": 0.39591999999993277,
          "p95Ms": 0.6416849999999954,
          "rps": 2253.702325838355,
          "clientChunks": {
            "min": 2,
            "p50": 12,
            "p95": 18,
            "max": 21
          }
        },
        {
          "scenario": "buffered/1-write",
          "variant": "bodySignal",
          "rounds": [
            {
              "round": 0,
              "totalMs": 16.24716700000039,
              "rps": 3692.951515793404
            },
            {
              "round": 1,
              "totalMs": 14.86442400000044,
              "rps": 4036.4833511206502
            },
            {
              "round": 2,
              "totalMs": 13.343809000000306,
              "rps": 4496.4672381026
            },
            {
              "round": 3,
              "totalMs": 14.114144999999553,
              "rps": 4251.0545272137915
            },
            {
              "round": 4,
              "totalMs": 12.7851390000003,
              "rps": 4692.948586636297
            },
            {
              "round": 5,
              "totalMs": 12.697841000000608,
              "rps": 4725.212734983618
            }
          ],
          "count": 360,
          "p50Ms": 0.18183299999986957,
          "p95Ms": 0.3490639999999985,
          "rps": 4283.036113430181,
          "clientChunks": null
        },
        {
          "scenario": "buffered/1-write",
          "variant": "masked",
          "rounds": [
            {
              "round": 0,
              "totalMs": 16.192134999999666,
              "rps": 3705.502702392318
            },
            {
              "round": 1,
              "totalMs": 11.05305300000009,
              "rps": 5428.364452789606
            },
            {
              "round": 2,
              "totalMs": 10.310253999999873,
              "rps": 5819.449258961103
            },
            {
              "round": 3,
              "totalMs": 9.753398000000516,
              "rps": 6151.702206758796
            },
            {
              "round": 4,
              "totalMs": 9.937390000000732,
              "rps": 6037.802682595287
            },
            {
              "round": 5,
              "totalMs": 9.87948200000119,
              "rps": 6073.192906267026
            }
          ],
          "count": 360,
          "p50Ms": 0.16882600000008097,
          "p95Ms": 0.28118299999999863,
          "rps": 5363.07160510996,
          "clientChunks": null
        },
        {
          "scenario": "buffered/32-writes",
          "variant": "bodySignal",
          "rounds": [
            {
              "round": 0,
              "totalMs": 30.115683999999703,
              "rps": 1992.3173586228554
            },
            {
              "round": 1,
              "totalMs": 27.341057999999634,
              "rps": 2194.5017636113716
            },
            {
              "round": 2,
              "totalMs": 26.787226000000032,
              "rps": 2239.8735875077145
            },
            {
              "round": 3,
              "totalMs": 27.220884000000524,
              "rps": 2204.189988833531
            },
            {
              "round": 4,
              "totalMs": 23.131580999999414,
              "rps": 2593.856425118608
            },
            {
              "round": 5,
              "totalMs": 23.78789099999949,
              "rps": 2522.291698747118
            }
          ],
          "count": 360,
          "p50Ms": 0.39957799999979215,
          "p95Ms": 0.5489090000000942,
          "rps": 2272.952214639643,
          "clientChunks": null
        },
        {
          "scenario": "buffered/32-writes",
          "variant": "masked",
          "rounds": [
            {
              "round": 0,
              "totalMs": 27.513396000000057,
              "rps": 2180.7558761557416
            },
            {
              "round": 1,
              "totalMs": 24.276707000000442,
              "rps": 2471.504887380274
            },
            {
              "round": 2,
              "totalMs": 25.960109999999418,
              "rps": 2311.2382805774455
            },
            {
              "round": 3,
              "totalMs": 23.71742099999915,
              "rps": 2529.786016784968
            },
            {
              "round": 4,
              "totalMs": 25.994425999999976,
              "rps": 2308.1871475061635
            },
            {
              "round": 5,
              "totalMs": 25.26824299999953,
              "rps": 2374.522043341166
            }
          ],
          "count": 360,
          "p50Ms": 0.3971390000000383,
          "p95Ms": 0.5265509999999267,
          "rps": 2357.096089830997,
          "clientChunks": null
        }
      ],
      "paired": [
        {
          "scenario": "stream/1-write",
          "meanLatencyReductionPct": [
            -19.890832992261377,
            0.9202855696359924,
            30.682015365444705,
            17.489211755536783,
            22.79703609748217,
            1.148540080550553
          ],
          "medianReductionPct": 9.318875918043668,
          "positiveRounds": 5
        },
        {
          "scenario": "stream/32-writes",
          "meanLatencyReductionPct": [
            12.292800176827356,
            5.840258559250633,
            13.628407336250191,
            2.631146951794583,
            7.0908323707225,
            1.125523923753069
          ],
          "medianReductionPct": 6.465545464986566,
          "positiveRounds": 6
        },
        {
          "scenario": "buffered/1-write",
          "meanLatencyReductionPct": [
            -0.33986870786788526,
            -34.482518087991785,
            -29.422698994617114,
            -44.71002823835146,
            -28.65691091925906,
            -28.527396476850498
          ],
          "medianReductionPct": -29.039804956938088,
          "positiveRounds": 0
        },
        {
          "scenario": "buffered/32-writes",
          "meanLatencyReductionPct": [
            -9.45825807908134,
            -12.622597455244389,
            -3.186103602799184,
            -14.771686179544986,
            11.013303390505968,
            5.858547426507121
          ],
          "medianReductionPct": -6.322180840940262,
          "positiveRounds": 2
        }
      ]
    }
  ]
}
```
