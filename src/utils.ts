/**
 * @ru Резервные описания распространённых HTTP-статусов; это не полный реестр.
 * @en Fallback descriptions for common HTTP statuses, not an exhaustive registry.
 */
export const DEFAULT_STATUS_TEXTS: Readonly<Record<number, string>> = {
  200: "OK",
  201: "Created",
  204: "No Content",
  400: "Bad Request",
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not Found",
  500: "Internal Server Error",
};

/**
 * @ru Находит заголовок без учёта регистра; для массива возвращает первое значение.
 * @en Finds a header case-insensitively, returning the first value for an array.
 * @param headers - Transport-provided header record.
 * @param name - Header name to look up.
 * @returns The matching value, or undefined for a missing header or an empty array.
 */
export function getHeaderValue(
  headers: Readonly<Record<string, string | string[]>>,
  name: string,
): string | undefined {
  const direct = headers[name] ?? headers[name.toLowerCase()];
  if (direct !== undefined) return Array.isArray(direct) ? direct[0] : direct;

  const target = name.toLowerCase();
  for (const key in headers) {
    if (key.toLowerCase() === target) {
      const value = headers[key];
      return Array.isArray(value) ? value[0] : value;
    }
  }
}
