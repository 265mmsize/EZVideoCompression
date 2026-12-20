import type { VideoSlimApi } from '../../src/shared/contracts/ipc';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { _electron as electron, expect, test } from '@playwright/test';

test('captures a synthetic region, cancels safely, persists pins/edits and exports without touching originals', async () => {
  test.setTimeout(120000);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capture-workspace-')),
    bin = path.resolve('resources/binaries/win32-x64'),
    input = path.join(dir, 'fixture.png'),
    profile = path.join(dir, 'profile'),
    output = path.join(dir, 'output');
  fs.mkdirSync(output);
  execFileSync(
    path.join(bin, 'ffmpeg.exe'),
    ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=400x300:rate=1', '-frames:v', '1', input],
    { windowsHide: true },
  );
  const hash = () => crypto.createHash('sha256').update(fs.readFileSync(input)).digest('hex'),
    originalHash = hash();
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
  let app = await electron.launch({
    ...(packaged ? { executablePath: packaged } : {}),
    args: [...(packaged ? [] : [path.resolve('out/main/index.js')]), '--user-data-dir=' + profile],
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
      ({ desktopCapturer, nativeImage, screen, dialog }, args) => {
        desktopCapturer.getSources = async () => [
          {
            id: 'screen:0:0',
            display_id: String(screen.getPrimaryDisplay().id),
            name: 'Synthetic fixture',
            thumbnail: nativeImage.createFromPath(args.input),
            appIcon: nativeImage.createEmpty(),
          },
        ];
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [args.output] });
      },
      { input, output },
    );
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
    await page.getByRole('button', { name: '화면 캡처', exact: true }).click();
    await page.getByLabel('캡처 방식').selectOption('rectangle');
    await page.getByRole('option', { name: 'Synthetic fixture' }).click();
    const overlayPromise = app.waitForEvent('window');
    await page.getByRole('button', { name: '캡처', exact: true }).click();
    const overlay = await overlayPromise;
    await overlay.waitForLoadState();
    const box = await overlay.locator('#view').boundingBox();
    if (!box) throw Error('overlay missing');
    await overlay.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.2);
    await overlay.mouse.down();
    await overlay.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.6);
    await overlay.mouse.up();
    try {
      await overlay.keyboard.press('Enter');
    } catch (error) {
      if (!overlay.isClosed()) throw error;
    }
    await expect(page.getByTestId('editor-info')).toContainText('200×120');
    const capture = await page.evaluate(async () => {
      const w = await (globalThis as unknown as { videoSlim: VideoSlimApi }).videoSlim.invoke(
        'capture:workspace',
        { action: 'list' },
      );
      return w.entries[0]!;
    });
    expect(capture.width).toBe(200);
    expect(capture.height).toBe(120);
    expect(capture.path.startsWith(profile)).toBe(true);
    await page.getByRole('button', { name: '화면 캡처', exact: true }).click();
    await page.getByLabel('캡처 방식').selectOption('rectangle');
    await page.getByRole('option', { name: 'Synthetic fixture' }).click();
    const next = app.waitForEvent('window');
    await page.getByRole('button', { name: '캡처', exact: true }).click();
    const cancel = await next;
    await cancel.waitForLoadState();
    await cancel.locator('#view').waitFor();
    try {
      await cancel.keyboard.press('Escape');
    } catch (error) {
      if (!cancel.isClosed()) throw error;
    }
    await expect(page.getByRole('button', { name: '캡처', exact: true })).toBeEnabled();
    await page.getByRole('button', { name: '닫기', exact: true }).click();
    expect(
      await page.evaluate(
        async () =>
          (
            await (globalThis as unknown as { videoSlim: VideoSlimApi }).videoSlim.invoke(
              'capture:workspace',
              { action: 'list' },
            )
          ).entries.length,
      ),
    ).toBe(1);
    await page.evaluate(async (id) => {
      await (globalThis as unknown as { videoSlim: VideoSlimApi }).videoSlim.invoke(
        'capture:workspace',
        { action: 'pin', id, pinned: true },
      );
    }, capture.id);
    await page.getByRole('button', { name: '↻ 90°', exact: true }).click();
    await page.waitForTimeout(700);
    await page.getByRole('button', { name: '최근 캡처 · 설정', exact: true }).click();
    await page.getByRole('button', { name: '캡처 설정', exact: true }).click();
    fs.mkdirSync('scratchpad/image-validation', { recursive: true });
    await page.screenshot({ path: 'scratchpad/image-validation/capture-settings.png' });
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: '최근 캡처와 설정' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: '최근 캡처 · 설정', exact: true })).toBeFocused();
    await page.getByRole('button', { name: '최근 캡처 · 설정', exact: true }).click();
    await page.getByRole('button', { name: '전체 선택', exact: true }).click();
    await page.getByRole('button', { name: /선택 저장/ }).click();
    await expect(page.getByText('저장됨', { exact: true })).toBeVisible();
    expect(fs.readdirSync(output).filter((f) => f.endsWith('.png'))).toHaveLength(1);
    const file = path.join(output, fs.readdirSync(output)[0]!);
    const dimensions: unknown = JSON.parse(
      execFileSync(
        path.join(bin, 'ffprobe.exe'),
        ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'json', file],
        { encoding: 'utf8', windowsHide: true },
      ),
    );
    expect(dimensions).toMatchObject({ streams: [{ width: 120, height: 200 }] });
    await app.close();
    app = await electron.launch({
      ...(packaged ? { executablePath: packaged } : {}),
      args: [
        ...(packaged ? [] : [path.resolve('out/main/index.js')]),
        '--user-data-dir=' + profile,
      ],
      env: Object.fromEntries(
        Object.entries(env).filter(
          (entry): entry is [string, string] => typeof entry[1] === 'string',
        ),
      ),
      timeout: 60000,
    });
    const reopened = await app.firstWindow();
    await reopened.waitForLoadState();
    const state = await reopened.evaluate(() =>
      (globalThis as unknown as { videoSlim: VideoSlimApi }).videoSlim.invoke('capture:workspace', {
        action: 'list',
      }),
    );
    expect(state.entries[0]).toMatchObject({
      id: capture.id,
      pinned: true,
      saved: true,
      ops: { rotate: 90 },
    });
    await reopened.evaluate(async (id) => {
      await (globalThis as unknown as { videoSlim: VideoSlimApi }).videoSlim.invoke(
        'capture:workspace',
        { action: 'remove', ids: [id] },
      );
    }, capture.id);
    expect(fs.existsSync(capture.path)).toBe(false);
    expect(fs.existsSync(file)).toBe(true);
    expect(hash()).toBe(originalHash);
  } finally {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
