import { expect, it } from 'vitest';
import { PlaybackCoordinator } from '../../src/main/services/PlaybackCoordinator';

it('rejects a slow source reserved before a newer request', async () => {
  const queue = new PlaybackCoordinator();
  const old = queue.begin();
  const next = queue.begin();
  expect(await next.commit(async () => 'new')).toBe('new');
  await expect(old.commit(async () => 'old')).rejects.toThrow('이전 요청');
});

it('serializes native commits and recovers after a superseded operation', async () => {
  const queue = new PlaybackCoordinator();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const events: string[] = [];
  const old = queue.begin().commit(async (verify) => {
    events.push('old');
    await gate;
    verify();
  });
  const rejected = expect(old).rejects.toThrow('이전 요청');
  await Promise.resolve();
  const next = queue.begin().commit(async () => {
    events.push('new');
  });
  expect(events).toEqual(['old']);
  release();
  await rejected;
  await next;
  expect(events).toEqual(['old', 'new']);
});

it('close invalidates pending preparation even when no player exists', async () => {
  const queue = new PlaybackCoordinator();
  const ticket = queue.begin();
  queue.cancel();
  await expect(ticket.commit(async () => true)).rejects.toThrow('이전 요청');
});

it('checks authorization again after asynchronous work', async () => {
  const queue = new PlaybackCoordinator();
  let authorized = true;
  const ticket = queue.begin(() => {
    if (!authorized) throw new Error('locked');
  });
  await expect(
    ticket.commit(async () => {
      authorized = false;
    }),
  ).rejects.toThrow('locked');
});
