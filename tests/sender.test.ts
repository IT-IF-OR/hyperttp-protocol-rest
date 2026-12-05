import { describe, it, expect, expectTypeOf, vi } from "vitest";
import type { RestInput, RestRequestOptions } from "../src/type.js";
import { RestSender, RestReceiver } from "../src/index.js";
import type { RequestContext } from "@hyperttp/types";

function makeCtx(): RequestContext {
  return { requestId: "test", startTime: 0, meta: {}, state: {} };
}

describe("review regressions", () => {
  it.each(["matching", "missing", "different", "timeout"])(
    "only skips stream binding for a matching signal without owned cleanup: %s",
    async (mode) => {
      vi.useFakeTimers();
      const sender = new RestSender();
      const ctx = makeCtx();
      const external = new AbortController();
      const prepared = sender.prepare(
        {
          protocol: "rest",
          signal: external.signal,
          input: {
            method: "GET",
            url: "/",
            stream: true,
            timeout: mode === "timeout" ? 100 : undefined,
          },
        },
        ctx,
      );
      const body = new ReadableStream();
      try {
        const raw = await sender.send(
          prepared,
          {
            execute: async () => ({
              status: 200,
              headers: {},
              body,
              bodySignal:
                mode === "missing"
                  ? undefined
                  : mode === "different"
                    ? new AbortController().signal
                    : prepared.signal,
            }),
          },
          ctx,
        );
        expect(raw.body === body).toBe(mode === "matching");
        await (raw.body as ReadableStream).cancel();
        expect(body.locked).toBe(false);
        expect(vi.getTimerCount()).toBe(0);
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it.each(["end", "error", "cancel", "abort"])(
    "preserves transport-owned stream lifecycle on %s",
    async (ending) => {
      const external = new AbortController();
      const signal = external.signal;
      const cancel = vi.fn();
      let source!: ReadableStreamDefaultController<Uint8Array>;
      const onAbort = () => {
        source.error(signal.reason);
        signal.removeEventListener("abort", onAbort);
        cancel(signal.reason);
      };
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          source = controller;
          signal.addEventListener("abort", onAbort);
        },
        cancel(reason) {
          signal.removeEventListener("abort", onAbort);
          cancel(reason);
        },
      });
      const sender = new RestSender();
      const ctx = makeCtx();
      const prepared = sender.prepare(
        { protocol: "rest", signal, input: { method: "GET", url: "/", stream: true } },
        ctx,
      );
      const raw = await sender.send(
        prepared,
        { execute: async () => ({ status: 200, headers: {}, body, bodySignal: signal }) },
        ctx,
      );
      expect(raw.body).toBe(body);
      const reader = body.getReader();
      try {
        if (ending === "cancel") {
          await reader.cancel("consumer stopped");
          expect(cancel).toHaveBeenCalledExactlyOnceWith("consumer stopped");
        } else {
          const pending = reader.read();
          if (ending === "end") {
            source.close();
            await expect(pending).resolves.toMatchObject({ done: true });
          } else {
            const reason = new Error("stream stopped");
            const rejected = expect(pending).rejects.toBe(reason);
            if (ending === "abort") external.abort(reason);
            else source.error(reason);
            await rejected;
            await expect(reader.read()).rejects.toBe(reason);
          }
        }
      } finally {
        signal.removeEventListener("abort", onAbort);
        reader.releaseLock();
      }
    },
  );
  it("does not expose or forward transport-specific stealth options", () => {
    expectTypeOf<Extract<keyof RestInput, "stealth">>().toEqualTypeOf<never>();
    expectTypeOf<Extract<keyof RestRequestOptions, "stealth">>().toEqualTypeOf<never>();

    const readStealth = vi.fn(() => ({ fingerprint: "chrome" }));
    const input = {
      method: "GET" as const,
      url: "/",
      get stealth() {
        return readStealth();
      },
    };
    const prepared = new RestSender().prepare({ protocol: "rest", input }, makeCtx());

    expect(readStealth).not.toHaveBeenCalled();
    expect(prepared).not.toHaveProperty("stealth");
  });

  it("does not inspect an unbound streaming body's iterator", async () => {
    const sender = new RestSender();
    const ctx = makeCtx();
    const iterator = vi.fn(() => {
      throw new Error("must not acquire iterator");
    });
    const body = Object.defineProperty({}, Symbol.asyncIterator, { get: iterator });
    const prepared = sender.prepare(
      {
        protocol: "rest",
        input: { method: "GET", url: "/", stream: true },
      },
      ctx,
    );
    const raw = await sender.send(
      prepared,
      {
        execute: async () => ({ status: 200, headers: {}, url: "/", body }),
      },
      ctx,
    );
    expect(raw.body).toBe(body);
    expect(iterator).not.toHaveBeenCalled();
    expect(sender.parse(raw, ctx).data).toBe(body);
  });

  it.each(["end", "cancel", "error"])("preserves an unbound Web stream on %s", async (ending) => {
    const sender = new RestSender();
    const ctx = makeCtx();
    const cancel = vi.fn();
    let source!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        source = controller;
      },
      cancel(reason) {
        cancel(reason);
      },
    });
    const prepared = sender.prepare(
      {
        protocol: "rest",
        input: { method: "GET", url: "/", stream: true },
      },
      ctx,
    );
    const raw = await sender.send(
      prepared,
      {
        execute: async () => ({ status: 200, headers: {}, url: "/", body }),
      },
      ctx,
    );
    expect(raw.body).toBe(body);
    expect(body.locked).toBe(false);
    const reader = body.getReader();
    if (ending === "end") {
      source.enqueue(new Uint8Array([42]));
      source.close();
      expect((await reader.read()).value).toEqual(new Uint8Array([42]));
      expect((await reader.read()).done).toBe(true);
    } else if (ending === "cancel") {
      await reader.cancel("stop");
      expect(cancel).toHaveBeenCalledWith("stop");
    } else {
      const failure = new Error("body failed");
      source.error(failure);
      await expect(reader.read()).rejects.toBe(failure);
    }
    reader.releaseLock();
  });
  it("normalizes only own header keys", () => {
    const headers = Object.assign(Object.create({ "x-inherited": "secret" }), { "X-Own": "yes" });
    const prepared = new RestSender().prepare(
      {
        protocol: "rest",
        input: {
          method: "GET",
          url: "/",
          headers,
        },
      },
      makeCtx(),
    );
    expect(prepared.headers).toEqual({ "x-own": "yes" });
  });

  it.each(["end", "return", "error", "abort", "timeout"])(
    "cleans async iterable lifetime on %s",
    async (ending) => {
      vi.useFakeTimers();
      const external = new AbortController();
      const remove = vi.spyOn(external.signal, "removeEventListener");
      const failure = new Error("iteration failed");
      const returned = vi.fn(async () => ({ done: true as const, value: undefined }));
      const body = {
        [Symbol.asyncIterator]() {
          return this;
        },
        next: vi.fn((): Promise<IteratorResult<unknown>> => {
          if (ending === "end") return Promise.resolve({ done: true, value: undefined });
          if (ending === "error") return Promise.reject(failure);
          return new Promise(() => {});
        }),
        return: returned,
      };
      try {
        const sender = new RestSender();
        const ctx = makeCtx();
        const prepared = sender.prepare(
          {
            protocol: "rest",
            input: {
              method: "GET",
              url: "/",
              stream: true,
              timeout: 100,
              signal: external.signal,
            },
          },
          ctx,
        );
        const raw = await sender.send(
          prepared,
          { execute: async () => ({ status: 200, headers: {}, body }) },
          ctx,
        );
        const iterator = (raw.body as AsyncIterable<unknown>)[Symbol.asyncIterator]();
        expect(remove).not.toHaveBeenCalled();
        expect(vi.getTimerCount()).toBe(1);
        if (ending === "return") {
          await iterator.return?.();
          expect(returned).toHaveBeenCalledOnce();
        } else if (ending === "end") {
          expect((await iterator.next()).done).toBe(true);
        } else {
          const pending = expect(iterator.next()).rejects.toThrow();
          if (ending === "abort") external.abort(failure);
          if (ending === "timeout") await vi.advanceTimersByTimeAsync(100);
          await pending;
          if (ending !== "error") expect(returned).toHaveBeenCalledOnce();
        }
        expect(remove).toHaveBeenCalledWith("abort", expect.any(Function));
        expect(vi.getTimerCount()).toBe(0);
      } finally {
        vi.useRealTimers();
        remove.mockRestore();
      }
    },
  );

  it("encodes JSON and text without a global Buffer", () => {
    vi.stubGlobal("Buffer", undefined);
    try {
      const sender = new RestSender();
      for (const body of ["héllo", { text: "héllo" }]) {
        const prepared = sender.prepare(
          { protocol: "rest", input: { method: "POST", url: "/", body } },
          makeCtx(),
        );
        expect(new TextDecoder().decode(prepared.body as Uint8Array)).toBe(
          typeof body === "string" ? body : JSON.stringify(body),
        );
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("cleans timeout resources when preparation throws", () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const remove = vi.spyOn(controller.signal, "removeEventListener");
    const body: Record<string, unknown> = {};
    body.self = body;
    try {
      expect(() =>
        new RestSender().prepare(
          {
            protocol: "rest",
            input: {
              method: "POST",
              url: "/",
              body,
              timeout: 1000,
              signal: controller.signal,
            },
          },
          makeCtx(),
        ),
      ).toThrow();
      expect(vi.getTimerCount()).toBe(0);
      expect(remove).toHaveBeenCalledWith("abort", expect.any(Function));
    } finally {
      vi.useRealTimers();
      remove.mockRestore();
    }
  });

  it.each([false, true])("releases collected reader locks (failure=%s)", async (fail) => {
    const body = new ReadableStream({
      start(controller) {
        if (fail) controller.error(new Error("read failed"));
        else {
          controller.enqueue(new Uint8Array([1]));
          controller.close();
        }
      },
    });
    const sender = new RestSender();
    const ctx = makeCtx();
    const request = sender.prepare({ protocol: "rest", input: { method: "GET", url: "/" } }, ctx);
    const result = sender.send(
      request,
      { execute: async () => ({ status: 200, headers: {}, body }) },
      ctx,
    );
    if (fail) await expect(result).rejects.toThrow("read failed");
    else await expect(result).resolves.toMatchObject({ body: new Uint8Array([1]) });
    expect(body.locked).toBe(false);
  });

  it.each(["end", "cancel", "error", "abort"])(
    "keeps streaming abort binding until %s",
    async (ending) => {
      const sender = new RestSender();
      const ctx = makeCtx();
      const external = new AbortController();
      const remove = vi.spyOn(external.signal, "removeEventListener");
      let source!: ReadableStreamDefaultController;
      const cancel = vi.fn();
      const body = new ReadableStream({
        start(controller) {
          source = controller;
        },
        cancel(reason) {
          cancel(reason);
        },
      });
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
        { execute: async () => ({ status: 200, headers: {}, body }) },
        ctx,
      );
      expect(remove).not.toHaveBeenCalled();
      const reader = (raw.body as ReadableStream).getReader();
      if (ending === "end") {
        source.close();
        await expect(reader.read()).resolves.toMatchObject({ done: true });
      } else if (ending === "cancel") {
        await reader.cancel("stop");
        expect(cancel).toHaveBeenCalledWith("stop");
      } else {
        const failure = new Error("stream stopped");
        if (ending === "abort") external.abort(failure);
        else source.error(failure);
        await expect(reader.read()).rejects.toBe(failure);
      }
      await vi.waitFor(() => expect(body.locked).toBe(false));
      expect(remove).toHaveBeenCalledWith("abort", expect.any(Function));
      remove.mockRestore();
    },
  );

  it.each([0, 1, 32, 1024])("preserves %i chunks through a signal-bound stream", async (count) => {
    const sender = new RestSender();
    const ctx = makeCtx();
    const external = new AbortController();
    const remove = vi.spyOn(external.signal, "removeEventListener");
    let next = 0;
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        await Promise.resolve();
        if (next === count) controller.close();
        else controller.enqueue(new Uint8Array([next++]));
      },
    });
    const prepared = sender.prepare(
      {
        protocol: "rest",
        input: { method: "GET", url: "/", stream: true, signal: external.signal },
      },
      ctx,
    );
    const raw = await sender.send(
      prepared,
      { execute: async () => ({ status: 200, headers: {}, body }) },
      ctx,
    );
    const reader = (raw.body as ReadableStream<Uint8Array>).getReader();
    try {
      for (let i = 0; i < count; i++) {
        await expect(reader.read()).resolves.toEqual({ done: false, value: new Uint8Array([i]) });
      }
      await expect(reader.read()).resolves.toMatchObject({ done: true });
      expect(body.locked).toBe(false);
      expect(remove).toHaveBeenCalledExactlyOnceWith("abort", expect.any(Function));
    } finally {
      reader.releaseLock();
      remove.mockRestore();
    }
  });

  it("bounds signal-bound prefetch while the consumer is idle", async () => {
    const sender = new RestSender();
    const ctx = makeCtx();
    const external = new AbortController();
    let produced = 0;
    const cancel = vi.fn();
    const body = new ReadableStream({
      pull(controller) {
        controller.enqueue(produced++);
      },
      cancel(reason) {
        cancel(reason);
      },
    });
    const prepared = sender.prepare(
      {
        protocol: "rest",
        input: { method: "GET", url: "/", stream: true, signal: external.signal },
      },
      ctx,
    );
    const raw = await sender.send(
      prepared,
      { execute: async () => ({ status: 200, headers: {}, body }) },
      ctx,
    );
    const reader = (raw.body as ReadableStream<number>).getReader();
    try {
      // One chunk in the wrapper and one in the source; no idle read-ahead beyond that.
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(produced).toBe(2);
      await expect(reader.read()).resolves.toEqual({ done: false, value: 0 });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(produced).toBe(3);
      await reader.cancel("stop");
      expect(cancel).toHaveBeenCalledExactlyOnceWith("stop");
      expect(body.locked).toBe(false);
    } finally {
      reader.releaseLock();
    }
  });

  it.each(["abort", "cancel"])("cleans a pending stream read on %s", async (ending) => {
    const sender = new RestSender();
    const ctx = makeCtx();
    const external = new AbortController();
    const remove = vi.spyOn(external.signal, "removeEventListener");
    const cancel = vi.fn();
    const pull = vi.fn();
    const body = new ReadableStream(
      {
        pull,
        cancel(reason) {
          cancel(reason);
        },
      },
      { highWaterMark: 0 },
    );
    const prepared = sender.prepare(
      {
        protocol: "rest",
        input: { method: "GET", url: "/", stream: true, signal: external.signal },
      },
      ctx,
    );
    const raw = await sender.send(
      prepared,
      { execute: async () => ({ status: 200, headers: {}, body }) },
      ctx,
    );
    const reader = (raw.body as ReadableStream).getReader();
    try {
      const pending = reader.read();
      await vi.waitFor(() => expect(pull).toHaveBeenCalledTimes(1));
      if (ending === "abort") {
        const reason = new Error("aborted pending read");
        const rejected = expect(pending).rejects.toBe(reason);
        external.abort(reason);
        await rejected;
        expect(cancel).toHaveBeenCalledExactlyOnceWith(reason);
      } else {
        await reader.cancel("stop");
        await expect(pending).resolves.toMatchObject({ done: true });
        expect(cancel).toHaveBeenCalledExactlyOnceWith("stop");
      }
      await vi.waitFor(() => expect(body.locked).toBe(false));
      expect(pull).toHaveBeenCalledTimes(1);
      expect(remove).toHaveBeenCalledExactlyOnceWith("abort", expect.any(Function));
    } finally {
      reader.releaseLock();
      remove.mockRestore();
    }
  });

  it("releases a signal-bound reader even when source cancellation rejects", async () => {
    const sender = new RestSender();
    const ctx = makeCtx();
    const external = new AbortController();
    const remove = vi.spyOn(external.signal, "removeEventListener");
    const failure = new Error("cancel failed");
    const body = new ReadableStream({
      cancel() {
        return Promise.reject(failure);
      },
    });
    const prepared = sender.prepare(
      {
        protocol: "rest",
        input: { method: "GET", url: "/", stream: true, signal: external.signal },
      },
      ctx,
    );
    const raw = await sender.send(
      prepared,
      { execute: async () => ({ status: 200, headers: {}, body }) },
      ctx,
    );
    const reader = (raw.body as ReadableStream).getReader();
    try {
      await expect(reader.cancel("stop")).rejects.toBe(failure);
      expect(body.locked).toBe(false);
      expect(remove).toHaveBeenCalledExactlyOnceWith("abort", expect.any(Function));
    } finally {
      reader.releaseLock();
      remove.mockRestore();
    }
  });

  it("keeps a streaming timeout active after response headers", async () => {
    vi.useFakeTimers();
    try {
      const sender = new RestSender();
      const ctx = makeCtx();
      const cancel = vi.fn();
      const body = new ReadableStream({ cancel });
      const prepared = sender.prepare(
        {
          protocol: "rest",
          input: {
            method: "GET",
            url: "/slow",
            stream: true,
            timeout: 20,
          },
        },
        ctx,
      );
      const raw = await sender.send(
        prepared,
        { execute: async () => ({ status: 200, headers: {}, body }) },
        ctx,
      );
      const reader = (raw.body as ReadableStream).getReader();
      const read = expect(reader.read()).rejects.toThrow();
      await vi.advanceTimersByTimeAsync(20);
      await read;
      expect(prepared.signal?.aborted).toBe(true);
      expect(cancel).toHaveBeenCalled();
      expect(body.locked).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("preserves binary incoming bodies and prototype-like query keys", () => {
    const receiver = new RestReceiver();
    const bytes = new Uint8Array([0, 255, 128]);
    const input = receiver.receive(
      {
        protocol: "rest",
        method: "POST",
        url: "/?__proto__=a&__proto__=b&constructor=c&toString=d",
        headers: {
          "content-type": "application/octet-stream",
        },
        body: bytes,
      },
      {} as never,
    );
    expect(input.body).toBe(bytes);
    expect(Object.getPrototypeOf(input.query)).toBeNull();
    expect(input.query).toEqual({ ["__proto__"]: ["a", "b"], constructor: "c", toString: "d" });
    expect(input.query["__proto__"]).toEqual(["a", "b"]);
    expect(
      receiver.receive({ protocol: "rest", method: "GET", url: "/", headers: {} }, {} as never)
        .query,
    ).toEqual({});
  });

  it("passes web streams and async iterables through receiver responses", () => {
    const receiver = new RestReceiver();
    const stream = new ReadableStream();
    const iterable = (async function* () {
      yield "hello";
    })();
    for (const body of [stream, iterable]) {
      expect(receiver.respond({ body }, {} as never).body).toBe(body);
    }
  });
});

describe("RestSender.prepare", () => {
  it("builds a transport request from a RestInput descriptor", () => {
    const sender = new RestSender();
    const prepared = sender.prepare(
      { protocol: "rest", input: { method: "GET", url: "/users" } },
      makeCtx(),
    );

    expect(prepared.method).toBe("GET");
    expect(prepared.url).toBe("/users");
    expect(prepared.headers).toBeDefined();
    expect(prepared.protocol).toBe("rest");
  });

  it("appends query parameters", () => {
    const sender = new RestSender();
    const prepared = sender.prepare(
      {
        protocol: "rest",
        input: { method: "GET", url: "/users", query: { page: 1, tags: ["a", "b"] } },
      },
      makeCtx(),
    );

    expect(prepared.url).toBe("/users?page=1&tags=a&tags=b");
  });

  it("serializes plain-object bodies to a JSON buffer and sets content-type", () => {
    const sender = new RestSender();
    const prepared = sender.prepare(
      { protocol: "rest", input: { method: "POST", url: "/post", body: { ok: true } } },
      makeCtx(),
    );

    expect(prepared.method).toBe("POST");
    expect(new Uint8Array(prepared.body as Uint8Array)).toEqual(
      new TextEncoder().encode('{"ok":true}'),
    );
    expect(prepared.headers?.["content-type"]).toBe("application/json; charset=utf-8");
  });

  it("propagates the abort signal through", () => {
    const sender = new RestSender();
    const controller = new AbortController();
    const prepared = sender.prepare(
      {
        protocol: "rest",
        input: { method: "GET", url: "/users" },
        signal: controller.signal,
      },
      makeCtx(),
    );

    expect(prepared.signal).toBe(controller.signal);
    expect(prepared.signal?.aborted).toBe(false);

    controller.abort();
    expect(prepared.signal?.aborted).toBe(true);
  });

  it("wraps the signal with a timeout and aborts when it expires", async () => {
    const sender = new RestSender();
    const prepared = sender.prepare(
      { protocol: "rest", input: { method: "GET", url: "/slow", timeout: 5 } },
      makeCtx(),
    );

    expect(prepared.signal).toBeDefined();
    expect(prepared.signal?.aborted).toBe(false);

    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(prepared.signal?.aborted).toBe(true);
  });
});

describe("RestSender.send / parse", () => {
  const mockTransport = {
    async execute(req: unknown) {
      return {
        status: 200,
        headers: { "content-type": "application/json" },
        trailers: { "grpc-status": "0" },
        url: (req as { url: string }).url,
        body: new TextEncoder().encode('{"ok":true}'),
      };
    },
  };

  it("executes a full three-phase cycle", async () => {
    const sender = new RestSender();
    const ctx = makeCtx();

    const prepared = sender.prepare(
      { protocol: "rest", input: { method: "GET", url: "/users" } },
      ctx,
    );
    const raw = await sender.send(prepared, mockTransport as never, ctx);
    const universal = sender.parse(raw, ctx);

    expect(universal.protocol).toBe("rest");
    expect(universal.status).toBe(200);
    expect(universal.trailers).toEqual({ "grpc-status": "0" });
    expect(universal.url).toBe("/users");
    expect(universal.data).toEqual({ ok: true });
    expect(universal.raw).toBe(raw);
  });

  it("carries statusText from the raw transport response", async () => {
    const sender = new RestSender();
    const raw = {
      status: 200,
      statusText: "OK",
      headers: {},
      url: "/users",
      body: new TextEncoder().encode('{"ok":true}'),
    };

    const universal = await sender.parse(raw, makeCtx());
    expect(universal.statusText).toBe("OK");
  });
});

describe("RestSender.methods", () => {
  it("dispatches through the core for core-first method calls", async () => {
    const sender = new RestSender();
    const send = vi.fn(async () => ({ ok: true, status: 200 }));
    const fakeCore = { send };

    await sender.methods.get!(fakeCore as never, "/users", { query: { page: 1 } });
    expect(send).toHaveBeenCalledWith({
      protocol: "rest",
      input: { method: "GET", url: "/users", query: { page: 1 } },
    });

    await sender.methods.post!(fakeCore as never, "/users", { ok: true });
    expect(send).toHaveBeenLastCalledWith({
      protocol: "rest",
      input: { method: "POST", url: "/users", body: { ok: true } },
    });
  });

  it("exposes head and options methods", async () => {
    const sender = new RestSender();
    const send = vi.fn(async () => ({ ok: true, status: 200 }));
    const fakeCore = { send };

    await sender.methods.head!(fakeCore as never, "/h");
    expect(send).toHaveBeenLastCalledWith({
      protocol: "rest",
      input: { method: "HEAD", url: "/h" },
    });

    await sender.methods.options!(fakeCore as never, "/o");
    expect(send).toHaveBeenLastCalledWith({
      protocol: "rest",
      input: { method: "OPTIONS", url: "/o" },
    });
  });

  it("exposes a generic request method with an arbitrary HTTP method", async () => {
    const sender = new RestSender();
    const send = vi.fn(async () => ({ ok: true, status: 200 }));
    const fakeCore = { send };

    await sender.methods.request!(fakeCore as never, "PATCH", "/r", { query: { page: 2 } });
    expect(send).toHaveBeenLastCalledWith({
      protocol: "rest",
      input: { method: "PATCH", url: "/r", query: { page: 2 } },
    });
  });

  it("preserves options.signal when no positional signal is supplied", async () => {
    const sender = new RestSender();
    const controller = new AbortController();
    const send = vi.fn(async () => ({ ok: true, status: 200 }));
    const fakeCore = { send };

    await sender.methods.get!(fakeCore as never, "/users", { signal: controller.signal });

    expect(send).toHaveBeenCalledWith({
      protocol: "rest",
      input: {
        method: "GET",
        url: "/users",
        signal: controller.signal,
      },
      signal: controller.signal,
    });
  });

  it("exposes a stream method that requests a raw (undecoded) body", async () => {
    const sender = new RestSender();
    const send = vi.fn(async () => ({ ok: true, status: 200 }));
    const fakeCore = { send };

    await sender.methods.stream!(fakeCore as never, "/s");
    expect(send).toHaveBeenLastCalledWith({
      protocol: "rest",
      input: { method: "GET", url: "/s", stream: true },
    });
  });
});

describe("RestSender stream mode", () => {
  it("keeps the body raw when stream is requested", async () => {
    const sender = new RestSender();
    const ctx = makeCtx();
    const body = new TextEncoder().encode('{"ok":true}');
    const transport = {
      execute: async () => ({
        status: 200,
        headers: { "content-type": "application/json" },
        url: "/s",
        body,
      }),
    };
    const prepared = sender.prepare(
      {
        protocol: "rest",
        input: { method: "GET", url: "/s", stream: true },
      },
      ctx,
    );

    const raw = await sender.send(prepared, transport, ctx);
    const universal = sender.parse(raw, ctx);

    expect(universal.data).toBe(body);
    expect(universal.data).toBeInstanceOf(Uint8Array);
  });

  it("decodes the body when stream is not requested", async () => {
    const sender = new RestSender();
    const ctx = makeCtx();
    const raw = {
      status: 200,
      headers: { "content-type": "application/json" },
      url: "/s",
      body: new TextEncoder().encode('{"ok":true}'),
    };
    const universal = sender.parse(raw, ctx);

    expect(universal.data).toEqual({ ok: true });
  });

  it("collects and decodes a stream-like body when stream is not requested", async () => {
    const sender = new RestSender();
    const ctx = makeCtx();

    const bytes = new TextEncoder().encode('{"ok":true}');

    const streamBody = {
      arrayBuffer: () => Promise.resolve(bytes.buffer),
    };

    const transport = {
      execute: async () => ({
        status: 200,
        headers: {
          "content-type": "application/json",
        },
        url: "/s",
        body: streamBody,
      }),
    };

    const prepared = sender.prepare(
      {
        protocol: "rest",
        input: {
          method: "GET",
          url: "/s",
        },
      },
      ctx,
    );

    const raw = await sender.send(prepared, transport, ctx);
    const universal = sender.parse(raw, ctx);

    expect(raw.body).toBeInstanceOf(Uint8Array);
    expect(universal.data).toEqual({ ok: true });
  });

  it("collects a binary stream-like body into bytes via send()", async () => {
    const sender = new RestSender();
    const ctx = makeCtx();

    const bytes = new TextEncoder().encode("raw-bytes");

    const streamBody = {
      arrayBuffer: () => Promise.resolve(bytes.buffer),
    };

    const transport = {
      execute: async () => ({
        status: 200,
        headers: {
          "content-type": "application/octet-stream",
        },
        url: "/s",
        body: streamBody,
      }),
    };

    const prepared = sender.prepare(
      {
        protocol: "rest",
        input: {
          method: "GET",
          url: "/s",
        },
      },
      ctx,
    );

    const raw = await sender.send(prepared, transport, ctx);

    expect(raw.body).toBeInstanceOf(Uint8Array);

    const universal = sender.parse(raw, ctx);

    expect(universal.data).toBeInstanceOf(Uint8Array);
    expect(universal.data).toBe(raw.body);

    expect(new TextDecoder().decode(universal.data as Uint8Array)).toBe("raw-bytes");
  });

  it("passes through Web streams without lifecycle binding when no signal exists", async () => {
    const sender = new RestSender();
    const ctx = makeCtx();

    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("hello"));
        controller.close();
      },
    });

    const transport = {
      execute: async () => ({
        status: 200,
        headers: {},
        url: "/s",
        body,
      }),
    };

    const prepared = sender.prepare(
      {
        protocol: "rest",
        input: { method: "GET", url: "/s", stream: true },
      },
      ctx,
    );

    const raw = await sender.send(prepared, transport, ctx);

    expect(raw.body).toBe(body);
  });

  it.each(["text", "", undefined, null, false, 42])(
    "preserves the response for a primitive body: %s",
    async (body) => {
      const sender = new RestSender();
      const ctx = makeCtx();
      const response = { status: 200, headers: {}, url: "/body", body };
      const prepared = sender.prepare(
        { protocol: "rest", input: { method: "GET", url: "/body" } },
        ctx,
      );

      expect(await sender.send(prepared, { execute: async () => response }, ctx)).toBe(response);
    },
  );

  it("wraps ArrayBuffer bodies without copying their bytes", async () => {
    const sender = new RestSender();
    const ctx = makeCtx();
    const body = new Uint8Array([1, 2, 3]).buffer;
    const response = { status: 200, headers: {}, url: "/binary", body };
    const prepared = sender.prepare(
      { protocol: "rest", input: { method: "GET", url: "/binary" } },
      ctx,
    );

    const raw = await sender.send(prepared, { execute: async () => response }, ctx);

    expect(raw).not.toBe(response);
    expect(raw.body).toEqual(new Uint8Array([1, 2, 3]));
    expect((raw.body as Uint8Array).buffer).toBe(body);
  });

  it.each([
    new DataView(new Uint8Array([0, 1, 2, 3]).buffer, 1, 2),
    new Uint16Array(new Uint8Array([0, 0, 1, 2, 0, 0]).buffer, 2, 1),
  ])("copies only the bytes within a non-Uint8Array view", async (body) => {
    const sender = new RestSender();
    const ctx = makeCtx();
    const response = { status: 200, headers: {}, url: "/binary", body };
    const prepared = sender.prepare(
      { protocol: "rest", input: { method: "GET", url: "/binary" } },
      ctx,
    );

    const raw = await sender.send(prepared, { execute: async () => response }, ctx);

    expect(raw.body).toEqual(new Uint8Array([1, 2]));
    expect((raw.body as Uint8Array).buffer).not.toBe(body.buffer);
    new Uint8Array(body.buffer).fill(0);
    expect(raw.body).toEqual(new Uint8Array([1, 2]));
  });

  it("returns an existing Uint8Array response without replacing it", async () => {
    const sender = new RestSender();
    const ctx = makeCtx();
    const bytes = new Uint8Array([1, 2, 3]);

    const response = {
      status: 200,
      headers: {},
      url: "/binary",
      body: bytes,
    };

    const prepared = sender.prepare(
      { protocol: "rest", input: { method: "GET", url: "/binary" } },
      ctx,
    );

    const raw = await sender.send(prepared, { execute: async () => response }, ctx);

    expect(raw).toBe(response);
    expect(raw.body).toBe(bytes);
  });
});
