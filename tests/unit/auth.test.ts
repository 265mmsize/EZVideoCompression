import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { AuthService } from '../../src/main/services/AuthService';

let dir: string;
let file: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vslim-auth-'));
  file = path.join(dir, 'privacy-lock.json');
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));
const primary = 'test-primary-123';
const cover = 'test-cover-456';

it('hashes both credentials, starts locked after restart, and separates access from cover', async () => {
  const initial = new AuthService(file);
  expect(initial.canRead()).toBe(true);
  await initial.configure('', primary, cover);
  const disk = fs.readFileSync(file, 'utf8');
  expect(disk).not.toContain(primary);
  expect(disk).not.toContain(cover);
  const saved = JSON.parse(disk) as { primary: { salt: string }; cover: { salt: string } };
  expect(saved.primary.salt).not.toBe(saved.cover.salt);
  const auth = new AuthService(file);
  expect(auth.status().view).toBe('locked');
  await expect(auth.unlock('wrong-password')).rejects.toMatchObject({ code: 'AUTH_FAILED' });
  await auth.unlock(cover);
  expect(auth.status().view).toBe('cover');
  expect(() => auth.requireAccess()).toThrow();
  await expect(auth.disable(primary)).rejects.toMatchObject({ code: 'AUTH_REQUIRED' });
  await expect(auth.configure(primary, 'new-primary', 'new-cover')).rejects.toMatchObject({
    code: 'AUTH_REQUIRED',
  });
  auth.lock();
  await auth.unlock(primary);
  const epoch = auth.epoch;
  auth.requireEpoch(epoch);
  auth.lock();
  await auth.unlock(primary);
  expect(() => auth.requireEpoch(epoch)).toThrow();
});

it('requires the current primary password to change or disable and rejects identical credentials', async () => {
  const auth = new AuthService(file);
  await expect(auth.configure('', primary, primary)).rejects.toMatchObject({
    code: 'INVALID_REQUEST',
  });
  await expect(auth.configure('', 'short', cover)).rejects.toMatchObject({
    code: 'INVALID_REQUEST',
  });
  await auth.configure('', primary, cover);
  await expect(auth.disable(cover)).rejects.toMatchObject({ code: 'AUTH_FAILED' });
  await expect(auth.configure('wrong', 'new-primary', 'new-cover')).rejects.toMatchObject({
    code: 'AUTH_FAILED',
  });
  await auth.configure(primary, 'new-primary', 'new-cover');
  auth.lock();
  await expect(auth.unlock(primary)).rejects.toMatchObject({ code: 'AUTH_FAILED' });
  await auth.unlock('new-primary');
  await auth.disable('new-primary');
  expect(new AuthService(file).status()).toMatchObject({ enabled: false, view: 'workspace' });
});

it('fails closed on damaged settings rather than silently disabling the lock', async () => {
  fs.writeFileSync(file, '{broken');
  const auth = new AuthService(file);
  expect(auth.canRead()).toBe(false);
  expect(auth.status()).toMatchObject({ enabled: true, view: 'locked' });
  await expect(auth.unlock(primary)).rejects.toMatchObject({ code: 'AUTH_FAILED' });
  await expect(auth.disable('')).rejects.toMatchObject({ code: 'AUTH_REQUIRED' });
});

it('serializes password work and applies a cooldown after five failed attempts', async () => {
  let now = 1000;
  const auth = new AuthService(file, undefined, () => now);
  const configuring = auth.configure('', primary, cover);
  await expect(auth.configure('', primary, cover)).rejects.toMatchObject({ code: 'INVALID_STATE' });
  await configuring;
  auth.lock();
  for (let i = 0; i < 5; i++)
    await expect(auth.unlock('wrong')).rejects.toMatchObject({ code: 'AUTH_FAILED' });
  expect(auth.status().retryAfterMs).toBe(30000);
  await expect(auth.unlock(primary)).rejects.toMatchObject({ code: 'AUTH_FAILED' });
  now += 30001;
  await auth.unlock(primary);
  expect(auth.status().retryAfterMs).toBe(0);
});
