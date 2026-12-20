import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test';
import type { VideoSlimApi } from '../../src/shared/contracts/ipc';
import { generateAll } from '../fixtures/generate';

let app: ElectronApplication;
let page: Page;
let work: string;
const primary = 'test-primary-123';
const cover = 'test-cover-456';
async function launch(): Promise<void> {
  const env = { ...process.env, NODE_ENV: 'test' };
  delete (env as NodeJS.ProcessEnv).ELECTRON_RUN_AS_NODE;
  const packaged = process.env.VIDEOSLIM_PACKAGED_EXE;
  app = await electron.launch({
    ...(packaged ? { executablePath: packaged } : {}),
    args: [
      ...(process.env.VIDEOSLIM_E2E_NO_SANDBOX === '1' ? ['--no-sandbox'] : []),
      ...(packaged ? [] : [path.resolve('out/main/index.js')]),
      `--user-data-dir=${path.join(work, 'data')}`,
    ],
    env,
    timeout: 60000,
  });
  page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
}
async function replacement(action: () => Promise<unknown>): Promise<void> {
  const next = app.waitForEvent('window');
  await action();
  page = await next;
  await page.waitForLoadState('domcontentloaded');
}
async function unlock(password: string): Promise<void> {
  await page.getByLabel('잠금 비밀번호').fill(password);
  await replacement(() => page.getByRole('button', { name: '잠금 해제', exact: true }).click());
}
test.beforeAll(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'vslim-lock-e2e-'));
  await launch();
});
test.afterAll(async () => {
  await app.close();
  fs.rmSync(work, { recursive: true, force: true });
});

