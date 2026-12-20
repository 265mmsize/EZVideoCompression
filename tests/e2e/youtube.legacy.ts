/**
 * 유튜브 E2E: 기본은 꺼져 있어 플레이어가 없고, 주소 검사가 동작하며,
 * 설정에서 켠 뒤에만 임베드 프레임이 생기는지 확인한다. 네트워크 재생 자체는 확인하지 않는다.
 */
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

let app: ElectronApplication;
let page: Page;
let workDir: string;

test.beforeAll(async () => {
  workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vslim-e2e-yt-'));
  const env = { ...process.env, NODE_ENV: 'test' };
  delete (env as NodeJS.ProcessEnv).ELECTRON_RUN_AS_NODE;
  app = await electron.launch({
    ...(process.env.VIDEOSLIM_PACKAGED_EXE
      ? { executablePath: process.env.VIDEOSLIM_PACKAGED_EXE }
      : {}),
    args: [
      ...(process.env.VIDEOSLIM_PACKAGED_EXE
        ? []
        : [path.join(__dirname, '../../out/main/index.js')]),
      `--user-data-dir=${path.join(workDir, 'userData')}`,
    ],
    env,
    timeout: 60_000,
  });
  page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  await app.evaluate(({ clipboard }) => {
    // Keep tests independent of the user's clipboard without changing its contents.
    clipboard.readText = async () =>
      (globalThis as unknown as { youtubeClipboardText?: string }).youtubeClipboardText ?? '';
  });
});

test.afterAll(async () => {
  await app.close();
  fs.rmSync(workDir, { recursive: true, force: true });
});

test('기본은 꺼져 있어 플레이어가 없고 설정으로 안내한다', async () => {
  await page.getByRole('button', { name: '유튜브', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('유튜브 임베드 재생이 꺼져 있습니다');
  await expect(page.locator('iframe')).toHaveCount(0);
});

test('automatically fills a validated clipboard video URL on entry and focus without starting playback', async () => {
  await app.evaluate(() => {
    (globalThis as unknown as { youtubeClipboardText: string }).youtubeClipboardText =
      'https://youtu.be/dQw4w9WgXcQ?t=42&si=tracking';
  });
  await page.getByRole('button', { name: '설정', exact: true }).click();
  await page.getByRole('button', { name: '유튜브', exact: true }).click();
  const address = page.getByRole('textbox', { name: '유튜브 주소' });
  await expect(address).toHaveValue('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s');
  await expect(page.locator('iframe')).toHaveCount(0);
  await app.evaluate(() => {
    (globalThis as unknown as { youtubeClipboardText: string }).youtubeClipboardText =
      'https://www.youtube.com/shorts/abcdefghijk';
  });
  await address.focus();
  await expect(address).toHaveValue('https://www.youtube.com/watch?v=abcdefghijk');
  await app.evaluate(() => {
    (globalThis as unknown as { youtubeClipboardText: string }).youtubeClipboardText =
      'private unrelated clipboard text';
  });
  await page.evaluate("window.dispatchEvent(new Event('focus'))");
  await expect(address).toHaveValue('https://www.youtube.com/watch?v=abcdefghijk');
  await address.fill('my manually edited address');
  await app.evaluate(() => {
    (globalThis as unknown as { youtubeClipboardText: string }).youtubeClipboardText =
      'https://youtu.be/dQw4w9WgXcQ';
  });
  await page.evaluate("window.dispatchEvent(new Event('focus'))");
  // Await a round trip after the focus callback to ensure there was no late replacement.
  await page.evaluate(() =>
    (
      globalThis as unknown as { videoSlim: { invoke: (channel: string) => Promise<unknown> } }
    ).videoSlim.invoke('youtube:clipboardUrl'),
  );
  await expect(address).toHaveValue('my manually edited address');
  await app.evaluate(() => {
    (globalThis as unknown as { youtubeClipboardText: string }).youtubeClipboardText = '';
  });
});

test('유튜브 주소가 아니면 거부 메시지를 보여 준다', async () => {
  await page.getByRole('textbox', { name: '유튜브 주소' }).fill('https://example.com/watch?v=abc');
  await page.getByRole('button', { name: '재생 준비' }).click();
  await expect(
    page.getByRole('alert').filter({ hasText: '유튜브 영상 주소가 아닙니다' }),
  ).toBeVisible();
  await expect(page.locator('iframe')).toHaveCount(0);
});

test('유튜브 화면에서 바로 허용하면 준비한 영상이 열리고 설정도 저장된다', async () => {
  await page.route('https://www.youtube-nocookie.com/embed/**', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><html><body>Controlled player fixture</body></html>',
    }),
  );
  await page
    .getByRole('textbox', { name: '유튜브 주소' })
    .fill('https://youtu.be/dQw4w9WgXcQ?t=30');
  await page.getByRole('button', { name: '재생 준비' }).click();
  await expect(page.locator('iframe')).toHaveCount(0);
  await page.getByRole('button', { name: '유튜브 재생 허용', exact: true }).click();
  const frame = page.locator('iframe[title="유튜브 플레이어"]');
  await expect(frame).toHaveCount(1);
  await expect(frame).toHaveAttribute('src', /youtube-nocookie\.com\/embed\/dQw4w9WgXcQ\?/);
  await expect(frame).toHaveAttribute('src', /start=30/);
  await expect
    .poll(() => page.frames().some((frame) => frame.url().includes('youtube-nocookie.com/embed/')))
    .toBe(true);
  await expect(page.frameLocator('iframe').locator('body')).toContainText(
    'Controlled player fixture',
  );
  await page.getByRole('button', { name: '설정', exact: true }).click();
  await expect(page.getByRole('checkbox', { name: /유튜브 임베드 재생 허용/ })).toBeChecked();
  await page.getByRole('button', { name: '유튜브', exact: true }).click();
  await expect(page.getByRole('button', { name: '유튜브 재생 허용', exact: true })).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: '유튜브 주소' })).toHaveValue(
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=30s',
  );
  await page.getByRole('button', { name: '재생 준비' }).click();
  await expect(page.frameLocator('iframe').locator('body')).toContainText(
    'Controlled player fixture',
  );
});

