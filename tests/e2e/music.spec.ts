import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test';
import type { VideoSlimApi } from '../../src/shared/contracts/ipc';

let app: ElectronApplication,
  page: Page,
  work = '';
let files: string[] = [],
  hashes: string[] = [];
const hash = (file: string): string =>
  crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
test.beforeAll(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'vslim-music-'));
  files = [path.join(work, '첫 음악.wav'), path.join(work, '다음 음악.wav')];
  execFileSync(process.env['FFMPEG_PATH'] ?? 'ffmpeg', [
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=440:sample_rate=48000:duration=20',
    '-c:a',
    'pcm_s16le',
    files[0] ?? '',
  ]);
  fs.copyFileSync(files[0] ?? '', files[1] ?? '');
  hashes = files.map(hash);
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
  await app.evaluate(
    ({ dialog, app: electronApp, session }, input) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: input.files });
      const seen = new Set<unknown>();
      electronApp.on('web-contents-created', (_event, wc) => {
        if (wc.session === session.defaultSession || seen.has(wc.session)) return;
        seen.add(wc.session);
        wc.session.protocol.handle(
          'https',
          (request) =>
            new Response(
              request.url.endsWith('/fixture.wav')
                ? Buffer.from(input.audio, 'base64')
                : `<html><title>${new URL(request.url).hostname}</title><body><h1>Music fixture</h1><audio src="https://media.example.com/fixture.wav" controls></audio></body></html>`,
              {
                headers: {
                  'Content-Type': request.url.endsWith('/fixture.wav') ? 'audio/wav' : 'text/html',
                },
              },
            ),
        );
      });
    },
    { files, audio: fs.readFileSync(files[0] ?? '').toString('base64') },
  );
});
test.afterAll(async () => {
  await app.close();
  expect(files.map(hash)).toEqual(hashes);
  if (work) fs.rmSync(work, { recursive: true, force: true });
});

