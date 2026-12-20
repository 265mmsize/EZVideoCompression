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
let work = '';
const guest = async (): Promise<number[]> =>
  app.evaluate(({ webContents, BrowserWindow }) =>
    webContents
      .getAllWebContents()
      .filter((wc) => !BrowserWindow.getAllWindows().some((win) => win.webContents.id === wc.id))
      .map((wc) => wc.id),
  );
test.beforeAll(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'vslim-online-browser-'));
  const env = { ...process.env, NODE_ENV: 'test' };
  delete (env as NodeJS.ProcessEnv)['ELECTRON_RUN_AS_NODE'];
  const packaged = process.env['VIDEOSLIM_PACKAGED_EXE'];
  app = await electron.launch({
    ...(packaged ? { executablePath: packaged } : {}),
    args: [
      ...(packaged ? [] : [path.resolve('out/main/index.js')]),
      `--user-data-dir=${path.join(work, 'data')}`,
    ],
    env,
    timeout: 60000,
  });
  page = await app.firstWindow();
  await app.evaluate(({ app: electronApp, session }, fixture) => {
    const seen = new Set<unknown>();
    electronApp.on('web-contents-created', (_event, wc) => {
      if (wc.session === session.defaultSession || seen.has(wc.session)) return;
      seen.add(wc.session);
      wc.session.protocol.handle('https', (request) => {
        if (request.url.includes('/fixture.mp4'))
          return new Response(Buffer.from(fixture, 'base64'), {
            headers: { 'Content-Type': 'video/mp4' },
          });
        const title = new URL(request.url).hostname;
        return new Response(
          `<html><head><title>${title}</title></head><body><h1>${title}</h1><a href="/watch?v=test">Watch</a><button onclick="window.open('https://www.netflix.com/')">OTT popup</button><video src="https://media.example.com/fixture.mp4" controls></video><script>localStorage.setItem('remote-only','yes')</script></body></html>`,
          { headers: { 'Content-Type': 'text/html' } },
        );
      });
    });
  }, fs.readFileSync(generateAll()['h264_sdr.mp4']).toString('base64'));
});
test.afterAll(async () => {
  await app.close();
  if (work) fs.rmSync(work, { recursive: true, force: true });
});

test('opens an isolated native browser only after choosing a service, with history and protected app IPC', async () => {
  await page.getByRole('button', { name: '온라인 OTT', exact: true }).click();
  await expect(page.getByRole('heading', { name: '온라인 OTT', exact: true })).toBeVisible();
  expect(await guest()).toEqual([]);
  await page.getByRole('button', { name: 'YouTube', exact: true }).click();
  await expect(page.getByLabel('현재 웹 주소')).toContainText('www.youtube.com');
  expect(await guest()).toHaveLength(1);
  const isolated = await app.evaluate(async ({ webContents, ipcMain, session, BrowserWindow }) => {
    const wc = webContents
      .getAllWebContents()
      .find(
        (value) => !BrowserWindow.getAllWindows().some((win) => win.webContents.id === value.id),
      );
    if (!wc) throw Error('Guest missing');
    const capabilities: unknown = await wc.executeJavaScript(
      '({bridge:typeof window.videoSlim,node:typeof require})',
    );
    type Handler = (event: unknown, request: unknown) => Promise<{ ok: boolean }>;
    const handler = (
      ipcMain as unknown as { _invokeHandlers: Map<string, Handler> }
    )._invokeHandlers.get('online:browser');
    if (!handler) throw Error('Handler missing');
    const result = await handler(
      { sender: wc, senderFrame: wc.mainFrame },
      { action: 'status', lease: '9b95d0f0-82c5-42b0-83c4-cd370891ba73' },
    );
    await wc.session.cookies.set({
      url: 'https://www.youtube.com/',
      name: 'synthetic-login',
      value: 'test-only',
    });
    const main = BrowserWindow.getAllWindows()[0];
    return {
      capabilities,
      rejected: !result.ok,
      shared: wc.session === session.defaultSession,
      children: main?.contentView.children.length,
    };
  });
  expect(isolated).toMatchObject({
    capabilities: { bridge: 'undefined', node: 'undefined' },
    rejected: true,
    shared: false,
    children: 1,
  });
  await app.evaluate(async ({ webContents, BrowserWindow }) => {
    const wc = webContents
      .getAllWebContents()
      .find(
        (value) => !BrowserWindow.getAllWindows().some((win) => win.webContents.id === value.id),
      );
    await wc?.executeJavaScript("document.querySelector('a').click()", true);
  });
  await expect(page.getByLabel('현재 웹 주소')).toContainText('/watch?v=test');
  await page.getByRole('button', { name: '메뉴 펼치기', exact: true }).click();
  await page.getByRole('button', { name: '브라우저 뒤로', exact: true }).click();
  await expect(page.getByLabel('현재 웹 주소')).not.toContainText('/watch?v=test');
  await page.getByRole('button', { name: '브라우저 앞으로', exact: true }).click();
  await expect(page.getByLabel('현재 웹 주소')).toContainText('/watch?v=test');
});

