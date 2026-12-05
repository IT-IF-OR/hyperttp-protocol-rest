/**
 * @ru Создаёт AbortSignal с тайм-аутом и привязкой к пользовательскому сигналу отмены.
 * @en Creates an AbortSignal with timeout and user abort signal binding.
 * @param userSignal - Optional external abort signal.
 * @param timeoutMs - Timeout in milliseconds.
 * @param meta - Metadata object receiving the cleanup function.
 * @param timeoutReason - Abort reason or a lazy factory evaluated only when the timer fires.
 * @returns AbortSignal bound to the timeout and user signal.
 * @remarks Call meta.cleanupSignal when the operation finishes to release its timer and listener.
 * Cleanup is idempotent and also runs on external abort or timeout.
 */
export declare function createTimeoutSignal(userSignal: AbortSignal | undefined, timeoutMs: number, meta: {
    cleanupSignal?: () => void;
}, timeoutReason?: unknown | (() => unknown)): AbortSignal;
/**
 * @ru Применяет тайм-аут к сигналу отмены.
 * @en Applies a timeout to the abort signal.
 * @param signal - Optional external abort signal.
 * @param timeout - Timeout in milliseconds; omitted or nonpositive values disable it.
 * @param meta - Metadata object receiving the cleanup function.
 * @param timeoutReason - Abort reason or a lazy factory forwarded to createTimeoutSignal().
 * @returns New abort signal with timeout, or the original signal.
 * @remarks When timeout is disabled, meta is left unchanged.
 */
export declare function applyTimeout(signal: AbortSignal | undefined, timeout: number | undefined, meta: {
    cleanupSignal?: () => void;
}, timeoutReason?: unknown | (() => unknown)): AbortSignal | undefined;
//# sourceMappingURL=abort.d.ts.map