test('waits for the correct frame, clamps seek, and opens only the canonical browser URL', async () => {
  const play = page.getByRole('button', { name: '재생', exact: true });
  await expect(play).toBeDisabled();
  await page.evaluate(
    `window.dispatchEvent(new MessageEvent('message',{origin:'https://www.youtube-nocookie.com',source:window,data:JSON.stringify({event:'onReady'})}))`,
  );
  await expect(play).toBeDisabled();
  const iframe = page
    .frames()
    .find((frame) => frame.url().includes('youtube-nocookie.com/embed/'))!;
  await iframe.waitForLoadState();
  expect(await iframe.evaluate(() => 'videoSlim' in globalThis)).toBe(false);
  await iframe.evaluate(
    `parent.postMessage(JSON.stringify({event:'infoDelivery',info:{currentTime:2,duration:8}}),'*')`,
  );
  await expect(play).toBeEnabled();
  await iframe.evaluate(
    `window.commands=[]; window.addEventListener('message', event => { try { window.commands.push(JSON.parse(event.data)); } catch {} });`,
  );
  await page.getByRole('button', { name: '+10초', exact: true }).click();
  await expect
    .poll(() => iframe.evaluate(() => (globalThis as unknown as { commands: unknown[] }).commands))
    .toContainEqual({ event: 'command', func: 'seekTo', args: [8, true] });
  await app.evaluate(({ shell }) => {
    shell.openExternal = async (url) => {
      (globalThis as unknown as { externalUrl: string }).externalUrl = url;
    };
  });
  await page.getByRole('button', { name: '브라우저에서 영상 열기', exact: true }).click();
  await expect
    .poll(() => app.evaluate(() => (globalThis as unknown as { externalUrl: string }).externalUrl))
    .toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=8s');
});

test('shows embed errors, reconnects, and reports unresponsive frames without endless loading', async () => {
  const iframe = page
    .frames()
    .find((frame) => frame.url().includes('youtube-nocookie.com/embed/'))!;
  await iframe.evaluate(`parent.postMessage(JSON.stringify({event:'onError',info:153}),'*')`);
  await expect(page.getByRole('alert').filter({ hasText: '153' })).toBeVisible();
  await expect(page.getByRole('button', { name: '재생', exact: true })).toBeDisabled();
  await page.clock.install();
  await page.getByRole('button', { name: '다시 연결', exact: true }).click();
  await page.clock.fastForward(21000);
  await expect(page.getByRole('alert').filter({ hasText: '응답하지 않습니다' })).toBeVisible();
  await page.getByRole('button', { name: '플레이어 닫기', exact: true }).click();
  await expect(page.locator('iframe')).toHaveCount(0);
});

test('ignores a clipboard result that arrives after the user edits the address', async () => {
  await page.getByRole('button', { name: '설정', exact: true }).click();
  await app.evaluate(({ clipboard }) => {
    clipboard.readText = () =>
      new Promise<string>((resolve) => {
        (globalThis as unknown as { completeClipboard: () => void }).completeClipboard = () =>
          resolve('https://www.youtube.com/watch?v=abcdefghijk');
      });
  });
  await page.getByRole('button', { name: '유튜브', exact: true }).click();
  await expect
    .poll(() =>
      app.evaluate(
        () => typeof (globalThis as unknown as { completeClipboard?: unknown }).completeClipboard,
      ),
    )
    .toBe('function');
  const address = page.getByRole('textbox', { name: '유튜브 주소' });
  await address.fill('https://youtu.be/dQw4w9WgXcQ?t=9');
  await app.evaluate(() =>
    (globalThis as unknown as { completeClipboard: () => void }).completeClipboard(),
  );
  await expect(address).toHaveValue('https://youtu.be/dQw4w9WgXcQ?t=9');
});
