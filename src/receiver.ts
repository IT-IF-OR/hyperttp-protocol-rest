import { visitForm } from "hformen";
import type {
  HyperReceiver,
  ServerRequestContext,
  TransportRequest,
  TransportResponse,
} from "@hyperttp/types";
import type { RestServerHandler, RestServerInput, RestServerResponse } from "./type.js";
import { HyperClientError } from "./errors.js";
import { DEFAULT_STATUS_TEXTS, getHeaderValue } from "./utils.js";

const JSON_TYPE = "application/json";
const TEXT_DECODER = new TextDecoder();
const TEXT_ENCODER = new TextEncoder();
const HAS_BUFFER = typeof Buffer !== "undefined";
const BODY_DECODER = HAS_BUFFER ? new TextDecoder("utf-8", { ignoreBOM: true }) : TEXT_DECODER;

function decodeUtf8(bytes: Uint8Array): string {
  if (HAS_BUFFER && Buffer.isBuffer(bytes)) {
    return bytes.toString("utf8");
  }
  return BODY_DECODER.decode(bytes);
}

function decodeArrayBuffer(ab: ArrayBuffer): string {
  return BODY_DECODER.decode(ab);
}

function encodeUtf8(str: string): Uint8Array {
  if (HAS_BUFFER) {
    return Buffer.from(str);
  }
  return TEXT_ENCODER.encode(str);
}

/**
 * @ru Символы вне безопасного пути требуют нормализации WHATWG URL-парсером.
 * @en Characters outside a safe path require normalization by the WHATWG URL parser.
 */
