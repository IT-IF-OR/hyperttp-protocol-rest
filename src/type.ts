import type { ServerRequestContext, UniversalResponse } from "@hyperttp/types";

/**
 * @ru Поддерживаемый HTTP-метод REST-запроса. `QUERY` предназначен для совместимых
 * с ним серверов и прокси.
 * @en Supported HTTP method for a REST request. `QUERY` is intended for servers
 * and proxies that support it.
 */
export type HttpMethod = "GET" | "POST" | "PUT" | "DELETE" | "PATCH" | "HEAD" | "OPTIONS" | "QUERY";

/**
 * @ru Форматы входных заголовков. RestSender.prepare() приводит имена к нижнему регистру,
 * а значения свойств записи — к строкам.
 * @en Supported input header formats. RestSender.prepare() lowercases names
 * and coerces record property values to strings.
 */
export type RestHeaders =
  | Headers
  | Record<string, string | number | boolean>
  | ReadonlyArray<readonly [string, string]>;

/**
 * @ru Входные данные REST-запроса, используемые `core.send()` и методами `core.rest`.
 * @en REST request input used by `core.send()` and `core.rest` methods.
 *
 * @example
 * core.send({
 *   protocol: "rest",
 *   input: { method: "POST", url: "https://api.example.test/items", body: { name: "item" } },
 * });
 *
 * @template TBody - The request body type before serialization.
 */
export interface RestInput<TBody = unknown> {
  /** @ru HTTP-метод запроса. @en HTTP method for the request. */
  method: HttpMethod;
  /** @ru Абсолютный или относительный URL. @en Absolute or relative URL. */
  url: string;
  /** @ru Заголовки запроса. @en Request headers. */
  headers?: RestHeaders;
  /** @ru Query-параметры, добавляемые к URL. @en Query parameters appended to the URL. */
  query?: Record<string, string | number | boolean | (string | number | boolean)[]>;
  /** @ru Тело запроса; plain object и массив сериализуются в JSON. @en Request body; plain objects and arrays are serialized as JSON. */
  body?: TBody;
  /** @ru Таймаут в миллисекундах; неположительное значение отключает его. При streaming действует до завершения или отмены потока. @en Timeout in milliseconds; nonpositive values disable it. For streaming responses it remains active until completion or cancellation. */
  timeout?: number;
  /** @ru Не буферизовать ответ; при наличии сигнала поток оборачивается для отмены и очистки ресурсов. @en Do not buffer the response; when a signal is present, the stream is wrapped for cancellation and resource cleanup. */
  stream?: boolean;
  /** @ru Отключает автоматические redirect-ы транспорта. @en Disables automatic transport redirects. */
  followRedirects?: boolean;
  /** @ru Максимальное число redirect-ов, если транспорт поддерживает настройку. @en Maximum redirect count when supported by the transport. */
  maxRedirects?: number;
  /** @ru Опция транспорта для stealth-режима. @en Transport-specific stealth mode. */
  stealth?: boolean;
  /** @ru Сигнал отмены запроса. @en Request cancellation signal. */
  signal?: AbortSignal;
}

/**
 * @ru Опции shortcut-методов REST без `method` и `url`.
 * @en REST shortcut-method options excluding `method` and `url`.
 */
export type RestRequestOptions = Omit<RestInput, "method" | "url">;

/**
 * @ru Разобранный серверный REST-запрос, получаемый ресивером из сырого транспорта.
 * @en Parsed server-side REST request produced by the receiver from raw transport input.
 */
export interface RestServerInput {
  /** @ru Исходный HTTP-метод. @en Original HTTP method. */
  readonly method: HttpMethod | (string & {});
  /** @ru Путь URL без query и фрагмента. @en URL pathname without query or fragment. */
  readonly path: string;
  /** @ru Заголовки, предоставленные транспортом. @en Headers supplied by the transport. */
  readonly headers: Readonly<Record<string, string | string[]>>;
  /** @ru Декодированные параметры; повторные ключи представлены массивами в исходном порядке. @en Decoded parameters; repeated keys become arrays in encounter order. */
  readonly query: Readonly<Record<string, string | string[]>>;
  /** @ru Декодированное тело; бинарные данные и потоки не буферизуются. @en Decoded body; binary data and streams are not buffered. */
  readonly body?: unknown;
}

/**
 * @ru Ответ серверного REST-обработчика, сериализуемый ресивером в транспортный формат.
 * @en Server-side REST handler response, serialized by the receiver into the transport format.
 */
