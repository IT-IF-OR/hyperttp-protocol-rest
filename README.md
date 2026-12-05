# @hyperttp/protocol-rest

[English](https://github.com/IT-IF-OR/hyperttp-protocol-rest/blob/main/README.md) | [Русский](https://github.com/IT-IF-OR/hyperttp-protocol-rest/blob/main/lang/ru/README.md)

REST sender, receiver and public REST types for Hyperttp. This package replaces
`@hyperttp/sender-rest` and the REST implementation formerly built into core.
The legacy sender used protocol `http`; the canonical protocol identifier is `rest`.

```ts
import { HyperCore } from "@hyperttp/core";
import { RestProtocol } from "@hyperttp/protocol-rest";

const core = new HyperCore({ protocols: [RestProtocol] });
const response = await core.rest.get("https://example.com/users");
await core.destroy();
```

`HyperClient` from `hyperttp` registers REST automatically. Direct `HyperCore`
consumers must register `RestProtocol` explicitly. Importing types alone does
not register a protocol at runtime.

Exports include `RestProtocol`, `RestSender`, `RestReceiver`, `HttpMethod`,
`RestInput`, `RestRequestOptions`, `RestClientMethods`, `RestServerInput`,
`RestServerResponse`, `RestServerHandler`, `RestHeaders`, `HyperClientError`
and `TimeoutError`.

REST request/response and client method types augment `@hyperttp/types` through
module augmentation. This package has no runtime dependency on core.

## Server

```ts
await core.listen({
  protocol: "rest",
  port: 3000,
  handler: (request) => ({ status: 200, body: { path: request.path } }),
});
```

The receiver decodes requests and serializes responses; listening and transport
ownership remain with core. Application validation and authorization are not
provided by the protocol. Transport body limits, redirects and credentials are
transport responsibilities.

## Migration

- Replace REST imports from `@hyperttp/core` and `@hyperttp/core/rest` with
  `@hyperttp/protocol-rest`.
- Replace the legacy `@hyperttp/sender-rest` package with this package; change
  protocol `http` to `rest` and use the canonical `RestInput` request contract.
- Add `protocols: [RestProtocol]` when constructing `HyperCore` directly.
- REST-generated errors now belong to this package: import `TimeoutError` here,
  or inspect stable error codes rather than using core's class identity.

Core retains HTTP-capable fallback transports, but no REST sender/receiver.
This is a breaking change for direct core consumers. The local version has not
been raised automatically; choose the appropriate major release before publishing core.

## Testing and CI

Install dependencies with Bun (CI uses Bun 1.4.5), then install real Chromium:

```sh
bun install --ignore-scripts
bunx --no-install playwright install --with-deps chromium
bun run test:all
```

`test:all` runs the complete shared suite in Node.js, Bun, Deno and headless
Chromium through Vitest 5.1.2 and `@vitest/browser-playwright` 5.1.2. These are
native runtime/browser executions, not DOM emulation or Node API polyfills.
Install all three command-line runtimes before running the aggregate command.

| Command | Scope |
| --- | --- |
| `bun run test` / `bun run test:node` | Node.js, shared and Node-compatibility tests |
| `bun run test:bun` | Bun, shared and Node-compatibility tests |
| `bun run test:deno` | Deno, shared and Node-compatibility tests (requires `-A` for the test runner) |
| `bun run test:browser` | Real Chromium, every shared `tests/**/*.test.ts` suite |
| `bun run typecheck` | Source, tests and both Vitest configurations |
| `bun run lint` / `bun run format:check` | Source and test quality checks |
| `bun run build` | Build the distributable package |

Only `tests/**/*.node.test.ts` is excluded from Chromium: the Node `Readable`
abort integration and Buffer-specific UTF-8/BOM comparisons. These still run in
Node.js, Bun and Deno. Shared tests retain Web streams, async iterables,
cancellation, timeout cleanup, body conversion, malformed UTF-8, byte views and
query regressions without skips. Shared decoding fixtures also exercise native
browser behavior: the receiver currently preserves a UTF-8 BOM when Buffer is
available but strips it with its browser TextDecoder backend. Consequently,
BOM-prefixed JSON remains text in the Buffer backend but parses in the browser;
this pre-existing runtime difference is covered, not normalized by a polyfill.
Browser tests cover protocol logic, not a Node stream or a listening HTTP server.

CI runs quality/build/package-content checks, the full suites on Node.js 22/24/26,
Bun 1.4.5, Deno 2.9.x and Chromium. After **all** jobs succeed on a `main` push,
a write-scoped tag job creates the annotated `v<package.json version>` tag only
if absent. Existing tags are never moved; remote lookup errors fail the job.
Pull requests, manual runs and reusable workflow calls cannot create tags.
Tagging does not publish the package or change its version.
