import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { _electron as electron, expect, test } from '@playwright/test';

test('draws editable shapes and text, exports actual pixels and preserves source through crop/rotate', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'image-annotations-')),
    bin = path.resolve('resources/binaries/win32-x64'),
    input = path.join(root, 'source.png');
  execFileSync(
    path.join(bin, 'ffmpeg.exe'),
    ['-v', 'error', '-f', 'lavfi', '-i', 'color=white:s=400x300', '-frames:v', '1', input],
    { windowsHide: true },
  );
  const hash = () => crypto.createHash('sha256').update(fs.readFileSync(input)).digest('hex'),
    before = hash();
  const packaged = process.env.VIDEOSLIM_PACKAGED_EXE;
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PATH: packaged
      ? [path.join(process.env.SystemRoot ?? 'C:/Windows', 'System32'), process.env.SystemRoot]
          .filter(Boolean)
          .join(path.delimiter)
      : `${bin};${process.env.PATH}`,
    NODE_ENV: 'test',
  };
  delete env.FFMPEG_PATH;
  delete env.FFPROBE_PATH;
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({
    ...(packaged ? { executablePath: packaged } : {}),
    args: [
      ...(packaged ? [] : [path.resolve('out/main/index.js')]),
      '--user-data-dir=' + path.join(root, 'profile'),
    ],
    env: Object.fromEntries(
      Object.entries(env).filter(
        (entry): entry is [string, string] => typeof entry[1] === 'string',
      ),
    ),
    timeout: 60000,
  });
  try {
    if (packaged) expect(await app.evaluate(({ app }) => app.isPackaged)).toBe(true);
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
    }, input);
    await app.evaluate(({ ipcMain }) => {
      type Handler = (event: unknown, request: unknown) => Promise<unknown>;
      const map = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })._invokeHandlers;
      const handler = map.get('image:export');
      if (!handler) throw Error('missing handler');
      ipcMain.removeHandler('image:export');
      ipcMain.handle('image:export', async (event, request) => {
        const result = await handler(event, request);
        (globalThis as unknown as { imageExportDebug: unknown }).imageExportDebug = result;
        return result;
      });
    });
    const page = await app.firstWindow();
    page.setDefaultTimeout(15000);
    await expect
      .poll(
        () =>
          page.evaluate(
            async () =>
              (
                await (
                  globalThis as unknown as {
                    videoSlim: import('../../src/shared/contracts/ipc').VideoSlimApi;
                  }
                ).videoSlim.invoke('tools:status')
              ).ready,
          ),
        { timeout: 20000 },
      )
      .toBe(true);
    await page
      .getByRole('navigation', { name: '주 메뉴' })
      .getByRole('button', { name: '이미지 편집', exact: true })
      .click();
    await page.getByRole('button', { name: '이미지 열기', exact: true }).click();
    const canvas = page.getByRole('img', { name: '이미지 주석 편집 캔버스' });
    await expect(canvas).toBeVisible();
    await expect(page.getByTestId('editor-preview')).toHaveAttribute('src', /^vslim-media:/);
    await page.getByLabel('그리기 도구', { exact: true }).selectOption('rectangle');
    await page.getByLabel('채우기', { exact: true }).check();
    await page.getByLabel('주석 채우기 색').fill('#00ff00');
    const box = await canvas.boundingBox();
    if (!box) throw Error('canvas missing');
    await page.mouse.move(box.x + 20, box.y + 20);
    await page.mouse.down();
    await page.mouse.move(box.x + 120, box.y + 80, { steps: 4 });
    await page.mouse.up();
    await expect(page.getByText(/1\/200개 주석/)).toBeVisible();
    await page.getByLabel('그리기 도구', { exact: true }).selectOption('text');
    await page.getByLabel('주석 텍스트', { exact: true }).fill('한글 Hello <script>');
    await canvas.click({ position: { x: 150, y: 140 } });
    await expect(page.getByText(/2\/200개 주석/)).toBeVisible();
    fs.mkdirSync('scratchpad/image-validation', { recursive: true });
    await page.screenshot({ path: 'scratchpad/image-validation/image-editor.png' });
    await page.getByRole('button', { name: '실행 취소', exact: true }).click();
    await expect(page.getByText(/1\/200개 주석/)).toBeVisible();
    await page.getByLabel('저장 형식').selectOption('png');
    await page.getByRole('button', { name: '같은 폴더에 저장', exact: true }).click();
    await expect
      .poll(
        () =>
          app.evaluate(
            () => (globalThis as unknown as { imageExportDebug: unknown }).imageExportDebug,
          ),
        { timeout: 35000 },
      )
      .not.toBeUndefined();
    const debug = await app.evaluate(
      () => (globalThis as unknown as { imageExportDebug: unknown }).imageExportDebug,
    );
    expect(debug, JSON.stringify(debug)).toMatchObject({ ok: true });
    await expect(page.getByTestId('export-result')).toContainText('저장됨');
    const output = path.join(root, 'source-edit.png');
    expect(fs.existsSync(output)).toBe(true);
    const pixel = execFileSync(
      path.join(bin, 'ffmpeg.exe'),
      [
        '-v',
        'error',
        '-i',
        output,
        '-vf',
        'crop=1:1:50:40',
        '-frames:v',
        '1',
        '-pix_fmt',
        'rgb24',
        '-f',
        'rawvideo',
        '-',
      ],
      { windowsHide: true },
    );
    expect(pixel[1]).toBeGreaterThan(245);
    expect(pixel[0]).toBeLessThan(10);
    expect(hash()).toBe(before);
    await page.getByRole('button', { name: '↻ 90°', exact: true }).click();
    await page.getByRole('button', { name: '같은 폴더에 저장', exact: true }).click();
    await expect(page.getByTestId('export-result')).toContainText('(2)', { timeout: 30000 });
    const rotated = path.join(root, 'source-edit (2).png');
    const p = execFileSync(
      path.join(bin, 'ffmpeg.exe'),
      [
        '-v',
        'error',
        '-i',
        rotated,
        '-vf',
        'crop=1:1:259:50',
        '-frames:v',
        '1',
        '-pix_fmt',
        'rgb24',
        '-f',
        'rawvideo',
        '-',
      ],
      { windowsHide: true },
    );
    expect(p[1]).toBeGreaterThan(245);
    expect(p[0]).toBeLessThan(10);
    expect(hash()).toBe(before);
  } finally {
    await app.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
