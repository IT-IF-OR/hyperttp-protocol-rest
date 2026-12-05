# Changelog

## [0.1.5]

### Added

- Add a bounded, sequential HTTP/1.1 loopback benchmark comparing declared and masked `bodySignal` responses through Bun, Deno, and Undici transports. Include buffered controls, full-body validation, paired rounds, and a report separating observed timings from unproven latency gains.

### Changed

- Update the `@hyperttp/types` dependency requirement to `^0.5.8`.
- Avoid a redundant streaming lifecycle wrapper when the transport declares the exact request signal through `TransportResponse.bodySignal` and REST owns no cleanup callbacks. Requests with REST-owned timeout cleanup and responses without this guarantee retain lifecycle binding.
- Removed the incompatible boolean `stealth` option from REST request input and shortcut options. REST no longer reads or forwards this field; configure stealth directly on a supporting transport instead.

## [0.1.4] - 2026-12-04

### Added

- Full shared Vitest suites in Node.js, Bun, Deno and real Chromium, individual runtime scripts and `test:all`, with the Playwright browser provider pinned to 5.1.2.
- CI quality/build/package checks, Node.js 22/24/26, Bun, Deno and Chromium jobs, and non-overwriting version tagging only after every job succeeds on a main push.
- English/Russian README navigation and testing documentation, including Node-only integration boundaries and the existing runtime-specific BOM decoding behavior.
- Shared native UTF-8 and byte-view fixtures; retain Buffer comparisons and Node stream abort regressions as Node-compatibility suites, without skips or browser polyfills.
- Allocation and throughput benchmarks for REST client/server paths, sender stages, and stream scaling.
- Regression tests for body conversion, query parsing, stream completion, cancellation, source errors, and abort-listener cleanup.

### Changed

- Include both Vitest configurations in the test TypeScript project.
- Parse server query parameters with `hformen` (`^0.1.3`) using direct visitation instead of an intermediate parameter collection, preserving repeated keys and null-prototype query records.
- Bypass URL construction for already-normalized simple origin paths; retain WHATWG URL parsing for all other inputs.
- Reduce temporary allocations during request header normalization and query serialization while preserving query encoding, repeated keys, existing queries, and URL fragments.
- Return transport responses directly when body conversion is unnecessary. Preserve `Uint8Array` bodies, view `ArrayBuffer` bodies without copying, and copy only the visible byte range of other typed views.
- Reuse read callbacks in the streaming lifecycle wrapper. Keep cancellation and timeout handling active until stream completion or cancellation, and preserve source body identity when no lifecycle binding is needed.
- Expand bilingual JSDoc for public REST types, sender and receiver methods, body conversion, streaming, timeout cleanup, and protocol configuration.
- Update the `@hyperttp/types` peer dependency to `^0.5.6`.

## [0.1.3] - 2026-11-24

### Fixed

- Preserved HTTP trailers on parsed REST responses, including gRPC responses sharing an HTTP/2 listener.
