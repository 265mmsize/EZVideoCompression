import { expect, it } from 'vitest';
import { decodeIpcError, encodeIpcError } from '../../src/shared/ipcError';

it('preserves an error code and Korean recovery advice when contextBridge retains only Error.message', () => {
  const payload = {
    code: 'INVALID_REQUEST' as const,
    detail: '내부망 주소만 지원합니다. NAS의 내부 IP 주소를 입력하세요.',
  };
  const bridgedError = new Error(new Error(encodeIpcError(payload)).message);
  expect(decodeIpcError(bridgedError.message)).toEqual(payload);
  expect(decodeIpcError(encodeIpcError({ code: 'INPUT_MISSING', detail: null }))).toEqual({
    code: 'INPUT_MISSING',
    detail: null,
  });
});

it('rejects malformed or unknown errors and bounds recovery text', () => {
  for (const message of [
    null,
    'INVALID_REQUEST',
    'VIDEOSLIM_IPC:{',
    'VIDEOSLIM_IPC:null',
    'VIDEOSLIM_IPC:{"code":"RUN_SHELL","detail":"cmd.exe"}',
    'VIDEOSLIM_IPC:{"code":"INVALID_REQUEST","detail":{}}',
  ])
    expect(decodeIpcError(message)).toBeNull();
  expect(
    decodeIpcError(encodeIpcError({ code: 'INVALID_REQUEST', detail: 'x'.repeat(10_000) }))?.detail
      ?.length,
  ).toBe(8192);
});
