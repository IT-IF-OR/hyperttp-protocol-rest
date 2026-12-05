import type {
  HyperSender,
  HyperTransport,
  IHyperCore,
  RequestContext,
  SendRequest,
  TransportRequest,
  TransportResponse,
  UniversalResponse,
} from "@hyperttp/types";
import type { RestInput, RestRequestOptions, HttpMethod } from "./type.js";
import { TimeoutError } from "./errors.js";
import { applyTimeout } from "./abort.js";
import { DEFAULT_STATUS_TEXTS, getHeaderValue } from "./utils.js";

const STREAM_HINT = "rest:stream";
const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder();
const REQUEST_CLEANUPS = new WeakMap<TransportRequest, () => void>();

type RestTransportResponse = TransportResponse & {
  [STREAM_HINT]?: boolean;
};

/**
 * @ru Однократно освобождает таймер и привязку внешнего сигнала подготовленного запроса.
 * @en Releases a prepared request's timer and external signal binding at most once.
 * @param prepared - The request owning the cleanup callback.
 */
function cleanupRequest(prepared: TransportRequest): void {
  const release = REQUEST_CLEANUPS.get(prepared);
  if (!release) return;

  REQUEST_CLEANUPS.delete(prepared);
  release();
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object") {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === null || proto === Object.prototype;
}

/**
 * @ru Буферизует ReadableStream или объект с arrayBuffer(); остальные тела возвращает без изменений.
 * @en Buffers a ReadableStream or an object exposing arrayBuffer(); returns other bodies unchanged.
 * @param body - The transport response body.
 * @returns Collected bytes or the original unsupported body.
 * @throws Propagates collection errors; a stream reader is released even on failure.
 */
async function collectBody(body: unknown): Promise<unknown> {
  if (body && typeof body === "object" && "arrayBuffer" in body) {
    const arrayBuffer = (body as { arrayBuffer?: unknown }).arrayBuffer;
    if (typeof arrayBuffer === "function") {
      return new Uint8Array(await arrayBuffer.call(body));
    }
  }

  if (typeof ReadableStream !== "undefined" && body instanceof ReadableStream) {
    const reader = body.getReader();
    const chunks: Uint8Array[] = [];
    let totalLength = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = value instanceof Uint8Array ? value : new Uint8Array(value);
        chunks.push(chunk);
        totalLength += chunk.byteLength;
      }
    } finally {
      reader.releaseLock();
    }

    const collected = new Uint8Array(totalLength);
    let offset = 0;
    for (const chunk of chunks) {
      collected.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return collected;
  }

  return body;
}

/**
 * @ru Привязывает поток к отмене и очистке запроса; чтение управляется pull() обёртки.
 * Освобождает reader при завершении, ошибке или отмене; повторно использует callbacks чтения.
 * @en Binds a stream to request cancellation and cleanup; the wrapper's pull() drives reads.
 * Releases the reader on completion, error, or cancellation and reuses read callbacks.
 */
class StreamBinding implements UnderlyingSource {
  private readonly reader: ReadableStreamDefaultReader;
  private finished = false;
  private controller!: ReadableStreamDefaultController;

  constructor(
    body: ReadableStream,
    private readonly signal: AbortSignal | undefined,
    private readonly prepared: TransportRequest,
  ) {
    this.reader = body.getReader();
  }

  private finish(): void {
    if (this.finished) return;

    this.finished = true;
    this.signal?.removeEventListener("abort", this.onAbort);
    this.reader.releaseLock();
    cleanupRequest(this.prepared);
  }

  private readonly onAbort = (): void => {
    this.controller.error(this.signal?.reason);
    void this.cancel(this.signal?.reason).catch(() => {});
  };

  start(controller: ReadableStreamDefaultController): void {
    this.controller = controller;
    this.signal?.addEventListener("abort", this.onAbort, { once: true });

    if (this.signal?.aborted) this.onAbort();
  }