test('replaces the video YouTube menu with music modes and opens YouTube Music only on request', async () => {
  const nav = page.getByRole('navigation', { name: '주 메뉴' });
  await expect(nav.getByRole('button', { name: '유튜브', exact: true })).toHaveCount(0);
  await nav.getByRole('button', { name: '뮤직', exact: true }).click();
  await expect(page.getByRole('tablist', { name: '뮤직 모드' }).getByRole('tab')).toHaveCount(3);
  await expect(page.getByRole('tab', { name: 'YouTube Music', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByLabel('현재 웹 주소')).toHaveCount(0);
  await page.getByRole('button', { name: 'YouTube Music', exact: true }).click();
  await expect(page.getByLabel('현재 웹 주소')).toContainText('https://music.youtube.com/');
});

test('plays original audio files through Web Audio, changes speed and applies ten-band EQ', async () => {
  await page.getByRole('tab', { name: '음악 파일', exact: true }).click();
  await page.getByRole('button', { name: '음악 파일 열기', exact: true }).click();
  await expect(page.getByRole('list', { name: '음악 목록' }).getByRole('listitem')).toHaveCount(2);
  const audio = page.getByLabel('음악 재생 컨트롤');
  await expect(audio).toHaveAttribute('src', /^vslim-media:\/\/file\/[0-9a-f]{32}$/);
  await page.getByRole('button', { name: '재생', exact: true }).click();
  await expect
    .poll(() => audio.evaluate((element: { currentTime: number }) => element.currentTime))
    .toBeGreaterThan(0);
  await expect
    .poll(() => page.getByLabel('음악 출력 레벨').getAttribute('value').then(Number))
    .toBeGreaterThan(0);
  await page.getByRole('combobox', { name: '음악 재생 속도' }).selectOption('1.5');
  expect(await audio.evaluate((element: { playbackRate: number }) => element.playbackRate)).toBe(
    1.5,
  );
  await page.getByText('10밴드 이퀄라이저', { exact: true }).click();
  await page.getByRole('combobox', { name: '음악 이퀄라이저 프리셋' }).selectOption('저음강조');
  await expect(page.getByRole('slider', { name: '음악 EQ 31 Hz', exact: true })).toHaveValue('6');
  fs.mkdirSync(path.resolve('scratchpad/design-review'), { recursive: true });
  await page.screenshot({ path: path.resolve('scratchpad/design-review/music-player-1.35.0.png') });
  await page.getByRole('button', { name: '일시정지', exact: true }).click();
  expect(await audio.evaluate((element: { paused: boolean }) => element.paused)).toBe(true);
});

test('loops A-B and advances the actual playlist at end of media', async () => {
  const audio = page.getByLabel('음악 재생 컨트롤');
  await audio.evaluate((element: { currentTime: number }) => {
    element.currentTime = 2;
  });
  await page.getByRole('button', { name: '구간 시작 A', exact: true }).click();
  await audio.evaluate((element: { currentTime: number }) => {
    element.currentTime = 4;
  });
  await page.getByRole('button', { name: '구간 종료 B', exact: true }).click();
  await page.getByRole('button', { name: '재생', exact: true }).click();
  await expect
    .poll(() => audio.evaluate((element: { currentTime: number }) => element.currentTime))
    .toBeLessThan(4);
  await page.getByRole('button', { name: '구간 반복 해제', exact: true }).click();
  await audio.evaluate((element: { currentTime: number; duration: number }) => {
    element.currentTime = element.duration - 0.15;
  });
  await expect(page.getByRole('heading', { name: '다음 음악.wav', exact: true })).toBeVisible();
  await expect
    .poll(() => audio.evaluate((element: { currentTime: number }) => element.currentTime))
    .toBeGreaterThan(0);
});

test('opens selected audio with the native engine and preserves the source files', async () => {
  await page.getByRole('button', { name: '야간 청취', exact: true }).click();
  await page.getByRole('button', { name: '전용 엔진으로 열기', exact: true }).click();
  await expect
    .poll(
      () =>
        page.evaluate(() =>
          (globalThis as unknown as { videoSlim: VideoSlimApi }).videoSlim
            .invoke('player:status')
            .then((value) => value.playedAudioBuffers),
        ),
      { timeout: 25000 },
    )
    .toBeGreaterThan(0);
  const status = await page.evaluate(() =>
    (globalThis as unknown as { videoSlim: VideoSlimApi }).videoSlim.invoke('player:status'),
  );
  expect(status.fileName).toBe('다음 음악.wav');
  const updated = await page.evaluate(() =>
    (globalThis as unknown as { videoSlim: VideoSlimApi }).videoSlim.invoke('player:dsp', {
      enabled: true,
      voice: true,
      normalize: true,
      limiter: true,
      spatial: true,
      voiceAmount: 80,
      spatialAmount: 60,
      ceilingDb: -6,
    }),
  );
  expect(updated.processId).toBe(status.processId);
  expect(updated.state).toBe('Playing');
  await page.evaluate(() =>
    (globalThis as unknown as { videoSlim: VideoSlimApi }).videoSlim.invoke('player:close'),
  );
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.focus());
  expect(files.map(hash)).toEqual(hashes);
});

test('opens an online radio stream, accepts a custom HTTPS station and closes it when leaving', async () => {
  await page.getByRole('tab', { name: '온라인 라디오', exact: true }).click();
  await page.getByRole('button', { name: 'SomaFM Groove Salad', exact: true }).click();
  await expect(page.getByLabel('현재 웹 주소')).toContainText(
    'ice5.somafm.com/groovesalad-128-mp3',
  );
  await app.evaluate(async ({ webContents, BrowserWindow }) => {
    const wc = webContents
      .getAllWebContents()
      .find(
        (value) => !BrowserWindow.getAllWindows().some((win) => win.webContents.id === value.id),
      );
    await wc?.executeJavaScript("document.querySelector('audio').play()", true);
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
        return wc?.executeJavaScript("document.querySelector('audio').currentTime");
      }),
    )
    .toBeGreaterThan(0);
  await page.getByRole('button', { name: '메뉴 펼치기', exact: true }).click();
  await page.getByRole('textbox', { name: '사이트 주소' }).fill('https://radio.example.com/listen');
  await page.getByRole('button', { name: '이동', exact: true }).click();
  await expect(page.getByLabel('현재 웹 주소')).toContainText('radio.example.com/listen');
  await page.getByRole('tab', { name: '음악 파일', exact: true }).click();
  await expect
    .poll(() =>
      app.evaluate(
        ({ webContents, BrowserWindow }) =>
          webContents
            .getAllWebContents()
            .filter(
              (wc) => !BrowserWindow.getAllWindows().some((win) => win.webContents.id === wc.id),
            ).length,
      ),
    )
    .toBe(0);
  await expect(page.getByRole('list', { name: '음악 목록' }).getByRole('listitem')).toHaveCount(2);
});

