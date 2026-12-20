import { beforeEach, expect, it, vi } from 'vitest';
const api = vi.hoisted(() => ({ call: vi.fn(), subscribe: vi.fn(() => () => {}) }));
vi.mock('../../src/renderer/api', () => ({ ...api, RendererError: class extends Error {} }));
beforeEach(() => {
  vi.resetModules();
  api.call.mockReset();
  api.subscribe.mockClear();
  const responses: Record<string, unknown> = {
    'settings:get': { theme: 'system' },
    'tools:status': null,
    'queue:state': { paused: false, runningJobId: null },
    'jobs:list': [],
    'library:indexing.state': { running: false, processed: 0, total: 0 },
  };
  api.call.mockImplementation(async (channel: string) => responses[channel]);
});
it('joins concurrent bootstrap calls and installs one event subscription set across StrictMode remounts', async () => {
  const store = await import('../../src/renderer/stores/appStore');
  const first = store.initStore();
  expect(store.initStore()).toBe(first);
  await first;
  await store.initStore();
  expect(api.call).toHaveBeenCalledTimes(5);
  expect(api.subscribe).toHaveBeenCalledTimes(6);
  expect(store.getState().ready).toBe(true);
});
it('retries a failed bootstrap without duplicating event subscriptions', async () => {
  api.call.mockRejectedValueOnce(new Error('temporary startup failure'));
  const store = await import('../../src/renderer/stores/appStore');
  await expect(store.initStore()).rejects.toThrow('temporary startup failure');
  expect(store.getState().ready).toBe(false);
  await store.initStore();
  expect(api.subscribe).toHaveBeenCalledTimes(6);
  expect(store.getState().ready).toBe(true);
});