  private readonly onRead = (result: ReadableStreamReadResult<unknown>): void => {
    if (this.finished) return;

    try {
      if (result.done) {
        this.controller.close();
        this.finish();
      } else {
        this.controller.enqueue(result.value);
      }
    } catch (error) {
      this.onReadError(error);
    }
  };

  private readonly onReadError = (error: unknown): void => {
    if (!this.finished) {
      this.controller.error(error);
      this.finish();
    }
  };

  pull(): Promise<void> {
    return this.reader.read().then(this.onRead, this.onReadError);
  }

  async cancel(reason: unknown): Promise<void> {
    try {
      await this.reader.cancel(reason);
    } finally {
      this.finish();
    }
  }
}

/**
 * @ru Оборачивает поток, сохраняя таймаут и отмену активными до завершения чтения.
 * @en Wraps a stream, keeping timeout and cancellation active until reading finishes.
 * @param body - The source stream, whose reader is acquired by the binding.
 * @param signal - Optional signal that errors the wrapper and cancels the source.
 * @param prepared - The request whose resources are released when the binding finishes.
 * @returns A stream forwarding source chunks without copying their contents.
 */
function bindStream(
  body: ReadableStream,
  signal: AbortSignal | undefined,
  prepared: TransportRequest,
): ReadableStream {
  return new ReadableStream(new StreamBinding(body, signal, prepared));
}

/**
 * @ru Привязывает async iterable к отмене и очистке запроса; отмена прерывает ожидающий next().
 * @en Binds an async iterable to request cancellation and cleanup; abort interrupts a pending next().
 * @param body - The source iterable, optionally exposing destroy() for abort cleanup.
 * @param signal - Optional external or timeout signal.
 * @param prepared - The request whose resources are released on completion, error, or cancellation.
 * @returns An iterator forwarding values and source return()/throw() operations.
 */
function bindIterable(
  body: AsyncIterable<unknown> & { destroy?: () => void },
  signal: AbortSignal | undefined,
  prepared: TransportRequest,
): AsyncIterableIterator<unknown> {
  const iterator = body[Symbol.asyncIterator]();
  let finished = false;
  let aborted = false;

  const finish = () => {
    if (finished) return;

    finished = true;
    signal?.removeEventListener("abort", onAbort);
    cleanupRequest(prepared);
  };

  const onAbort = () => {
    aborted = true;
    finish();

    void (async () => {
      try {
        body.destroy?.();
      } finally {
        await iterator.return?.();
      }
    })().catch(() => {});
  };

  signal?.addEventListener("abort", onAbort, { once: true });

  if (signal?.aborted) onAbort();

  return {
    [Symbol.asyncIterator]() {
      return this;
    },

    async next() {
      if (aborted) throw signal?.reason;
      if (finished) return { done: true, value: undefined };

      let rejectRead!: () => void;

      const abort = new Promise<never>((_resolve, reject) => {
        rejectRead = () => reject(signal?.reason);
        signal?.addEventListener("abort", rejectRead, { once: true });
      });

      try {
        const result = await Promise.race([iterator.next(), abort]);

        if (aborted) throw signal?.reason;
        if (result.done) finish();

        return result;
      } catch (error) {
        finish();
        throw error;
      } finally {
        signal?.removeEventListener("abort", rejectRead);
      }
    },

    async return(value?: unknown) {
      try {
        return (await iterator.return?.(value)) ?? { done: true, value };
      } finally {
        finish();
      }
    },

    async throw(error?: unknown) {
      try {
        if (iterator.throw) return await iterator.throw(error);

        await iterator.return?.();
        throw error;
      } finally {
        finish();
      }
    },
  };
}

/**
 * @ru Клиентский REST-адаптер: подготовка запроса, отправка транспортом и разбор ответа.
 * @en Client REST adapter for request preparation, transport execution, and response parsing.
 */
export class RestSender implements HyperSender<
  RestInput,
  unknown,
  TransportRequest,
  TransportResponse
