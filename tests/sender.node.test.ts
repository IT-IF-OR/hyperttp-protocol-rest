import { Readable } from "node:stream";
import { describe, it, expect } from "vitest";
import { RestSender } from "../src/index.js";
import type { RequestContext } from "@hyperttp/types";

function makeCtx(): RequestContext {
  return { requestId: "test", startTime: 0, meta: {}, state: {} };
}

describe("Node stream integration", () => {
  it("destroys a Node stream and rejects a pending read on external abort", async () => {
    const source = new Readable({ read() {} });
    const external = new AbortController();
    const sender = new RestSender();
    const ctx = makeCtx();
    const prepared = sender.prepare(
      {
        protocol: "rest",
        input: {
          method: "GET",
          url: "/",
          stream: true,
          timeout: 10000,
          signal: external.signal,
        },
      },
      ctx,
    );
    const raw = await sender.send(
      prepared,
      { execute: async () => ({ status: 200, headers: {}, body: source }) },
      ctx,
    );
    const iterator = (raw.body as AsyncIterable<unknown>)[Symbol.asyncIterator]();
    const failure = new Error("stop stream");
    const pending = expect(iterator.next()).rejects.toBe(failure);
    external.abort(failure);
    await pending;
    expect(source.destroyed).toBe(true);
  });
});
