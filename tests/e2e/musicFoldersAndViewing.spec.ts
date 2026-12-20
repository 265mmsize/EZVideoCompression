import type { VideoSlimApi } from '../../src/shared/contracts/ipc';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test';
let app: ElectronApplication,
  page: Page,
  work = '';
let originals: string[] = [],
  hashes: string[] = [];
const digest = (file: string) =>
  crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function wav(): Buffer {
  const frames = 48000 * 20,
    buffer = Buffer.alloc(44 + frames * 2);
  buffer.write('RIFF');
  buffer.writeUInt32LE(buffer.length - 8, 4);
  buffer.write('WAVEfmt ', 8);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(48000, 24);
  buffer.writeUInt32LE(96000, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(frames * 2, 40);
  for (let i = 0; i < frames; i++)
    buffer.writeInt16LE(Math.round(Math.sin((i * 2 * Math.PI * 440) / 48000) * 3200), 44 + i * 2);
  return buffer;
}
test.beforeAll(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'vslim-folders-view-'));
  const folder = path.join(work, 'music');
  fs.mkdirSync(path.join(folder, 'album', 'disc2'), { recursive: true });
  originals = [
    path.join(folder, 'original.wav'),
    path.join(folder, 'album', 'song.wav'),
    path.join(folder, 'album', 'disc2', 'deep.wav'),
  ];
  for (const file of originals) fs.writeFileSync(file, wav());
  hashes = originals.map(digest);
  fs.writeFileSync(path.join(folder, 'ignore.txt'), 'not music');
  const env = { ...process.env, NODE_ENV: 'test' };
  delete (env as NodeJS.ProcessEnv)['ELECTRON_RUN_AS_NODE'];
  const packaged = process.env['VIDEOSLIM_PACKAGED_EXE'];
  app = await electron.launch({
    ...(packaged ? { executablePath: packaged } : {}),
    args: [
      ...(packaged ? [] : [path.resolve('out/main/index.js')]),
      '--user-data-dir=' + path.join(work, 'profile'),
    ],
    env,
    timeout: 60000,
  });
  if (packaged) expect(await app.evaluate(({ app }) => app.isPackaged)).toBe(true);
  page = await app.firstWindow();
  await app.evaluate(
    ({ dialog, session, app: runtime, BrowserWindow }, input) => {
      BrowserWindow.getAllWindows()[0]?.webContents.setAudioMuted(true);
      dialog.showOpenDialog = async (...args: unknown[]) => ({
        canceled: false,
        filePaths: [
          (args.at(-1) as { properties?: string[] }).properties?.includes('openDirectory')
            ? input.folder
            : input.file,
        ],
      });
      const seen = new Set<unknown>();
      runtime.on('web-contents-created', (_event, wc) => {
        if (wc.session === session.defaultSession || seen.has(wc.session)) return;
        seen.add(wc.session);
        wc.session.protocol.handle(
          'https',
          () =>
            new Response(
              '<html><title>Viewing fixture</title><body>Public service fixture</body></html>',
              { headers: { 'Content-Type': 'text/html' } },
            ),
        );
      });
    },
    { folder, file: originals[0] ?? '' },
  );
});
test.afterAll(async () => {
  await app.close();
  expect(originals.map(digest)).toEqual(hashes);
  if (work) fs.rmSync(work, { recursive: true, force: true });
});

test('adds a music folder recursively without interrupting playback or duplicating songs', async () => {
  await page
    .getByRole('navigation', { name: '주 메뉴' })
    .getByRole('button', { name: '뮤직', exact: true })
    .click();
  await page.getByRole('tab', { name: '음악 파일', exact: true }).click();
  await page.getByRole('button', { name: '음악 파일 열기', exact: true }).click();
  await page.getByRole('button', { name: '재생', exact: true }).click();
  const tools = await page.evaluate(() =>
    (globalThis as unknown as { videoSlim: VideoSlimApi }).videoSlim.invoke('tools:recheck'),
  );
  expect(tools.ready).toBe(true);
  const audio = page.locator('audio');
  await expect
    .poll(() => audio.evaluate((a: { currentTime: number }) => a.currentTime))
    .toBeGreaterThan(0);
  const before = await audio.getAttribute('src');
  await page.getByRole('button', { name: '폴더 추가 · 하위 폴더 포함', exact: true }).click();
  await expect(page.getByRole('list', { name: '음악 목록' }).getByRole('listitem')).toHaveCount(3);
  await expect(page.getByRole('heading', { name: 'original.wav', exact: true })).toBeVisible();
  expect(await audio.getAttribute('src')).toBe(before);
  expect(await audio.evaluate((a: { paused: boolean }) => a.paused)).toBe(false);
  await page.getByRole('button', { name: '폴더 추가 · 하위 폴더 포함', exact: true }).click();
  await expect(page.getByText('추가할 새 음악 파일이 없습니다.', { exact: true })).toBeVisible();
  await expect(page.getByRole('list', { name: '음악 목록' }).getByRole('listitem')).toHaveCount(3);
});

