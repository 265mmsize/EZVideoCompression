import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { _electron as electron, test, expect } from '@playwright/test';

test('edits an actual decoded waveform, previews, exports and preserves the original', async () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'audio-editor-gui-'));
  const input = path.join(work, 'original.wav'),
    output = path.join(work, 'result.wav');
  const bin = path.resolve('resources/binaries/win32-x64');
  execFileSync(
    path.join(bin, 'ffmpeg.exe'),
    [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:sample_rate=48000:duration=8',
      '-c:a',
      'pcm_s16le',
      input,
    ],
    { windowsHide: true },
  );
  const hash = () => crypto.createHash('sha256').update(fs.readFileSync(input)).digest('hex');
  const original = hash();
  const packaged = process.env.VIDEOSLIM_PACKAGED_EXE;
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PATH: packaged
      ? [
          path.join(process.env.SystemRoot ?? 'C:/Windows', 'System32'),
          process.env.SystemRoot,
        ].join(path.delimiter)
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
      '--user-data-dir=' + path.join(work, 'profile'),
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
    await app.evaluate(
      ({ dialog, BrowserWindow }, files) => {
        BrowserWindow.getAllWindows()[0]?.webContents.setAudioMuted(true);
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [files.input] });
        dialog.showSaveDialog = async () => ({ canceled: false, filePath: files.output });
      },
      { input, output },
    );
    const page = await app.firstWindow();
    await page
      .getByRole('navigation', { name: '주 메뉴' })
      .getByRole('button', { name: '오디오 편집', exact: true })
      .click();
    await page.getByRole('button', { name: '파일 열기', exact: true }).click();
    const wave = page.getByRole('img', { name: /오디오 파형/ });
    await expect(wave.locator('path')).toHaveAttribute('d', /^M/, { timeout: 30000 });
    await page.getByLabel('시작(초)').fill('1');
    await page.getByLabel('종료(초)').fill('3');
    await page.getByRole('button', { name: '선택 구간만 남기기', exact: true }).click();
    await page.getByRole('button', { name: '확대 +', exact: true }).click();
    await expect(page.getByLabel('파형 가로 이동')).toBeEnabled();
    await page.getByRole('button', { name: '선택 구간 미리 듣기', exact: true }).click();
    await expect(
      page.getByRole('button', { name: '선택 구간 미리 듣기', exact: true }),
    ).toBeEnabled({ timeout: 30000 });
    expect(await page.getByRole('alert').allTextContents()).toEqual([]);
    await expect(page.locator('.audio-preview audio')).toHaveAttribute('src', /^vslim-media:/, {
      timeout: 30000,
    });
    await page.getByLabel('반복', { exact: true }).check();
    await page.locator('audio').evaluate(async (node: { play: () => Promise<void> }) => {
      await node.play();
    });
    await expect
      .poll(() =>
        page.locator('audio').evaluate((node: { currentTime: number }) => node.currentTime),
      )
      .toBeGreaterThan(0);
    await page.getByRole('button', { name: '새 WAV 저장', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: '저장 완료' })).toBeVisible({
      timeout: 30000,
    });
    const probe: { format: { duration: string }; streams: Array<{ codec_name: string }> } =
      JSON.parse(
        execFileSync(
          path.join(bin, 'ffprobe.exe'),
          [
            '-v',
            'error',
            '-show_entries',
            'format=duration:stream=codec_name,sample_rate,channels',
            '-of',
            'json',
            output,
          ],
          { encoding: 'utf8', windowsHide: true },
        ),
      ) as { format: { duration: string }; streams: Array<{ codec_name: string }> };
    expect(Number(probe.format.duration)).toBeCloseTo(2, 3);
    expect(probe.streams[0]?.codec_name).toBe('pcm_s16le');
    expect(hash()).toBe(original);
    // NAS listing/resolution is simulated; decoding and waveform generation remain real.
    await app.evaluate(({ ipcMain }) => {
      type Handler = (event: unknown, request?: unknown) => Promise<unknown>;
      const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })
        ._invokeHandlers;
      const localOpen = handlers.get('audioEdit:open');
      if (!localOpen) throw Error('Audio editor handler missing');
      ipcMain.removeHandler('nas:list');
      ipcMain.handle('nas:list', () => ({
        ok: true,
        data: [{ id: 'simulated', name: 'Synthetic NAS', path: '\\\\192.168.1.10\\audio' }],
      }));
      ipcMain.removeHandler('nas:directory');
      ipcMain.handle('nas:directory', () => ({
        ok: true,
        data: {
          entries: [
            {
              kind: 'file',
              name: 'original.wav',
              relativePath: 'original.wav',
              sizeBytes: 768044,
              modifiedMs: 0,
            },
          ],
          nextOffset: null,
        },
      }));
      ipcMain.removeHandler('audioEdit:nas.open');
      ipcMain.handle('audioEdit:nas.open', (event) => localOpen(event));
    });
    await page.getByRole('button', { name: 'NAS에서 열기', exact: true }).click();
    const picker = page.getByRole('dialog', { name: 'NAS에서 오디오 열기' });
    await picker.getByRole('button', { name: /original.wav/ }).dblclick();
    await expect(picker).toHaveCount(0);
    await expect(wave.locator('path')).toHaveAttribute('d', /^M/, { timeout: 30000 });
    await expect(page.getByRole('alert')).toHaveCount(0);
    await page.evaluate("document.documentElement.dataset.theme = 'light'");
    await expect(wave).toBeVisible();
    await page.setViewportSize({ width: 820, height: 760 });
    expect(await page.evaluate('document.documentElement.scrollWidth <= window.innerWidth')).toBe(
      true,
    );
    await page
      .getByRole('navigation', { name: '주 메뉴' })
      .getByRole('button', { name: '뮤직', exact: true })
      .click();
    await expect(page.locator('.audio-editor')).toHaveCount(0);
  } catch (error) {
    for (const file of fs.readdirSync(path.join(work, 'profile'), { recursive: true })) {
      if (String(file).endsWith('app.log'))
        console.log(
          fs.readFileSync(path.join(work, 'profile', String(file)), 'utf8').slice(-12000),
        );
    }
    throw error;
  } finally {
    await app.close();
    fs.rmSync(work, { recursive: true, force: true });
  }
});
