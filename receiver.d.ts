import type { HyperReceiver, ServerRequestContext, TransportRequest, TransportResponse } from "@hyperttp/types";
import type { RestServerHandler, RestServerInput, RestServerResponse } from "./type.js";
/**
 * @ru REST/HTTP серверный адаптер. Зеркальная к `RestSender` реализация
 * трёхфазного цикла receive → handle → respond.
 * @en REST/HTTP server adapter. Mirror implementation of `RestSender` for the
 * three-phase receive → handle → respond cycle.
 */
export declare class RestReceiver implements HyperReceiver<RestServerInput, RestServerResponse, TransportRequest, TransportResponse> {
    readonly protocol = "rest";
    protected readonly handler?: RestServerHandler;
    /**
     * @ru Создаёт REST-ресивер с необязательным application handler.
     * @en Creates a REST receiver with an optional application handler.
     * @param options - Настройки ресивера и его обработчик. @en Receiver settings and its handler.
     */
    constructor(options?: {
        handler?: RestServerHandler;
    });
    /**
     * @ru Фаза приёма: разбирает сырой запрос транспорта в REST-структуру.
     * @en Receive phase: parses raw transport request into REST input structure.
     * @param raw - Incoming transport request; simple origin paths bypass URL construction.
     * @param _ctx - Server context required by the receiver contract.
     * @returns Parsed path and body, original headers, and an independent null-prototype query record.
     * @throws {TypeError} If a non-simple URL cannot be parsed relative to the internal base URL.
     */
    receive(raw: TransportRequest, _ctx: ServerRequestContext): RestServerInput;
    /**
     * @ru Фаза обработки: вызывает зарегистрированный handler.
     * @en Handle phase: executes the registered application handler.
     * @param request - Parsed REST request.
     * @param ctx - Server context passed to the handler.
     * @returns The handler's synchronous response or promise.
     * @throws {HyperClientError} If no handler is configured.
     * @throws The cancellation reason when already aborted, or an error from the handler.
     */
    handle(request: RestServerInput, ctx: ServerRequestContext): RestServerResponse | Promise<RestServerResponse>;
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
    respond(response: RestServerResponse, _ctx: ServerRequestContext): TransportResponse;
}
//# sourceMappingURL=receiver.d.ts.map