test('opens NAS music with isolated browsing state and plays the selected audio', async () => {
  await page
    .getByRole('navigation', { name: '주 메뉴' })
    .getByRole('button', { name: '뮤직', exact: true })
    .click();
  await page.getByRole('tab', { name: '음악 파일', exact: true }).click();
  const tracks = await page.evaluate(() =>
    (globalThis as unknown as { videoSlim: VideoSlimApi }).videoSlim.invoke('music:pick'),
  );
  if (!tracks?.length) throw Error('Missing fixture music');
  await app.evaluate(
    ({ ipcMain }, tracks) => {
      const reply = (channel: string, value: unknown) => {
        ipcMain.removeHandler(channel);
        ipcMain.handle(channel, () => ({ ok: true, data: value }));
      };
      reply('nas:list', [{ id: 'music-test', name: 'Music NAS', path: '\\\\192.168.1.10\\music' }]);
      reply('nas:directory', {
        entries: [
          { name: '앨범', relativePath: '앨범', kind: 'folder' },
          { name: 'NAS 음악.wav', relativePath: '앨범\\NAS 음악.wav', kind: 'file' },
          { name: 'movie.mkv', relativePath: 'movie.mkv', kind: 'video' },
          { name: 'secret.txt', relativePath: 'secret.txt', kind: 'file' },
        ],
        nextOffset: null,
      });
      reply(
        'music:nas',
        tracks.map((t) => ({ ...t, name: 'NAS 음악.wav' })),
      );
    },
    [tracks[0]],
  );
  await page.getByRole('button', { name: 'NAS에서 음악 열기', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'NAS에서 음악 열기' });
  await expect(
    dialog.getByRole('button', { name: '재생 · NAS 음악.wav', exact: true }),
  ).toBeVisible();
  await expect(dialog.getByText('movie.mkv', { exact: true })).toHaveCount(0);
  await expect(dialog.getByText('secret.txt', { exact: true })).toHaveCount(0);
  await dialog.getByRole('button', { name: '폴더 · 앨범', exact: true }).dblclick();
  await expect(dialog.getByLabel('현재 NAS 폴더')).toHaveText('앨범');
  await dialog.getByRole('button', { name: '재생 · NAS 음악.wav', exact: true }).click();
  await dialog.getByRole('button', { name: '선택한 음악 열기', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'NAS 음악.wav', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '재생', exact: true }).click();
  await expect
    .poll(() => page.locator('audio').evaluate((a: { currentTime: number }) => a.currentTime))
    .toBeGreaterThan(0);
  await page.getByRole('button', { name: 'NAS에서 음악 열기', exact: true }).click();
  await expect(dialog.getByLabel('현재 NAS 폴더')).toHaveText('앨범');
  await dialog.getByRole('button', { name: '닫기', exact: true }).click();
  await expect(dialog).toHaveCount(0);
});

test('plays a direct radio stream through the real DSP audio graph and closes playback on leaving', async () => {
  await app.evaluate(
    ({ session }, audio) => {
      session.defaultSession.protocol.handle(
        'https',
        () =>
          new Response(Buffer.from(audio, 'base64'), {
            headers: { 'Content-Type': 'audio/wav', 'Access-Control-Allow-Origin': '*' },
          }),
      );
    },
    fs.readFileSync(files[0] ?? '').toString('base64'),
  );
  await page.getByRole('tab', { name: '온라인 라디오', exact: true }).click();
  const radio = page.getByRole('region', { name: 'DSP 라디오' });
  await radio.getByRole('button', { name: 'Groove Salad · 앱에서 듣기' }).click();
  await expect
    .poll(() =>
      radio.locator('audio').evaluate((element: { currentTime: number }) => element.currentTime),
    )
    .toBeGreaterThan(0);
  await expect
    .poll(() =>
      radio.getByLabel('라디오 출력 레벨').evaluate((element: { value: number }) => element.value),
    )
    .toBeGreaterThan(0.001);
  await radio.getByText('라디오 음향 효과', { exact: true }).click();
  await radio.getByRole('button', { name: '야간 청취', exact: true }).click();
  await expect(radio.getByRole('checkbox', { name: '자체 DSP 사용' })).toBeChecked();
  await expect
    .poll(() =>
      radio.getByLabel('라디오 출력 레벨').evaluate((element: { value: number }) => element.value),
    )
    .toBeGreaterThan(0.001);
  await page.getByRole('tab', { name: '음악 파일', exact: true }).click();
  await expect(page.getByLabel('DSP 라디오 재생')).toHaveCount(0);
  await app.evaluate(({ session }) => session.defaultSession.protocol.unhandle('https'));
});
