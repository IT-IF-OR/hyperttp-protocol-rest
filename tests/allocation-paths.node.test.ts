import { describe, expect, it } from "vitest";
import type { ServerRequestContext } from "@hyperttp/types";
import { RestReceiver } from "../src/index.js";

const ctx: ServerRequestContext = {
  requestId: "regression",
  startTime: 0,
  meta: {},
  state: {},
};
const receiver = new RestReceiver();

describe("Buffer decoding integration", () => {
  it.each([
    [],
    [0xef, 0xbb, 0xbf, 0x7b, 0x7d],
    [0xc0, 0xaf],
    [0xe2, 0x82],
    [0xed, 0xa0, 0x80],
    [0xf4, 0x90, 0x80, 0x80],
    [0x61, 0, 0xf0, 0x9f, 0x98, 0x80],
  ])("matches Buffer UTF-8 decoding for %j across body representations", (...values) => {
    const bytes = new Uint8Array(values);
    const padded = new Uint8Array(bytes.length + 4);
    padded.fill(0x78);
    padded.set(bytes, 2);
    const expected = Buffer.from(bytes).toString("utf8");
    for (const body of [
      bytes,
      bytes.buffer,
      padded.subarray(2, 2 + bytes.length),
      new DataView(padded.buffer, 2, bytes.length),
      Buffer.from(padded.buffer, 2, bytes.length),
    ]) {
      const result = receiver.receive(
        {
          protocol: "rest",
          method: "POST",
          url: "/",
          headers: { "content-type": "text/plain" },
          body,
        },
        ctx,
      );
      expect(result.body).toBe(expected);
    }
  });

  it("does not strip BOM before JSON parsing or retain decoder state between bodies", () => {
    for (const bytes of [
      new Uint8Array([0xef, 0xbb, 0xbf, 0x7b, 0x7d]),
      new Uint8Array([0xe2]),
      new Uint8Array([0x82, 0xac]),
      new TextEncoder().encode('{"ok":true}'),
    ]) {
      const text = Buffer.from(bytes).toString("utf8");
      let expected: unknown = text;
      try {
        expected = JSON.parse(text);
      } catch {
        /* Invalid JSON remains text. */
      }
      expect(
        receiver.receive(
          {
            protocol: "rest",
            method: "POST",
            url: "/",
            headers: { "content-type": "application/json" },
            body: bytes,
          },
          ctx,
        ).body,
      ).toEqual(expected);
    }
  });
});
