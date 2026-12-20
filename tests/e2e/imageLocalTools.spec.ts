import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { _electron as electron, expect, test } from '@playwright/test';
import type { VideoSlimApi } from '../../src/shared/contracts/ipc';
import { DEFAULT_OPS } from '../../src/main/services/image/ImageEditService';

test('local OCR, empty face detection, rendered clipboard image and print dialog path', async () => {
  test.skip(process.platform !== 'win32', 'Windows local APIs');
  test.setTimeout(90000);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'image-local-')),
    bin = path.resolve('resources/binaries/win32-x64'),
    input = path.join(dir, 'text.png');
  const font = path
    .join(process.env.SystemRoot ?? 'C:\\Windows', 'Fonts', 'arial.ttf')
    .replaceAll('\\', '/')
    .replace(':', '\\:');
  execFileSync(
    path.join(bin, 'ffmpeg.exe'),
    [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=white:s=800x200',
      '-vf',
      `drawtext=fontfile='${font}':text='HELLO IMAGE 123':fontcolor=black:fontsize=45:x=20:y=60`,
      '-frames:v',
      '1',
      input,
    ],
    { windowsHide: true },
  );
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
      '--user-data-dir=' + path.join(dir, 'profile'),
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
    await app.evaluate(({ app, clipboard }) => {
      clipboard.write = async (items) => {
        const item = items[0];
        if (!item) throw Error('empty clipboard');
        const blob = await item.getType('image/png');
        (globalThis as unknown as { clipboardBytes: number }).clipboardBytes = blob.size;
      };
      app.on('browser-window-created', (_event, win) => {
        win.webContents.print = (_options, done) => {
          (globalThis as unknown as { printRequested: boolean }).printRequested = true;
          done?.(true, '');
        };
      });
    });
    const page = await app.firstWindow();
    await page.waitForLoadState();
    await expect
      .poll(
        () =>
          page.evaluate(
            async () =>
              (
                await (globalThis as unknown as { videoSlim: VideoSlimApi }).videoSlim.invoke(
                  'tools:status',
                )
              ).ready,
          ),
        { timeout: 20000 },
      )
      .toBe(true);
    const invoke = async (action: 'ocr' | 'faces' | 'copy' | 'printImage') =>
      page.evaluate(
        async (args) =>
          (globalThis as unknown as { videoSlim: VideoSlimApi }).videoSlim.invoke(
            'capture:workspace',
            { action: args.action, path: args.input, ops: args.ops },
          ),
        { action, input, ops: DEFAULT_OPS },
      );
    expect((await invoke('ocr')).text).toBe('HELLO IMAGE 123');
    expect((await invoke('faces')).faces).toEqual([]);
    await invoke('copy');
    expect(
      await app.evaluate(
        () => (globalThis as unknown as { clipboardBytes: number }).clipboardBytes,
      ),
    ).toBeGreaterThan(100);
    await invoke('printImage');
    expect(
      await app.evaluate(
        () => (globalThis as unknown as { printRequested: boolean }).printRequested,
      ),
    ).toBe(true);
    const temp = path.join(dir, 'profile', 'capture-workspace');
    expect(fs.readdirSync(temp).filter((f) => f.startsWith('output-'))).toEqual([]);
  } finally {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
