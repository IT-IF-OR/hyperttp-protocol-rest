/**
 * @ru Резервные описания распространённых HTTP-статусов; это не полный реестр.
 * @en Fallback descriptions for common HTTP statuses, not an exhaustive registry.
 */
export declare const DEFAULT_STATUS_TEXTS: Readonly<Record<number, string>>;
/**
 * @ru Находит заголовок без учёта регистра; для массива возвращает первое значение.
 * @en Finds a header case-insensitively, returning the first value for an array.
 * @param headers - Transport-provided header record.
 * @param name - Header name to look up.
 * @returns The matching value, or undefined for a missing header or an empty array.
 */
export declare function getHeaderValue(headers: Readonly<Record<string, string | string[]>>, name: string): string | undefined;
//# sourceMappingURL=utils.d.ts.map