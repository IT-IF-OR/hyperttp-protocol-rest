import { describe, expect, it } from "vitest";
import type { RequestContext, ServerRequestContext } from "@hyperttp/types";
import { RestSender, RestReceiver } from "../src/index.js";

const ctx: RequestContext & ServerRequestContext = {
  requestId: "regression",
  startTime: 0,
  meta: {},
  state: {},
};
const sender = new RestSender();
const receiver = new RestReceiver();

describe("REST allocation fast paths", () => {
  it("normalizes null-prototype headers, ignores inherited and hidden keys", () => {
    const headers = Object.assign(Object.create(null), { "X-Own": "yes", hasOwnProperty: "ok" });
    Object.defineProperty(headers, "X-Hidden", { value: "hidden" });
    const prepared = sender.prepare(
      { protocol: "rest", input: { method: "GET", url: "/", headers } },
      ctx,
    );
    expect(prepared.headers).toEqual({ "x-own": "yes", hasownproperty: "ok" });
  });

  it("serializes only own query keys, arrays and scalar values before fragments", () => {
    const query = Object.assign(Object.create({ inherited: "no" }), {
      "a b": ["x+y", "&"],
      zero: 0,
      flag: false,
      empty: [],
      absent: undefined,
      nil: null,
    });
    const prepared = sender.prepare(
      { protocol: "rest", input: { method: "GET", url: "/path?old=1#fragment", query } },
      ctx,
    );
    expect(prepared.url).toBe("/path?old=1&a%20b=x%2By&a%20b=%26&zero=0&flag=false#fragment");
  });

  it("supports null-prototype query and preserves URL for empty values", () => {
    const query = Object.assign(Object.create(null), { hasOwnProperty: "yes" });
    expect(
      sender.prepare({ protocol: "rest", input: { method: "GET", url: "/#hash", query } }, ctx).url,
    ).toBe("/?hasOwnProperty=yes#hash");
    expect(
      sender.prepare(
        { protocol: "rest", input: { method: "GET", url: "/#hash", query: { empty: [] } } },
        ctx,
      ).url,
    ).toBe("/#hash");
  });

  it("matches WHATWG URL paths and queries for fast paths and fallback inputs", () => {
    const urls = [
      "/",
      "/users/123",
      "/a-b_c~d",
      "/a//b/",
      "/a!$&'()*+,;=:@/Z09",
      "",
      "relative",
      "../users",
      "/.",
      "/..",
      "/a/../b",
      "/a/./b",
      "/%2e%2e/b",
      "/a%20b",
      "/%zz",
      "/a?tag=a&tag=b&q=hello+world",
      "/?__proto__=safe&constructor=x",
      "/a?",
      "/a#fragment",
      "/a?x=1#hash",
      "//example.org/path",
      "https://example.org/a/../b?x=1",
      "/a\\b",
      "/a\tb",
      "/a\nb",
      "/a b",
      "/путь",
      "/😀",
      "/a.",
      "/a/..;x",
      "/a\u0000b",
      "/a[1]",
      "/a<1>",
      '/a"b',
      "/a`b",
      "/a{b}",
      "/a|b",
      "http://[",
    ];
    let seed = 12345;
    const alphabet = "abcAZ09/_-~.!?%#\\ :@&=+\t\né";
    for (let i = 0; i < 2000; i++) {
      let url = "/";
      for (let j = 0; j < i % 40; j++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        url += alphabet[seed % alphabet.length];
      }
      urls.push(url);
    }
    for (const input of urls) {
      let expected: URL;
      try {
        expected = new URL(input, "http://hyperttp.local");
      } catch {
        expect(() =>
          receiver.receive({ protocol: "rest", method: "GET", url: input, headers: {} }, ctx),
        ).toThrow();
        continue;
      }
      const result = receiver.receive(
        { protocol: "rest", method: "GET", url: input, headers: {} },
        ctx,
      );
      const query: Record<string, string | string[]> = Object.create(null);
      // Match the receiver's existing URLSearchParams(search.slice(1)) contract,
      // including URLSearchParams' own removal of an initial question mark.
      for (const [key, value] of new URLSearchParams(expected.search.slice(1))) {
        const previous = query[key];
        if (previous === undefined) query[key] = value;
        else if (Array.isArray(previous)) previous.push(value);
        else query[key] = [previous, value];
      }
      expect(result.path, input).toBe(expected.pathname);
      expect(result.query, input).toEqual(query);
      expect(Object.getPrototypeOf(result.query)).toBeNull();
    }
  });

  it.each([
    "tag=a&tag=b&tag=c&q=hello+world",
    "__proto__=a&constructor=b&toString=c&__proto__=d",
    "=first&=second&empty=&missing&&tail=",
    "a%20b=one&a+b=two&%61%20b=three",
    "q=%&q=%2&q=%GG&q=%FF&q=%E2%82&q=%ED%A0%80",
    "bom=%EF%BB%BF&emoji=%F0%9F%98%80&nul=%00&equals=a=b",
    "q=привет&q=😀&q=\ud800",
    "?first=one&first=two",
    "&&&",
  ])("preserves forgiving query decoding and repeated values for %s", (search) => {
    const url = `/query?${search}#ignored`;
    const expected: Record<string, string | string[]> = Object.create(null);
    new URLSearchParams(new URL(url, "http://hyperttp.local").search.slice(1)).forEach(
      (value, key) => {
        const previous = expected[key];
        if (previous === undefined) expected[key] = value;
        else if (Array.isArray(previous)) previous.push(value);
        else expected[key] = [previous, value];
      },
    );
    const raw = { protocol: "rest" as const, method: "GET", url, headers: {} };
    const first = receiver.receive(raw, ctx).query;
    const second = receiver.receive(raw, ctx).query;
    expect(first).toEqual(expected);
    expect(Object.keys(first)).toEqual(Object.keys(expected));
    expect(Object.getPrototypeOf(first)).toBeNull();
    expect(first).not.toBe(second);
    for (const key of Object.keys(first)) {
      if (Array.isArray(first[key])) expect(first[key]).not.toBe(second[key]);
    }
  });

  it("keeps empty query records independent, extensible and safe for special keys", () => {
    const raw = { protocol: "rest" as const, method: "GET", url: "/simple", headers: {} };
    const first = receiver.receive(raw, ctx).query as Record<string, string>;
    const second = receiver.receive(raw, ctx).query;
    first.__proto__ = "own value";
    Object.assign(first, { constructor: "own constructor" });
    expect(Object.getPrototypeOf(first)).toBeNull();
    expect(first.__proto__).toBe("own value");
    expect(Object.keys(second)).toEqual([]);
    expect(Object.isExtensible(first)).toBe(true);
  });

  it("returns independent null-prototype empty query records", () => {
    const raw = { protocol: "rest" as const, method: "GET", url: "/path?", headers: {} };
    const a = receiver.receive(raw, ctx);
    const b = receiver.receive(raw, ctx);
    expect(Object.getPrototypeOf(a.query)).toBeNull();
    expect(Object.keys(a.query)).toEqual([]);
    expect(a.query).not.toBe(b.query);
  });

  it.each(["string", "bytes", "arraybuffer", "view"])(
    "decodes JSON from %s with mixed-case headers",
    (kind) => {
      const text = '{"value":42}';
      const bytes = new TextEncoder().encode(text);
      const body =
        kind === "string"
          ? text
          : kind === "bytes"
            ? bytes
            : kind === "arraybuffer"
              ? bytes.buffer
              : new DataView(bytes.buffer);
      expect(
        receiver.receive(
          {
            protocol: "rest",
            method: "POST",
            url: "/",
            headers: { "Content-Type": ["application/json"] },
            body,
          },
          ctx,
        ).body,
      ).toEqual({ value: 42 });
    },
  );

  it.each([
    { bytes: [], text: "" },
    { bytes: [0xef, 0xbb, 0xbf, 0x7b, 0x7d], text: "{}", bom: true },
    { bytes: [0xc0, 0xaf], text: "\ufffd\ufffd" },
    { bytes: [0xe2, 0x82], text: "\ufffd" },
    { bytes: [0xed, 0xa0, 0x80], text: "\ufffd\ufffd\ufffd" },
    { bytes: [0xf4, 0x90, 0x80, 0x80], text: "\ufffd\ufffd\ufffd\ufffd" },
    { bytes: [0x61, 0, 0xf0, 0x9f, 0x98, 0x80], text: "a\0😀" },
    { bytes: [0xe2], text: "\ufffd" },
    { bytes: [0x82, 0xac], text: "\ufffd\ufffd" },
    {
      bytes: [0x7b, 0x22, 0x6f, 0x6b, 0x22, 0x3a, 0x74, 0x72, 0x75, 0x65, 0x7d],
      text: '{"ok":true}',
    },
  ])("decodes native UTF-8 bodies independently for $bytes", ({ bytes: values, text, bom }) => {
    const bytes = new Uint8Array(values);
    const padded = new Uint8Array(bytes.length + 4);
    padded.fill(0x78);
    padded.set(bytes, 2);
    // The existing Buffer backend preserves BOM; the browser's native decoder strips it.
    const expected = bom && typeof Buffer !== "undefined" ? `\ufeff${text}` : text;
    for (const body of [
      bytes,
      bytes.buffer,
      padded.subarray(2, 2 + bytes.length),
      new DataView(padded.buffer, 2, bytes.length),
    ]) {
      for (const contentType of ["text/plain", "application/json"]) {
        let parsed: unknown = expected;
        if (contentType === "application/json") {
          try {
            parsed = JSON.parse(expected);
          } catch {
            /* Invalid JSON remains text. */
          }
        }
        expect(
          receiver.receive(
            {
              protocol: "rest",
              method: "POST",
              url: "/",
              headers: { "content-type": contentType },
              body,
            },
            ctx,
          ).body,
        ).toEqual(parsed);
      }
    }
  });

  it("preserves malformed JSON and binary payloads", () => {
    expect(
      receiver.receive(
        {
          protocol: "rest",
          method: "POST",
          url: "/",
          headers: { "content-type": "application/json" },
          body: "{",
        },
        ctx,
      ).body,
    ).toBe("{");
    const bytes = new Uint8Array([1, 2]);
    expect(
      receiver.receive(
        { protocol: "rest", method: "POST", url: "/", headers: {}, body: bytes },
        ctx,
      ).body,
    ).toBe(bytes);
  });

  it("preserves case-insensitive content-type presence and response header ownership", () => {
    const headers = Object.assign(Object.create({ "content-type": "inherited" }), {
      "Content-Type": "",
      "X-Own": "yes",
    });
    const result = receiver.respond({ headers, body: { ok: true } }, ctx);
    expect(result.headers).toEqual({ "Content-Type": "", "X-Own": "yes" });
    expect(result.headers).not.toBe(headers);
    expect(Object.hasOwn(headers, "content-type")).toBe(false);
    expect(
      receiver.respond({ headers: Object.create({ "Content-Type": "inherited" }), body: {} }, ctx)
        .headers,
    ).toEqual({ "content-type": "application/json" });
  });
});
