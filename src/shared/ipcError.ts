import { ERROR_CODES, type AppErrorPayload, type ErrorCode } from './types/errors';

const PREFIX = 'VIDEOSLIM_IPC:';

/** contextBridge preserves Error.message, but drops custom properties on rejected Errors. */
export function encodeIpcError(error: AppErrorPayload): string {
  return (
    PREFIX + JSON.stringify({ code: error.code, detail: error.detail?.slice(0, 8192) ?? null })
  );
}

export function decodeIpcError(message: unknown): AppErrorPayload | null {
  if (typeof message !== 'string' || !message.startsWith(PREFIX)) return null;
  try {
    const parsed: unknown = JSON.parse(message.slice(PREFIX.length));
    if (!parsed || typeof parsed !== 'object') return null;
    const value = parsed as Record<string, unknown>;
    if (
      typeof value.code !== 'string' ||
      !(ERROR_CODES as readonly string[]).includes(value.code) ||
      (value.detail !== null && typeof value.detail !== 'string')
    )
      return null;
    return {
      code: value.code as ErrorCode,
      detail: typeof value.detail === 'string' ? value.detail.slice(0, 8192) : null,
    };
  } catch {
    return null;
  }
}