test('real and cover passwords isolate browser storage and all private IPC, with persistent restart protection', async () => {
  const library = path.join(work, 'private-library');
  fs.mkdirSync(library);
  fs.copyFileSync(generateAll()['h264_sdr.mp4'], path.join(library, 'private-video.mp4'));
  await page.evaluate(
    (folder) =>
      (globalThis as unknown as { videoSlim: VideoSlimApi }).videoSlim.invoke(
        'library:roots.addPath',
        { path: folder, includeSubfolders: false },
      ),
    library,
  );
  await expect
    .poll(
      () =>
        page.evaluate(() =>
          (globalThis as unknown as { videoSlim: VideoSlimApi }).videoSlim
            .invoke('library:indexing.state')
            .then((state) => state.running),
        ),
      { timeout: 30000 },
    )
    .toBe(false);
  const privateMedia = await page.evaluate(async () => {
    const api = (globalThis as unknown as { videoSlim: VideoSlimApi }).videoSlim;
    const result = await api.invoke('library:items.query', {
      rootId: null,
      dir: null,
      kinds: ['video'],
      search: 'private-video',
      minRating: 0,
      label: null,
      tags: [],
      compressed: 'any',
      includeMissing: false,
      sort: 'name',
      order: 'asc',
      limit: 10,
      offset: 0,
    });
    if (!result.items[0]) throw new Error('Private fixture not indexed');
    const id = result.items[0].id;
    return { id, source: await api.invoke('library:source', { ref: { kind: 'item', id } }) };
  });
  await page.getByRole('button', { name: '설정', exact: true }).click();
  const section = page.getByRole('region', { name: '앱 비밀번호' });
  await section.getByLabel('일반 비밀번호', { exact: true }).fill(primary);
  await section.getByLabel('일반 비밀번호 확인', { exact: true }).fill(primary);
  await section.getByLabel('가짜 비밀번호', { exact: true }).fill(cover);
  await section.getByLabel('가짜 비밀번호 확인', { exact: true }).fill(cover);
  await section.getByRole('button', { name: '비밀번호 저장', exact: true }).click();
  await expect(section.getByRole('status')).toContainText('저장했습니다');
  await page.evaluate(() => localStorage.setItem('private-test-marker', 'real-library-secret'));
  let nativePid: number | null = null;
  if (process.platform === 'win32') {
    nativePid = (
      await page.evaluate(
        (id) =>
          (globalThis as unknown as { videoSlim: VideoSlimApi }).videoSlim.invoke('player:open', {
            itemId: id,
          }),
        privateMedia.id,
      )
    ).processId;
    expect(nativePid).toBeTruthy();
  }
  await replacement(() => page.getByRole('button', { name: '잠금', exact: true }).click());
  if (nativePid) expect(() => process.kill(nativePid, 0)).toThrow();
  await expect(page.getByRole('heading', { name: '앱 잠금 해제' })).toBeVisible();
  expect(
    await app.evaluate(
      async ({ session }, url) =>
        session.defaultSession.fetch(url).then(
          (r) => r.ok,
          () => false,
        ),
      privateMedia.source.url,
    ),
  ).toBe(false);
  expect(await page.evaluate(() => localStorage.getItem('private-test-marker'))).toBeNull();
  expect(
    await page.evaluate(() =>
      (globalThis as unknown as { videoSlim: VideoSlimApi }).videoSlim
        .invoke('settings:get')
        .catch((e: unknown) => (e instanceof Error ? e.message : String(e))),
    ),
  ).toContain('AUTH_REQUIRED');
  await page.getByLabel('잠금 비밀번호').fill('wrong-password');
  await page.getByRole('button', { name: '잠금 해제', exact: true }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await unlock(cover);
  await expect(page.getByRole('heading', { name: '등록된 항목이 없습니다.' })).toBeVisible();
  await expect(page.locator('body')).not.toContainText('가짜');
  await expect(page.locator('body')).not.toContainText('private-video');
  expect(
    await page.evaluate(
      (url) =>
        fetch(url).then(
          (r) => r.ok,
          () => false,
        ),
      privateMedia.source.url,
    ),
  ).toBe(false);
  expect(await page.evaluate(() => localStorage.getItem('private-test-marker'))).toBeNull();
  const blocked = await page.evaluate(async () => {
    const api = (globalThis as unknown as { videoSlim: VideoSlimApi }).videoSlim;
    return Promise.all(
      [
        api.invoke('library:roots.list'),
        api.invoke('nas:files.tasks'),
        api.invoke('cinema:query', {
          rootId: null,
          search: '',
          genre: '',
          shelf: 'all',
          sort: 'recent',
          offset: 0,
          limit: 36,
        }),
        api.invoke('cinema:provider.status'),
        api.invoke('subtitles:online.status'),
        api.invoke('translator:status'),
        api.invoke('youtube:clipboardUrl'),
        api.invoke('plex:status'),
        api.invoke('plex:configure', { enabled: false }),
        api.invoke('plex:sections', { context: '00000000-0000-4000-8000-000000000000' }),
        api.invoke('translator:configure', { enabled: false }),
        api.invoke('player:dualCaption', {
          itemId: '00000000-0000-4000-8000-000000000000',
          mediaSession: 'blocked-session',
          enabled: true,
          primary: 'private original',
          secondary: 'private translation',
          primaryX: 50,
          primaryY: 90,
          secondaryX: 50,
          secondaryY: 10,
          fontSize: 24,
        }),
        api.invoke('subtitles:online.configure', { enabled: false }),
        api.invoke('subtitles:online.saved', { itemId: '00000000-0000-4000-8000-000000000000' }),
        api.invoke('nas:files.start', {
          type: 'mkdir',
          id: '00000000-0000-4000-8000-000000000000',
          parent: '',
          name: 'must-not-create',
        }),
        api.invoke('nas:credentials.status', { id: '00000000-0000-4000-8000-000000000000' }),
        api.invoke('settings:get'),
        api.invoke('auth:disable', { currentPassword: 'test-primary-123' }),
        api.invoke('youtube:openMusic'),
      ].map((p) =>
        p.then(
          () => 'unexpected-success',
          (e: unknown) => (e instanceof Error ? e.message : String(e)),
        ),
      ),
    );
  });
  for (const result of blocked) expect(result).toContain('AUTH_REQUIRED');
  await replacement(() => page.getByRole('button', { name: '잠금', exact: true }).click());
  await unlock(primary);
  await expect(page.getByRole('navigation', { name: '주 메뉴' })).toBeVisible();
  expect(
    await page.evaluate(
      (id) =>
        (globalThis as unknown as { videoSlim: VideoSlimApi }).videoSlim
          .invoke('library:item.get', { id })
          .then((item) => item.fileName),
      privateMedia.id,
    ),
  ).toBe('private-video.mp4');
  expect(await page.evaluate(() => localStorage.getItem('private-test-marker'))).toBe(
    'real-library-secret',
  );
  await app.close();
  await launch();
  await expect(page.getByRole('heading', { name: '앱 잠금 해제' })).toBeVisible();
  await unlock(primary);
  await page.getByRole('button', { name: '설정', exact: true }).click();
  await page.getByLabel('현재 비밀번호', { exact: true }).fill(primary);
  await page.getByRole('button', { name: '비밀번호 잠금 끄기' }).click();
  await expect(page.getByRole('region', { name: '앱 비밀번호' })).toContainText('잠금 꺼짐');
  await app.close();
  await launch();
  await expect(page.getByRole('navigation', { name: '주 메뉴' })).toBeVisible();
  await expect(page.getByRole('button', { name: '잠금', exact: true })).toHaveCount(0);
});