test('plays a synthetic video, opens safe popups in place and blocks local navigation', async () => {
  await app.evaluate(async ({ webContents, BrowserWindow }) => {
    const wc = webContents
      .getAllWebContents()
      .find(
        (value) => !BrowserWindow.getAllWindows().some((win) => win.webContents.id === value.id),
      );
    await wc?.executeJavaScript("document.querySelector('video').play()", true);
  });
  await expect
    .poll(() =>
      app.evaluate(async ({ webContents, BrowserWindow }) => {
        const wc = webContents
          .getAllWebContents()
          .find(
            (value) =>
              !BrowserWindow.getAllWindows().some((win) => win.webContents.id === value.id),
          );
        return wc?.executeJavaScript("document.querySelector('video').currentTime");
      }),
    )
    .toBeGreaterThan(0);
  await app.evaluate(async ({ webContents, BrowserWindow }) => {
    const wc = webContents
      .getAllWebContents()
      .find(
        (value) => !BrowserWindow.getAllWindows().some((win) => win.webContents.id === value.id),
      );
    await wc?.executeJavaScript("document.querySelector('button').click()", true);
  });
  await expect(page.getByLabel('현재 웹 주소')).toContainText('netflix.com');
  expect(await guest()).toHaveLength(1);
  await page.getByRole('textbox', { name: '사이트 주소' }).fill('file:///C:/secret');
  await page.getByRole('button', { name: '이동', exact: true }).click();
  await expect(page.getByLabel('온라인 OTT 브라우저').getByRole('alert')).toContainText(
    '공개 HTTPS',
  );
  await expect(page.getByLabel('현재 웹 주소')).toContainText('netflix.com');
  await page.getByRole('button', { name: '전체 화면', exact: true }).click();
  await expect
    .poll(() =>
      app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isFullScreen()),
    )
    .toBe(true);
  await app.evaluate(({ webContents, BrowserWindow }) => {
    const wc = webContents
      .getAllWebContents()
      .find(
        (value) => !BrowserWindow.getAllWindows().some((win) => win.webContents.id === value.id),
      );
    wc?.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
  });
  await expect
    .poll(() =>
      app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isFullScreen()),
    )
    .toBe(false);
});

test('closes hidden pages on navigation, retains only this-run login and clears sessions explicitly', async () => {
  await page
    .getByRole('navigation', { name: '주 메뉴' })
    .getByRole('button', { name: '뮤직', exact: true })
    .click();
  await expect.poll(guest).toEqual([]);
  await page
    .getByRole('navigation', { name: '주 메뉴' })
    .getByRole('button', { name: '온라인 OTT', exact: true })
    .click();
  await page.getByRole('button', { name: 'YouTube', exact: true }).click();
  await expect(page.getByLabel('현재 웹 주소')).toContainText('youtube.com');
  const cookie = await app.evaluate(async ({ webContents, BrowserWindow }) => {
    const wc = webContents
      .getAllWebContents()
      .find(
        (value) => !BrowserWindow.getAllWindows().some((win) => win.webContents.id === value.id),
      );
    return wc?.session.cookies.get({ name: 'synthetic-login' });
  });
  expect(cookie).toHaveLength(1);
  await page.getByRole('button', { name: '메뉴 펼치기', exact: true }).click();
  await page.getByRole('button', { name: '로그아웃 · 세션 지우기', exact: true }).click();
  await expect.poll(guest).toEqual([]);
  await page.getByRole('button', { name: 'YouTube', exact: true }).click();
  await expect(page.getByLabel('현재 웹 주소')).toContainText('youtube.com');
  const cleared = await app.evaluate(async ({ webContents, BrowserWindow }) => {
    const wc = webContents
      .getAllWebContents()
      .find(
        (value) => !BrowserWindow.getAllWindows().some((win) => win.webContents.id === value.id),
      );
    return wc?.session.cookies.get({ name: 'synthetic-login' });
  });
  expect(cleared).toEqual([]);
});

test('destroys the remote view and denies browser IPC after locking', async () => {
  await page.evaluate(() =>
    (globalThis as unknown as { videoSlim: VideoSlimApi }).videoSlim.invoke('auth:configure', {
      currentPassword: '',
      primaryPassword: 'browser-primary-test',
      coverPassword: 'browser-cover-test',
    }),
  );
  const next = app.waitForEvent('window');
  await page
    .evaluate(() =>
      (globalThis as unknown as { videoSlim: VideoSlimApi }).videoSlim.invoke('auth:lock'),
    )
    .catch(() => {});
  page = await next;
  await expect.poll(guest).toEqual([]);
  const denied = await page.evaluate(async () => {
    try {
      await (globalThis as unknown as { videoSlim: VideoSlimApi }).videoSlim.invoke(
        'online:browser',
        { action: 'status', lease: '9b95d0f0-82c5-42b0-83c4-cd370891ba73' },
      );
      return false;
    } catch {
      return true;
    }
  });
  expect(denied).toBe(true);
});