> {
  readonly protocol = "rest";

  readonly methods: Readonly<Record<string, (...args: any[]) => any>> = {
    get: (core: IHyperCore, url: string, options?: RestRequestOptions, signal?: AbortSignal) =>
      this.dispatch(core, { method: "GET", url, ...options, signal: signal ?? options?.signal }),

    post: (
      core: IHyperCore,
      url: string,
      body?: unknown,
      options?: Omit<RestRequestOptions, "body">,
      signal?: AbortSignal,
    ) =>
      this.dispatch(core, {
        method: "POST",
        url,
        ...options,
        body,
        signal: signal ?? options?.signal,
      }),

    put: (
      core: IHyperCore,
      url: string,
      body?: unknown,
      options?: Omit<RestRequestOptions, "body">,
      signal?: AbortSignal,
    ) =>
      this.dispatch(core, {
        method: "PUT",
        url,
        ...options,
        body,
        signal: signal ?? options?.signal,
      }),

    patch: (
      core: IHyperCore,
      url: string,
      body?: unknown,
      options?: Omit<RestRequestOptions, "body">,
      signal?: AbortSignal,
    ) =>
      this.dispatch(core, {
        method: "PATCH",
        url,
        ...options,
        body,
        signal: signal ?? options?.signal,
      }),

    delete: (core: IHyperCore, url: string, options?: RestRequestOptions, signal?: AbortSignal) =>
      this.dispatch(core, { method: "DELETE", url, ...options, signal: signal ?? options?.signal }),

    head: (core: IHyperCore, url: string, options?: RestRequestOptions, signal?: AbortSignal) =>
      this.dispatch(core, { method: "HEAD", url, ...options, signal: signal ?? options?.signal }),

    options: (core: IHyperCore, url: string, options?: RestRequestOptions, signal?: AbortSignal) =>
      this.dispatch(core, {
        method: "OPTIONS",
        url,
        ...options,
        signal: signal ?? options?.signal,
      }),

    query: (
      core: IHyperCore,
      url: string,
      body?: unknown,
      options?: Omit<RestRequestOptions, "body">,
      signal?: AbortSignal,
    ) =>
      this.dispatch(core, {
        method: "QUERY",
        url,
        ...options,
        body,
        signal: signal ?? options?.signal,
      }),

    request: (
      core: IHyperCore,
      method: HttpMethod | (string & {}),
      url: string,
      options?: RestRequestOptions,
      signal?: AbortSignal,
    ) =>
      this.dispatch(core, {
        method: method as HttpMethod,
        url,
        ...options,
        signal: signal ?? options?.signal,
      }),

    stream: (
      core: IHyperCore,
      url: string,
      options?: Omit<RestRequestOptions, "stream">,
      signal?: AbortSignal,
    ) =>
      this.dispatch(core, {
        method: "GET",
        url,
        ...options,
        stream: true,
        signal: signal ?? options?.signal,
      }),
  };

  /**
   * @ru Нормализует заголовки, кодирует тело и query-параметры, настраивает сигнал и таймаут.
   * @en Normalizes headers, encodes the body and query parameters, and configures signal and timeout.
   * @param request - REST input; request.signal takes precedence over input.signal and ctx.signal.
   * @param ctx - Request context supplying the fallback cancellation signal.
   * @returns A transport request with lowercase header names and an uppercase method.
   * @throws Propagates serialization and URL-encoding errors after releasing timeout resources.
   */
  prepare(request: SendRequest<RestInput, string>, ctx: RequestContext): TransportRequest {
    const { input } = request;
    const inputSignal = request.signal ?? input.signal ?? ctx.signal;
    const timeout = input.timeout;
    let cleanupSignal: (() => void) | undefined;
    let signal = inputSignal;

    if (timeout != null && timeout > 0) {
      const timeoutMeta: { cleanupSignal?: () => void } = {};
      signal = applyTimeout(
        inputSignal,
        timeout,
        timeoutMeta,
        () => new TimeoutError(input.url, timeout),
      );
      cleanupSignal = timeoutMeta.cleanupSignal;
    }

    try {
      const headers: Record<string, string> = {};

      if (input.headers) {
        if (input.headers instanceof Headers) {
          input.headers.forEach((value, key) => {
            headers[key.toLowerCase()] = value;
          });
        } else if (Array.isArray(input.headers)) {
          for (const [key, value] of input.headers) {
            headers[key.toLowerCase()] = value;
          }
        } else {
          const record = input.headers as Record<string, string | number | boolean>;
          for (const key in record) {
            if (!Object.prototype.hasOwnProperty.call(record, key)) continue;
            const value = record[key];
            if (value != null) {
              headers[key.toLowerCase()] = String(value);
            }
          }
        }
      }

      let body = input.body;

      if (body !== undefined && body !== null && (isPlainObject(body) || Array.isArray(body))) {
        body = TEXT_ENCODER.encode(JSON.stringify(body));
        if (!headers["content-type"]) {
          headers["content-type"] = "application/json; charset=utf-8";
        }
      } else if (typeof body === "string") {
        body = TEXT_ENCODER.encode(body);
      }

      const prepared = {
        method: input.method.toUpperCase(),
        url: this.buildUrl(input.url, input.query),
        headers,
        body,
        signal,
        protocol: this.protocol,
        stream: input.stream,
        followRedirects: input.followRedirects,
        maxRedirects: input.maxRedirects,
      } as TransportRequest;

      if (cleanupSignal) REQUEST_CLEANUPS.set(prepared, cleanupSignal);
      return prepared;
    } catch (error) {
      cleanupSignal?.();
      throw error;
    }
  }

  /**
   * @ru Выполняет запрос и при необходимости собирает тело ответа в байты.
   * В stream-режиме привязка отмены и таймаута живёт до завершения или отмены потока.
   * Повторная обёртка не создаётся при совпадающем bodySignal, если REST не владеет очисткой.
   * @en Executes a request and collects response bytes when needed.
   * In streaming mode, cancellation and timeout bindings live until the stream ends or is cancelled.
   * A matching bodySignal avoids redundant wrapping only when REST owns no cleanup callbacks.
   * @param prepared - The transport request returned by prepare().
   * @param transport - The transport executing the request.
   * @param _ctx - Request context required by the sender contract.
   * @returns The transport response. Uint8Array and primitive bodies pass through unchanged;
   * ArrayBuffer is viewed without copying, while other typed views copy their visible byte range.
   * Streams without REST-owned lifecycle bindings retain their original body identity.
   * @throws Propagates transport and body collection errors.
   */
  async send(
    prepared: TransportRequest,
    transport: HyperTransport,
    _ctx: RequestContext,
  ): Promise<TransportResponse> {
    let streaming = false;

    try {
      const response = await transport.execute(prepared);

      if (prepared.stream) {
        const needsLifecycleBinding =
          REQUEST_CLEANUPS.has(prepared) ||
          (prepared.signal !== undefined && response.bodySignal !== prepared.signal);

        if (!needsLifecycleBinding) {
          streaming = true;
          return { ...response, [STREAM_HINT]: true } as RestTransportResponse;
        }

        if (typeof ReadableStream !== "undefined" && response.body instanceof ReadableStream) {
          const body = bindStream(response.body, prepared.signal, prepared);
          streaming = true;

          return {
            ...response,
            body,
            [STREAM_HINT]: true,
          } as RestTransportResponse;
        }

        if (
          response.body != null &&
          typeof response.body === "object" &&
          typeof (response.body as AsyncIterable<unknown>)[Symbol.asyncIterator] === "function"
        ) {
          const body = bindIterable(
            response.body as AsyncIterable<unknown> & { destroy?: () => void },
            prepared.signal,
            prepared,
          );

          streaming = true;

          return {
            ...response,
            body,
            [STREAM_HINT]: true,
          } as RestTransportResponse;
        }

        return {
          ...response,
          [STREAM_HINT]: true,
        } as RestTransportResponse;
      }

      if (response.body instanceof Uint8Array) {
        return response;
      }
      if (response.body instanceof ArrayBuffer) {
        return { ...response, body: new Uint8Array(response.body) };
      }
      if (ArrayBuffer.isView(response.body)) {
        const view = response.body;
        return {
          ...response,
          body: new Uint8Array(view.buffer, view.byteOffset, view.byteLength).slice(),
        };
      }
      if (
        response.body === null ||
        (typeof response.body !== "object" && typeof response.body !== "function")
      ) {
        return response;
      }

      const body = await collectBody(response.body);
      return body === response.body ? response : { ...response, body };
    } finally {
      if (!streaming) cleanupRequest(prepared);
    }
  }

  /**
   * @ru Разбирает текстовые и JSON-байты; потоковые и прочие тела оставляет без изменений.
   * Некорректный JSON возвращается как текст; HTTP-ошибка отражается в ok, а не исключением.
   * @en Parses text and JSON bytes, leaving streaming and other bodies unchanged.
   * Invalid JSON falls back to text; HTTP failure is represented by ok rather than an exception.
   * @param raw - The transport response returned by send().
   * @param _ctx - Request context required by the sender contract.
   * @returns A universal response retaining the raw response, headers, trailers, and URL.
   */
  parse(raw: TransportResponse, _ctx: RequestContext): UniversalResponse<unknown> {
    const ok = raw.status >= 200 && raw.status < 300;
    let parsedData: unknown = raw.body;

    if (!(raw as RestTransportResponse)[STREAM_HINT] && raw.body instanceof Uint8Array) {
      const contentType = getHeaderValue(raw.headers, "content-type") ?? "";
      const isJson = contentType.includes("application/json");
      const isText = contentType.includes("text/") || contentType.includes("application/xml");

      if (isJson || isText) {
        const text = TEXT_DECODER.decode(raw.body);

        if (isJson) {
          try {
            parsedData = JSON.parse(text);
          } catch {
            parsedData = text;
          }
        } else {
          parsedData = text;
        }
      }
    }

    return {
      protocol: this.protocol,
      ok,
      status: raw.status,
      statusText: raw.statusText || DEFAULT_STATUS_TEXTS[raw.status] || "",
      headers: raw.headers,
      trailers: raw.trailers,
      url: raw.url,
      data: parsedData,
      raw,
    };
  }

  private dispatch(core: IHyperCore, input: RestInput): Promise<UniversalResponse<unknown>> {
    return core.send<RestInput, unknown, "rest">({
      protocol: "rest",
      input,
      signal: input.signal,
    });
  }

  /**
   * @ru Добавляет query перед фрагментом URL; массивы создают повторяющиеся ключи.
   * @en Appends query parameters before the URL fragment; arrays produce repeated keys.
   * @param baseUrl - The URL to preserve, including existing query and fragment.
   * @param query - Own enumerable parameters; nullish values are skipped.
   * @returns The URL with encodeURIComponent-encoded parameters, using %20 for spaces.
   * @throws {URIError} If a key or stringified value contains an unpaired surrogate.
   */
  private buildUrl(baseUrl: string, query?: RestInput["query"]): string {
    if (!query) {
      return baseUrl;
    }

    let queryString = "";

    for (const key in query) {
      if (!Object.prototype.hasOwnProperty.call(query, key)) continue;
      const value = query[key];
      if (value === undefined || value === null) continue;

      const encodedKey = encodeURIComponent(key);
      if (Array.isArray(value)) {
        for (const item of value) {
          if (queryString) queryString += "&";
          queryString += `${encodedKey}=${encodeURIComponent(String(item))}`;
        }
      } else {
        if (queryString) queryString += "&";
        queryString += `${encodedKey}=${encodeURIComponent(String(value))}`;
      }
    }

    if (!queryString) return baseUrl;
    const hashIndex = baseUrl.indexOf("#");

    if (hashIndex !== -1) {
      const urlBeforeHash = baseUrl.slice(0, hashIndex);
      const hashPart = baseUrl.slice(hashIndex);
      const separator = urlBeforeHash.includes("?") ? "&" : "?";

      return `${urlBeforeHash}${separator}${queryString}${hashPart}`;
    }

    const separator = baseUrl.includes("?") ? "&" : "?";

    return `${baseUrl}${separator}${queryString}`;
  }
}
