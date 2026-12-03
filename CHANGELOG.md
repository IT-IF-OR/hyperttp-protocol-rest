# Changelog

## [0.1.4] - 2026-12-04

### Added

- Allocation and throughput benchmarks for REST client/server paths, sender stages, and stream scaling.
- Regression tests for body conversion, query parsing, stream completion, cancellation, source errors, and abort-listener cleanup.

### Changed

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
