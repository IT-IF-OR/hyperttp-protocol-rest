import type { HyperSender, HyperTransport, RequestContext, SendRequest, TransportRequest, TransportResponse, UniversalResponse } from "@hyperttp/types";
import type { RestInput } from "./type.js";
/**
 * @ru Клиентский REST-адаптер: подготовка запроса, отправка транспортом и разбор ответа.
 * @en Client REST adapter for request preparation, transport execution, and response parsing.
 */
export declare class RestSender implements HyperSender<RestInput, unknown, TransportRequest, TransportResponse> {
    readonly protocol = "rest";
    readonly methods: Readonly<Record<string, (...args: any[]) => any>>;
    /**
     * @ru Нормализует заголовки, кодирует тело и query-параметры, настраивает сигнал и таймаут.
     * @en Normalizes headers, encodes the body and query parameters, and configures signal and timeout.
     * @param request - REST input; request.signal takes precedence over input.signal and ctx.signal.
     * @param ctx - Request context supplying the fallback cancellation signal.
     * @returns A transport request with lowercase header names and an uppercase method.
     * @throws Propagates serialization and URL-encoding errors after releasing timeout resources.
     */
    prepare(request: SendRequest<RestInput, string>, ctx: RequestContext): TransportRequest;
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
    send(prepared: TransportRequest, transport: HyperTransport, _ctx: RequestContext): Promise<TransportResponse>;
    /**
     * @ru Разбирает текстовые и JSON-байты; потоковые и прочие тела оставляет без изменений.
     * Некорректный JSON возвращается как текст; HTTP-ошибка отражается в ok, а не исключением.
     * @en Parses text and JSON bytes, leaving streaming and other bodies unchanged.
     * Invalid JSON falls back to text; HTTP failure is represented by ok rather than an exception.
     * @param raw - The transport response returned by send().
     * @param _ctx - Request context required by the sender contract.
     * @returns A universal response retaining the raw response, headers, trailers, and URL.
     */
    parse(raw: TransportResponse, _ctx: RequestContext): UniversalResponse<unknown>;
    private dispatch;
    /**
     * @ru Добавляет query перед фрагментом URL; массивы создают повторяющиеся ключи.
     * @en Appends query parameters before the URL fragment; arrays produce repeated keys.
     * @param baseUrl - The URL to preserve, including existing query and fragment.
     * @param query - Own enumerable parameters; nullish values are skipped.
     * @returns The URL with encodeURIComponent-encoded parameters, using %20 for spaces.
     * @throws {URIError} If a key or stringified value contains an unpaired surrogate.
     */
    private buildUrl;
}
//# sourceMappingURL=sender.d.ts.map