export interface RestServerResponse {
  /** @ru HTTP-статус; по умолчанию 200. @en HTTP status; defaults to 200. */
  readonly status?: number;
  /** @ru Заголовки ответа; ресивер копирует запись перед сериализацией. @en Response headers; the receiver copies the record before serialization. */
  readonly headers?: Record<string, string>;
  /** @ru Тело ответа: объекты сериализуются в JSON, потоки передаются без буферизации. @en Response body: objects are serialized as JSON, streams pass through without buffering. */
  readonly body?: unknown;
}

/**
 * @ru Серверный обработчик REST-протокола.
 * @en Server-side REST protocol handler.
 * @param request - The parsed server request.
 * @param ctx - The server request context.
 * @returns The response to serialize.
 */
export type RestServerHandler = (
  request: RestServerInput,
  ctx: ServerRequestContext,
) => RestServerResponse | Promise<RestServerResponse>;

/**
 * @ru Типизированная поверхность shortcut-методов REST, доступная как `core.rest`.
 * @en Typed REST shortcut-method surface available as `core.rest`.
 *
 * @example
 * const response = await core.rest.get<{ id: string }>("https://api.example.test/items/1");
 */
export interface RestClientMethods {
  /** @ru Выполняет GET-запрос. @en Performs a GET request. */
  get<T = unknown>(
    url: string,
    options?: RestRequestOptions,
    signal?: AbortSignal,
  ): Promise<UniversalResponse<T>>;
  /** @ru Выполняет POST-запрос. @en Performs a POST request. */
  post<T = unknown>(
    url: string,
    body?: unknown,
    options?: Omit<RestRequestOptions, "body">,
    signal?: AbortSignal,
  ): Promise<UniversalResponse<T>>;
  /** @ru Выполняет PUT-запрос. @en Performs a PUT request. */
  put<T = unknown>(
    url: string,
    body?: unknown,
    options?: Omit<RestRequestOptions, "body">,
    signal?: AbortSignal,
  ): Promise<UniversalResponse<T>>;
  /** @ru Выполняет PATCH-запрос. @en Performs a PATCH request. */
  patch<T = unknown>(
    url: string,
    body?: unknown,
    options?: Omit<RestRequestOptions, "body">,
    signal?: AbortSignal,
  ): Promise<UniversalResponse<T>>;
  /** @ru Выполняет DELETE-запрос. @en Performs a DELETE request. */
  delete<T = unknown>(
    url: string,
    options?: RestRequestOptions,
    signal?: AbortSignal,
  ): Promise<UniversalResponse<T>>;
  /** @ru Выполняет HEAD-запрос. @en Performs a HEAD request. */
  head<T = unknown>(
    url: string,
    options?: RestRequestOptions,
    signal?: AbortSignal,
  ): Promise<UniversalResponse<T>>;
  /** @ru Выполняет OPTIONS-запрос. @en Performs an OPTIONS request. */
  options<T = unknown>(
    url: string,
    options?: RestRequestOptions,
    signal?: AbortSignal,
  ): Promise<UniversalResponse<T>>;
  /** @ru Выполняет QUERY-запрос с необязательным телом. @en Performs a QUERY request with an optional body. */
  query<T = unknown>(
    url: string,
    body?: unknown,
    options?: Omit<RestRequestOptions, "body">,
    signal?: AbortSignal,
  ): Promise<UniversalResponse<T>>;
  /** @ru Выполняет запрос с явно указанным методом. @en Performs a request with an explicit method. */
  request<T = unknown>(
    method: HttpMethod | (string & {}),
    url: string,
    options?: RestRequestOptions,
    signal?: AbortSignal,
  ): Promise<UniversalResponse<T>>;
  /** @ru Выполняет GET без буферизации ответа; T описывает возвращаемый поток. @en Performs a GET without buffering the response; T describes the returned stream. */
  stream<T = unknown>(
    url: string,
    options?: Omit<RestRequestOptions, "stream">,
    signal?: AbortSignal,
  ): Promise<UniversalResponse<T>>;
}

declare module "@hyperttp/types" {
  interface ProtocolInputMap {
    rest: RestInput;
  }

  interface ProtocolServerRequestMap {
    rest: RestServerInput;
  }

  interface ProtocolServerResponseMap {
    rest: RestServerResponse;
  }

  interface HyperProtocols {
    readonly rest: RestClientMethods;
  }
}