const NON_SIMPLE_PATH = /[^A-Za-z0-9_~!$&'()*+,;=:@/-]/;

function isSimplePath(url: string): boolean {
  return url.charCodeAt(0) === 47 && url.charCodeAt(1) !== 47 && !NON_SIMPLE_PATH.test(url);
}

/**
 * @ru Создаёт независимый пустой словарь query без прототипа.
 * @en Creates an independent empty query dictionary with no prototype.
 */
function emptyQuery(): Record<string, string | string[]> {
  return Object.setPrototypeOf({}, null);
}

/**
 * @ru Разбирает form-urlencoded query без промежуточной коллекции; повторные ключи собирает в массивы.
 * @en Parses a form-urlencoded query without an intermediate collection; repeated keys become arrays.
 * @param queryString - Encoded query text without the leading question mark.
 * @returns A null-prototype dictionary with values in encounter order.
 */
function parseQuery(queryString: string): Record<string, string | string[]> {
  if (!queryString) return emptyQuery();
  const out: Record<string, string | string[]> = Object.create(null);

  visitForm(queryString, (key, value) => {
    const existing = out[key];
    if (existing === undefined) {
      out[key] = value;
    } else if (Array.isArray(existing)) {
      existing.push(value);
    } else {
      out[key] = [existing, value];
    }
  });

  return out;
}

/**
 * @ru Разбирает JSON-текст с возвратом исходного текста при ошибке синтаксиса.
 * @en Parses JSON text, falling back to the original text on a syntax error.
 * @param isJson - Whether JSON parsing is requested.
 * @param text - Decoded request text.
 * @returns The parsed JSON value, or the original text.
 */
function parseTextBody(isJson: boolean, text: string): unknown {
  if (isJson) {
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }
  return text;
}

/**
 * @ru Декодирует текстовые тела по content-type, не собирая потоки в память.
 * @en Decodes textual bodies according to content-type without buffering streams.
 * @param raw - Incoming request with headers and a transport-provided body.
 * @returns Decoded text or JSON, a byte view for binary buffers, or the original body.
 */
function decodeBody(raw: TransportRequest): unknown {
  const body = raw.body;
  if (body == null) return undefined;
  const contentType = getHeaderValue(raw.headers, "content-type") ?? "";
  const isJson = contentType.includes(JSON_TYPE);
  const textual =
    isJson ||
    contentType.includes("text/") ||
    contentType.includes("application/xml") ||
    contentType.includes("application/x-www-form-urlencoded");
  if (body instanceof Uint8Array) {
    return textual ? parseTextBody(isJson, decodeUtf8(body)) : body;
  }
  if (body instanceof ArrayBuffer) {
    return textual ? parseTextBody(isJson, decodeArrayBuffer(body)) : new Uint8Array(body);
  }
  if (ArrayBuffer.isView(body)) {
    const bytes = new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
    return textual ? parseTextBody(isJson, decodeUtf8(bytes)) : bytes;
  }
  if (typeof body === "string") return parseTextBody(isJson, body);
  return body;
}

/**
 * @ru REST/HTTP серверный адаптер. Зеркальная к `RestSender` реализация
 * трёхфазного цикла receive → handle → respond.
 * @en REST/HTTP server adapter. Mirror implementation of `RestSender` for the
 * three-phase receive → handle → respond cycle.
 */
export class RestReceiver implements HyperReceiver<
  RestServerInput,
  RestServerResponse,
  TransportRequest,
  TransportResponse
> {
  readonly protocol = "rest";
  protected readonly handler?: RestServerHandler;

  /**
   * @ru Создаёт REST-ресивер с необязательным application handler.
   * @en Creates a REST receiver with an optional application handler.
   * @param options - Настройки ресивера и его обработчик. @en Receiver settings and its handler.
   */
  constructor(options: { handler?: RestServerHandler } = {}) {
    this.handler = options.handler;
  }

  /**
   * @ru Фаза приёма: разбирает сырой запрос транспорта в REST-структуру.
   * @en Receive phase: parses raw transport request into REST input structure.
   * @param raw - Incoming transport request; simple origin paths bypass URL construction.
   * @param _ctx - Server context required by the receiver contract.
   * @returns Parsed path and body, original headers, and an independent null-prototype query record.
   * @throws {TypeError} If a non-simple URL cannot be parsed relative to the internal base URL.
   */
  receive(raw: TransportRequest, _ctx: ServerRequestContext): RestServerInput {
    const simple = isSimplePath(raw.url);
    const url = simple ? undefined : new URL(raw.url, "http://hyperttp.local");

    return {
      method: raw.method,
      path: url ? url.pathname : raw.url,
      headers: raw.headers,
      query: url ? parseQuery(url.search.slice(1)) : emptyQuery(),
      body: decodeBody(raw),
    };
  }

  /**
   * @ru Фаза обработки: вызывает зарегистрированный handler.
   * @en Handle phase: executes the registered application handler.
   * @param request - Parsed REST request.
   * @param ctx - Server context passed to the handler.
   * @returns The handler's synchronous response or promise.
   * @throws {HyperClientError} If no handler is configured.
   * @throws The cancellation reason when already aborted, or an error from the handler.
   */
  handle(
    request: RestServerInput,
    ctx: ServerRequestContext,
  ): RestServerResponse | Promise<RestServerResponse> {
    if (ctx.signal?.aborted) {
      throw ctx.signal.reason ?? new Error("Request aborted");
    }

    if (!this.handler) {
      throw new HyperClientError(
        '[RestReceiver] No application handler registered for protocol "rest".',
      );
    }

    return this.handler(request, ctx);
  }

  /**
   * @ru Фаза ответа: сериализует протокольный ответ в транспортный формат.
   * @en Respond phase: serializes protocol response to raw transport format.
   * @param response - Application response; status defaults to 200.
   * @param _ctx - Server context required by the receiver contract.
   * @returns A response with copied headers. Streams pass through; ArrayBuffer shares its bytes,
   * other typed views are copied, objects become JSON, and scalar bodies become UTF-8 bytes.
   * Adds application/json only when serializing an object without an existing content-type.
   * @throws Propagates JSON serialization and string conversion errors.
   */
  respond(response: RestServerResponse, _ctx: ServerRequestContext): TransportResponse {
    const headers: Record<string, string> = { ...response.headers };
    const status = response.status ?? 200;

    let body: unknown = response.body;
    const streaming =
      body != null &&
      typeof body === "object" &&
      ((typeof ReadableStream !== "undefined" && body instanceof ReadableStream) ||
        Symbol.asyncIterator in body);
    if (streaming) {
      return { status, statusText: DEFAULT_STATUS_TEXTS[status] ?? "", headers, body };
    }
    if (body instanceof ArrayBuffer) {
      body = new Uint8Array(body);
    } else if (ArrayBuffer.isView(body) && !(body instanceof Uint8Array)) {
      body = new Uint8Array(body.buffer, body.byteOffset, body.byteLength).slice();
    } else if (body != null && typeof body === "object" && !(body instanceof Uint8Array)) {
      body = JSON.stringify(body);
      let hasContentType = false;
      for (const key in headers) {
        if (
          Object.prototype.hasOwnProperty.call(headers, key) &&
          key.toLowerCase() === "content-type"
        ) {
          hasContentType = true;
          break;
        }
      }
      if (!hasContentType) headers["content-type"] = JSON_TYPE;
    }

    return {
      status,
      statusText: DEFAULT_STATUS_TEXTS[status] ?? "",
      headers,
      body: body == null ? undefined : body instanceof Uint8Array ? body : encodeUtf8(String(body)),
    };
  }
}
