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
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'vslim-visualizer-'));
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

test('shows a wide canvas below EQ and measures actual audio, not an invented animation', async () => {
  await page.evaluate(
    `(()=>{window.__visualContexts=[]; const Base=window.AudioContext; window.AudioContext=class extends Base{constructor(...args){super(...args);window.__visualContexts.push(this);}};})()`,
  );
  await page
    .getByRole('navigation', { name: '주 메뉴' })
    .getByRole('button', { name: '뮤직', exact: true })
    .click();
  await page.getByRole('tab', { name: '음악 파일', exact: true }).click();
  await page.getByRole('button', { name: '음악 파일 열기', exact: true }).click();
  const tools = await page.evaluate(() =>
    (globalThis as unknown as { videoSlim: VideoSlimApi }).videoSlim.invoke('tools:recheck'),
  );
  expect(tools.ready).toBe(true);
  await page.getByRole('button', { name: '재생', exact: true }).click();
  const panel = page.getByRole('region', { name: '음악 시각화' });
  await panel.scrollIntoViewIfNeeded();
  const canvas = panel.getByRole('img', { name: '실시간 음악 스펙트럼과 파형' });
  await expect
    .poll(() =>
      panel.getByLabel('시각화 출력 레벨').evaluate((node: { value: number }) => node.value),
    )
    .toBeGreaterThan(0.01);
  const peak = Number(await panel.getByLabel('시각화 주요 주파수').getAttribute('data-hz'));
  expect(peak).toBeGreaterThan(400);
  expect(peak).toBeLessThan(480);
  const size = await canvas.boundingBox();
  expect(size?.width).toBeGreaterThan(650);
  expect(size?.height).toBeGreaterThan(300);
  const order = await panel.evaluate(
    (node: { previousElementSibling: { textContent: string | null } | null }) =>
      node.previousElementSibling?.textContent?.includes('10밴드') ?? false,
  );
  expect(order).toBe(true);
  await panel.screenshot({ path: 'scratchpad/music-visualizer-spectrum.png' });
});

test('switches visual styles, colours and size without restarting audio or allocating a new graph', async () => {
  const panel = page.getByRole('region', { name: '음악 시각화' });
  await panel.scrollIntoViewIfNeeded();
  const audio = page.locator('audio'),
    src = await audio.getAttribute('src');
  await panel.getByRole('tab', { name: '오로라', exact: true }).click();
  await panel.getByRole('combobox', { name: '시각화 색상' }).selectOption('ember');
  await panel.getByRole('button', { name: '크게 보기', exact: true }).click();
  await expect
    .poll(async () => (await panel.locator('canvas').boundingBox())?.height ?? 0)
    .toBeGreaterThan(500);
  await panel.screenshot({ path: 'scratchpad/music-visualizer-aurora.png' });
  await panel.getByRole('tab', { name: '파형', exact: true }).click();
  await expect(panel.getByRole('tab', { name: '파형', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  expect(await audio.getAttribute('src')).toBe(src);
  expect(await audio.evaluate((node: { paused: boolean }) => node.paused)).toBe(false);
  expect(await page.evaluate('window.__visualContexts.length')).toBe(1);
  await panel.getByRole('button', { name: '기본 크기', exact: true }).click();
});

test('rests when paused, switched off or outside the viewport and closes the graph on leaving', async () => {
  const panel = page.getByRole('region', { name: '음악 시각화' }),
    canvas = panel.locator('canvas');
  await page.getByRole('button', { name: '일시정지', exact: true }).click();
  await panel.scrollIntoViewIfNeeded();
  await expect
    .poll(() =>
      panel.getByLabel('시각화 출력 레벨').evaluate((node: { value: number }) => node.value),
    )
    .toBe(0);
  let frames = await canvas.getAttribute('data-frames');
  await page.waitForTimeout(350);
  expect(Number(await canvas.getAttribute('data-frames')) - Number(frames)).toBeLessThanOrEqual(2);
  await page.getByRole('button', { name: '재생', exact: true }).click();
  await panel.scrollIntoViewIfNeeded();
  await expect
    .poll(() =>
      panel.getByLabel('시각화 출력 레벨').evaluate((node: { value: number }) => node.value),
    )
    .toBeGreaterThan(0.01);
  await panel.getByRole('button', { name: '시각화 끄기', exact: true }).click();
  await expect
    .poll(() =>
      panel.getByLabel('시각화 출력 레벨').evaluate((node: { value: number }) => node.value),
    )
    .toBe(0);
  frames = await canvas.getAttribute('data-frames');
  await page.waitForTimeout(350);
  expect(Number(await canvas.getAttribute('data-frames')) - Number(frames)).toBeLessThanOrEqual(2);
  expect(await page.locator('audio').evaluate((node: { paused: boolean }) => node.paused)).toBe(
    false,
  );
  await panel.getByRole('button', { name: '시각화 켜기', exact: true }).click();
  await expect
    .poll(() =>
      panel.getByLabel('시각화 출력 레벨').evaluate((node: { value: number }) => node.value),
    )
    .toBeGreaterThan(0.01);
  await page.locator('#workspace-content').evaluate((node: { scrollTop: number }) => {
    node.scrollTop = 0;
  });
  await expect
    .poll(() =>
      panel.getByLabel('시각화 출력 레벨').evaluate((node: { value: number }) => node.value),
    )
    .toBe(0);
  frames = await canvas.getAttribute('data-frames');
  await page.waitForTimeout(350);
  expect(Number(await canvas.getAttribute('data-frames')) - Number(frames)).toBeLessThanOrEqual(2);
  await page
    .getByRole('navigation', { name: '주 메뉴' })
    .getByRole('button', { name: '라이브러리', exact: true })
    .click();
  await expect
    .poll(() => page.evaluate('window.__visualContexts.every(context=>context.state==="closed")'))
    .toBe(true);
});