test('adds a NAS folder through the music picker and preserves the active track', async () => {
  await page.evaluate(() =>
    (globalThis as unknown as { videoSlim: VideoSlimApi }).videoSlim.invoke('nas:save', {
      name: 'Synthetic Music NAS',
      path: '\\\\192.168.1.10\\music',
    }),
  );
  fs.writeFileSync(path.join(work, 'music', 'extra.wav'), wav());
  await app.evaluate(({ ipcMain }) => {
    type Handler = (event: unknown, request?: unknown) => unknown;
    const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })
      ._invokeHandlers;
    const localFolder = handlers.get('music:folder');
    if (!localFolder) throw Error('Folder handler missing');
    ipcMain.removeHandler('nas:directory');
    ipcMain.handle('nas:directory', (_event, request: { relativePath: string }) => ({
      ok: true,
      data: {
        entries: request.relativePath
          ? []
          : [
              {
                kind: 'folder',
                name: '앨범',
                relativePath: '앨범',
                sizeBytes: null,
                modifiedMs: null,
              },
            ],
        nextOffset: null,
      },
    }));
    ipcMain.removeHandler('music:nasFolder');
    ipcMain.handle('music:nasFolder', (event, request: { relativePath: string }) => {
      if (request.relativePath !== '앨범') throw Error('Incorrect NAS folder selection');
      return localFolder(event);
    });
  });
  const before = await page.locator('audio').getAttribute('src');
  await page.getByRole('button', { name: 'NAS에서 음악 열기', exact: true }).click();
  const picker = page.getByRole('dialog', { name: 'NAS에서 음악 열기' });
  await picker.getByRole('button', { name: '폴더 · 앨범', exact: true }).dblclick();
  await expect(picker.getByLabel('현재 NAS 폴더')).toHaveText('앨범');
  await picker
    .getByRole('button', { name: '폴더 전체 추가 · 하위 폴더 포함', exact: true })
    .click();
  await expect(picker).toHaveCount(0);
  await expect(page.getByRole('list', { name: '음악 목록' }).getByRole('listitem')).toHaveCount(4);
  expect(await page.locator('audio').getAttribute('src')).toBe(before);
});

test('collapses online controls and maximizes the measured guest view without reloading its session', async () => {
  await page
    .getByRole('navigation', { name: '주 메뉴' })
    .getByRole('button', { name: '온라인 OTT', exact: true })
    .click();
  const host = page.getByLabel('내장 브라우저 표시 영역');
  const initial = await host.boundingBox();
  await page.getByRole('button', { name: 'YouTube', exact: true }).click();
  await expect(page.getByRole('button', { name: '메뉴 펼치기', exact: true })).toBeVisible();
  await expect(page.getByLabel('현재 웹 주소')).toContainText('youtube.com');
  await expect
    .poll(async () => (await host.boundingBox())?.height ?? 0)
    .toBeGreaterThan((initial?.height ?? 0) + 100);
  const before = await host.boundingBox();
  const guestId = await app.evaluate(
    ({ webContents, BrowserWindow }) =>
      webContents
        .getAllWebContents()
        .find((wc) => !BrowserWindow.getAllWindows().some((win) => win.webContents.id === wc.id))
        ?.id,
  );
  await page.getByRole('button', { name: '집중 보기', exact: true }).click();
  await expect(page.getByLabel('앱 탐색')).toBeHidden();
  await expect
    .poll(async () => (await host.boundingBox())?.width ?? 0)
    .toBeGreaterThan((before?.width ?? 0) + 100);
  await expect
    .poll(async () => (await host.boundingBox())?.height ?? 0)
    .toBeGreaterThan((before?.height ?? 0) + 50);
  const measured = await host.boundingBox();
  await expect
    .poll(() =>
      app.evaluate(
        ({ BrowserWindow }) =>
          BrowserWindow.getAllWindows()[0]?.contentView.children[0]?.getBounds().width ?? 0,
      ),
    )
    .toBeCloseTo(measured?.width ?? 0, 0);
  expect(
    await app.evaluate(
      ({ webContents, BrowserWindow }) =>
        webContents
          .getAllWebContents()
          .find((wc) => !BrowserWindow.getAllWindows().some((win) => win.webContents.id === wc.id))
          ?.id,
    ),
  ).toBe(guestId);
  await page.getByRole('button', { name: '집중 보기 해제', exact: true }).click();
  await expect(page.getByLabel('앱 탐색')).toBeVisible();
  await page.getByRole('button', { name: '메뉴 펼치기', exact: true }).click();
  await expect(page.getByRole('textbox', { name: '사이트 주소' })).toBeVisible();
});

test('hides music tabs in YouTube Music focused viewing and restores navigation on exit', async () => {
  await page
    .getByRole('navigation', { name: '주 메뉴' })
    .getByRole('button', { name: '뮤직', exact: true })
    .click();
  await page.getByRole('tab', { name: 'YouTube Music', exact: true }).click();
  await page.getByRole('button', { name: 'YouTube Music', exact: true }).click();
  await expect(page.getByLabel('현재 웹 주소')).toContainText('music.youtube.com');
  await page.getByRole('button', { name: '집중 보기', exact: true }).click();
  await expect(page.locator('.music-mode-tabs')).toBeHidden();
  await expect(page.locator('.workspace-topbar')).toBeHidden();
  await expect(page.locator('.app-statusbar')).toBeHidden();
  await page.getByRole('button', { name: '집중 보기 해제', exact: true }).click();
  await expect(page.locator('.music-mode-tabs')).toBeVisible();
});
