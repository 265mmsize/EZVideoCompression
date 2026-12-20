import { afterEach, expect, it, vi } from 'vitest';
import { ProjectAutosave } from '../../src/renderer/pages/projectAutosave';

afterEach(() => {
  vi.useRealTimers();
});

it('saves the last edit immediately when leaving before the 600ms debounce expires', async () => {
  vi.useFakeTimers();
  const write = vi.fn(async (_value: string) => true);
  const queue = new ProjectAutosave(write, 600);
  queue.schedule('first edit');
  queue.schedule('last edit');
  expect(write).not.toHaveBeenCalled();
  expect(await queue.flush()).toBe(true);
  expect(write.mock.calls.map(([value]) => value)).toEqual(['last edit']);
  await vi.advanceTimersByTimeAsync(1000);
  expect(write).toHaveBeenCalledTimes(1);
  expect(queue.dirty).toBe(false);
});

it('serializes a slow older save and the latest edit; concurrent flush callers join the same write', async () => {
  let finishFirst!: (saved: boolean) => void;
  const gate = new Promise<boolean>((resolve) => {
    finishFirst = resolve;
  });
  const write = vi.fn(async (value: string) => (value === 'old' ? gate : true));
  const queue = new ProjectAutosave(write, 600);
  queue.schedule('old');
  const firstFlush = queue.flush();
  queue.schedule('new');
  const secondFlush = queue.flush();
  expect(write.mock.calls.map(([value]) => value)).toEqual(['old']);
  finishFirst(true);
  expect(await firstFlush).toBe(true);
  expect(await secondFlush).toBe(true);
  expect(write.mock.calls.map(([value]) => value)).toEqual(['old', 'new']);
  expect(queue.dirty).toBe(false);
  await queue.flush();
  expect(write).toHaveBeenCalledTimes(2);
});

it('retains the newest draft on failure and allows navigation only after a successful retry', async () => {
  const write = vi.fn(async (_value: string) => false);
  const queue = new ProjectAutosave(write, 600);
  queue.schedule('unsaved draft');
  expect(await queue.flush()).toBe(false);
  expect(queue.dirty).toBe(true);
  write.mockResolvedValue(true);
  expect(await queue.flush()).toBe(true);
  expect(write.mock.calls.map(([value]) => value)).toEqual(['unsaved draft', 'unsaved draft']);
  expect(queue.dirty).toBe(false);
});

it('does not let an older successful response clear edits created while the write is pending', async () => {
  let finishOld!: (saved: boolean) => void;
  const gate = new Promise<boolean>((resolve) => {
    finishOld = resolve;
  });
  const write = vi.fn(async (value: string) => (value === 'old' ? gate : false));
  const queue = new ProjectAutosave(write, 600);
  queue.schedule('old');
  const flushing = queue.flush();
  queue.schedule('latest');
  finishOld(true);
  expect(await flushing).toBe(false);
  expect(queue.dirty).toBe(true);
  write.mockResolvedValue(true);
  expect(await queue.flush()).toBe(true);
  expect(write.mock.calls.map(([value]) => value)).toEqual(['old', 'latest', 'latest']);
});

it('keeps a draft on thrown errors and cancels its timer when an already-saved project is deleted', async () => {
  vi.useFakeTimers();
  const write = vi.fn(async (_value: string): Promise<boolean> => {
    throw new Error('disk full');
  });
  const queue = new ProjectAutosave(write, 600);
  queue.schedule('draft');
  expect(await queue.flush()).toBe(false);
  expect(queue.dirty).toBe(true);
  write.mockResolvedValue(true);
  expect(await queue.flush()).toBe(true);
  queue.discard();
  await vi.advanceTimersByTimeAsync(1000);
  expect(write).toHaveBeenCalledTimes(2);
  expect(queue.dirty).toBe(false);
});
