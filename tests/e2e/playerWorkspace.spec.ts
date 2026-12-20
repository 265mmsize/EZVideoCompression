import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test';
import { generateAll } from '../fixtures/generate';
import type { VideoSlimApi } from '../../src/shared/contracts/ipc';

let app: ElectronApplication | undefined;
let page: Page;
let work = '';
test.beforeAll(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'videoslim-player-workspace-'));
  const library = path.join(work, '영상');
  fs.mkdirSync(library);
  execFileSync(process.env['FFMPEG_PATH'] ?? 'ffmpeg', [
    '-v',
    'error',
    '-stream_loop',
    '19',
    '-i',
    generateAll()['h264_sdr.mp4'],
    '-t',
    '30',
    '-c',
    'copy',
    path.join(library, '첫 영상.mp4'),
  ]);
  fs.copyFileSync(path.join(library, '첫 영상.mp4'), path.join(library, '다음 영상.mp4'));
  fs.writeFileSync(
    path.join(library, '첫 영상.srt'),
    '1\n00:00:00,000 --> 00:00:20,000\n플레이어 전용 자막 검증\n',
    'utf8',
  );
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
  if (packaged) {
    await expect.poll(
      () => page.evaluate(() =>
        (globalThis as unknown as { videoSlim: VideoSlimApi }).videoSlim.invoke('tools:status'),
      ),
      { timeout: 30000 },
    ).toMatchObject({ ready: true, ffmpeg: { source: 'bundled' }, ffprobe: { source: 'bundled' } });
  }
  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
  }, library);
  await page
    .getByRole('navigation', { name: '주 메뉴' })
    .getByRole('button', { name: '라이브러리', exact: true })
    .click();
  await page.getByRole('button', { name: '파일 관리', exact: true }).click();
  await page.getByRole('button', { name: '폴더 등록', exact: true }).click();
  await expect(page.getByRole('listbox', { name: '미디어 항목' }).getByRole('option')).toHaveCount(
    2,
    { timeout: 60000 },
  );
  await page
    .getByRole('navigation', { name: '주 메뉴' })
    .getByRole('button', { name: '플레이어', exact: true })
    .click();
});
test.afterAll(async () => {
  await app?.close();
  if (work) fs.rmSync(work, { recursive: true, force: true });
});

test('selects a video inside the player and controls actual playback, rate and subtitles without navigating to the library', async () => {
  await page.getByRole('button', { name: '라이브러리에서 영상 선택', exact: true }).click();
  const picker = page.getByRole('dialog', { name: '라이브러리에서 영상 선택' });
  await expect(picker).toBeVisible();
  await picker.getByRole('searchbox', { name: '영상 제목 검색' }).fill('첫 영상');
  await expect(picker.getByRole('list', { name: '선택할 영상' }).getByRole('listitem')).toHaveCount(
    1,
  );
  await picker.getByRole('button').filter({ hasText: '첫 영상.mp4' }).dblclick();
  await expect(picker).toHaveCount(0);
  await expect(
    page
      .getByRole('navigation', { name: '주 메뉴' })
      .getByRole('button', { name: '플레이어', exact: true }),
  ).toHaveAttribute('aria-current', 'page');
  const viewing = page.getByRole('region', { name: '플레이어 감상 화면' });
  const video = viewing.locator('video');
  await expect(video).toHaveAttribute('src', /^vslim-media:\/\/file\//);
  await viewing.getByLabel(/영상 보기/).focus();
  await page.keyboard.press('Space');
  await expect
    .poll(() => video.evaluate((element: { paused: boolean }) => element.paused))
    .toBe(false);
  await viewing.getByRole('combobox', { name: '재생 속도', exact: true }).selectOption('1.5');
  await expect
    .poll(() => video.evaluate((element: { playbackRate: number }) => element.playbackRate))
    .toBe(1.5);
  await expect(viewing.getByText('플레이어 전용 자막 검증', { exact: true })).toBeVisible();
  await video.evaluate((element: { pause(): void }) => element.pause());
});

test('switches between the selected videos, remembers the selection across menus and returns focus after cancelling the picker', async () => {
  await page.getByRole('button', { name: '영상 선택', exact: true }).click();
  const picker = page.getByRole('dialog', { name: '라이브러리에서 영상 선택' });
  await expect(picker.getByRole('searchbox', { name: '영상 제목 검색' })).toHaveValue('첫 영상');
  await picker.getByRole('searchbox', { name: '영상 제목 검색' }).fill('');
  await expect(picker.getByRole('list', { name: '선택할 영상' }).getByRole('listitem')).toHaveCount(
    2,
  );
  await picker.getByRole('button').filter({ hasText: '다음 영상.mp4' }).dblclick();
  await page.getByRole('button', { name: '다음 영상', exact: true }).click();
  await expect(
    page
      .getByRole('complementary', { name: '감상 재생 목록' })
      .getByRole('button')
      .filter({ hasText: '첫 영상.mp4' }),
  ).toHaveAttribute('aria-current', 'true');
  const nav = page.getByRole('navigation', { name: '주 메뉴' });
  await nav.getByRole('button', { name: '설정', exact: true }).click();
  await nav.getByRole('button', { name: '플레이어', exact: true }).click();
  await expect(
    page.getByRole('region', { name: '플레이어 감상 화면' }).locator('video'),
  ).toHaveCount(1);
  await page.getByRole('button', { name: '영상 선택', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);
  await expect(page.getByRole('button', { name: '영상 선택', exact: true })).toBeFocused();
});

test('keeps DSP enabled and restores audio output when switching videos', async () => {
  await app?.evaluate(({ BrowserWindow }) => {
    for (const window of BrowserWindow.getAllWindows()) window.webContents.setAudioMuted(true);
  });
  await page.evaluate(`(() => {
    const Native = window.AudioContext;
    const analysers = new WeakMap();
    window.__videoDspStats = (video) => {
      const analyser = analysers.get(video);
      if (!analyser) return null;
      const state = analyser.context.state;
      if (state !== 'running') return { state, rms: 0 };
      const samples = new Float32Array(analyser.fftSize);
      analyser.getFloatTimeDomainData(samples);
      return { state, rms: Math.sqrt(samples.reduce((sum, sample) => sum + sample ** 2, 0) / samples.length) };
    };
    window.AudioContext = class extends Native {
      createMediaElementSource(video) {
        this.video = video;
        return super.createMediaElementSource(video);
      }
      createAnalyser() {
        const analyser = super.createAnalyser();
        if (this.video) analysers.set(this.video, analyser);
        return analyser;
      }
    };
    window.__restoreVideoDspObserver = () => {
      window.AudioContext = Native;
      delete window.__videoDspStats;
      delete window.__restoreVideoDspObserver;
    };
  })()`);
  const viewing = page.getByRole('region', { name: '플레이어 감상 화면' });
  const video = viewing.locator('video');
  const readStats = (element: unknown) =>
    (globalThis as unknown as {
      __videoDspStats: (video: unknown) => { state: string; rms: number } | null;
    }).__videoDspStats(element);
  const dsp = viewing.getByRole('checkbox', { name: '자체 DSP 사용', exact: true });
  const openDsp = () => viewing.getByText('Hongs Spatial 음향 효과', { exact: true });
  const playAndCheckSignal = async () => {
    await viewing.getByLabel(/영상 보기/).focus();
    await page.keyboard.press('Space');
    await expect.poll(() => video.evaluate((element: { currentTime: number }) => element.currentTime)).toBeGreaterThan(0.25);
    await expect.poll(async () => (await video.evaluate(readStats))?.rms ?? 0).toBeGreaterThan(0.001);
  };

  try {
    await page.getByRole('button', { name: '영상 선택', exact: true }).click();
    const picker = page.getByRole('dialog', { name: '라이브러리에서 영상 선택' });
    await picker.getByRole('searchbox').fill('');
    await picker.getByRole('button').filter({ hasText: '다음 영상.mp4' }).dblclick();
    await openDsp().click();
    await viewing.getByRole('button', { name: '헤드폰 입체', exact: true }).click();
    await expect(dsp).toBeChecked();
    await playAndCheckSignal();
    const firstVideo = await video.elementHandle();
    const firstSource = await video.getAttribute('src');
    await viewing.getByRole('button', { name: '다음 영상', exact: true }).click();
    await expect(viewing).toContainText('첫 영상.mp4');
    await expect(video).toHaveAttribute('src', /^vslim-media:\/\/file\//);
    await expect.poll(() => video.getAttribute('src')).not.toBe(firstSource);
    await expect.poll(async () => (await firstVideo.evaluate(readStats))?.state).toBe('closed');
    await firstVideo.dispose();
    await openDsp().click();
    await expect(dsp).toBeChecked();
    await expect(viewing.getByRole('checkbox', { name: '헤드폰 공간음향' })).toBeChecked();
    await playAndCheckSignal();
  } finally {
    if (await dsp.isVisible()) await dsp.uncheck();
    if (await video.count()) await video.evaluate((element: { pause(): void }) => element.pause());
    await page.evaluate('window.__restoreVideoDspObserver()');
    await app?.evaluate(({ BrowserWindow }) => {
      for (const window of BrowserWindow.getAllWindows()) window.webContents.setAudioMuted(false);
    });
  }
});

test('opens a library video in the dedicated player by action and by keyboard', async () => {
  const nav = page.getByRole('navigation', { name: '주 메뉴' });
  await nav.getByRole('button', { name: '라이브러리', exact: true }).click();
  await page.getByRole('option', { name: '다음 영상.mp4', exact: true }).click();
  await page.getByRole('button', { name: '플레이어에서 열기', exact: true }).click();
  await expect(nav.getByRole('button', { name: '플레이어', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await nav.getByRole('button', { name: '라이브러리', exact: true }).click();
  await page.getByRole('option', { name: '첫 영상.mp4', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(nav.getByRole('button', { name: '플레이어', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  const viewing = page.getByRole('region', { name: '플레이어 감상 화면' });
  await expect(viewing.locator('video')).toHaveAttribute('src', /^vslim-media:\/\/file\//);
  await viewing.locator('video').evaluate((element: { currentTime: number }) => {
    element.currentTime = 1;
  });
  await expect
    .poll(() =>
      viewing.locator('video').evaluate((element: { readyState: number }) => element.readyState),
    )
    .toBeGreaterThanOrEqual(2);
  fs.mkdirSync(path.resolve('scratchpad/design-review'), { recursive: true });
  await page.screenshot({ path: path.resolve('scratchpad/design-review/player-functional.png') });
});

test('recovers from a source request failure without trapping the player in a loading screen', async () => {
  if (!app) throw new Error('Electron is not running');
  const healthySource = await page.evaluate(async () => {
    const api = (globalThis as unknown as { videoSlim: VideoSlimApi }).videoSlim;
    const result = await api.invoke('library:items.query', {
      rootId: null,
      dir: null,
      kinds: ['video'],
      search: '첫 영상',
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
    const item = result.items[0];
    if (!item) throw new Error('Fixture not indexed');
    return api.invoke('library:source', { ref: { kind: 'item', id: item.id } });
  });
  await app.evaluate(({ ipcMain }, source) => {
    let fail = true;
    ipcMain.removeHandler('library:source');
    ipcMain.handle('library:source', () => {
      if (fail) {
        fail = false;
        return { ok: false, error: { code: 'INPUT_MISSING', detail: '재생 소스 열기 실패 검증' } };
      }
      return { ok: true, data: source };
    });
  }, healthySource);
  await page.getByRole('button', { name: '영상 선택', exact: true }).click();
  let picker = page.getByRole('dialog', { name: '라이브러리에서 영상 선택' });
  await picker.getByRole('button').filter({ hasText: '다음 영상.mp4' }).dblclick();
  await expect(
    page.getByRole('region', { name: '플레이어 감상 화면' }).getByRole('alert'),
  ).toContainText('미디어를 열지 못했습니다');
  await page.getByRole('button', { name: '영상 선택', exact: true }).click();
  picker = page.getByRole('dialog', { name: '라이브러리에서 영상 선택' });
  await picker.getByRole('button').filter({ hasText: '첫 영상.mp4' }).dblclick();
  await expect(
    page.getByRole('region', { name: '플레이어 감상 화면' }).locator('video'),
  ).toHaveAttribute('src', /^vslim-media:\/\/file\//);
});

test('registers a NAS and stores its login directly inside the media player', async () => {
  if (!app) throw Error('Electron missing');
  const base = await page.evaluate(() =>
    (globalThis as unknown as { videoSlim: VideoSlimApi }).videoSlim.invoke('player:status'),
  );
  await app.evaluate(({ ipcMain, BrowserWindow }, base) => {
    const state = {
      running: false,
      fail: false,
      closes: 0,
      plays: [] as { id: string; relativePath: string }[],
    };
    (globalThis as unknown as { playerNasFixture: typeof state }).playerNasFixture = state;
    const status = () => ({
      ...base,
      running: state.running,
      ready: true,
      available: true,
      state: state.running ? 'Playing' : 'Empty',
      itemId: state.running ? 'nas:synthetic' : null,
      mediaSession: state.running ? 'synthetic-session' : null,
      fileName: state.running ? 'NAS movie.mp4' : '',
    });
    const emit = (): void => {
      for (const window of BrowserWindow.getAllWindows())
        window.webContents.send('player:changed', status());
    };
    ipcMain.removeHandler('nas:directory');
    ipcMain.handle('nas:directory', (_event, value: { relativePath: string }) => ({
      ok: true,
      data: {
        entries: value.relativePath
          ? []
          : [
              {
                name: 'Movies',
                relativePath: 'Movies',
                kind: 'folder',
                sizeBytes: 0,
                modifiedMs: 0,
              },
            ],
        nextOffset: null,
      },
    }));
    ipcMain.removeHandler('nas:browse');
    ipcMain.handle(
      'nas:browse',
      async (_event, value: { relativePath: string; offset: number }) => {
        if (state.fail) {
          state.fail = false;
          return { ok: false, error: { code: 'INVALID_STATE', detail: 'NAS 모의 연결 실패' } };
        }
        if (value.relativePath === 'Slow') await new Promise((resolve) => setTimeout(resolve, 600));
        const entries = value.relativePath
          ? [
              {
                name: 'NAS movie.mp4',
                relativePath: value.relativePath + '\\NAS movie.mp4',
                kind: 'video',
              },
            ]
          : value.offset
            ? [{ name: 'Other.mp4', relativePath: 'Other.mp4', kind: 'video' }]
            : [
                { name: 'Movies', relativePath: 'Movies', kind: 'folder' },
                { name: 'Slow', relativePath: 'Slow', kind: 'folder' },
                { name: 'ignored.srt', relativePath: 'ignored.srt', kind: 'subtitle' },
              ];
        return {
          ok: true,
          data: { entries, nextOffset: !value.relativePath && value.offset === 0 ? 50 : null },
        };
      },
    );
    ipcMain.removeHandler('player:status');
    ipcMain.handle('player:status', () => ({ ok: true, data: status() }));
    ipcMain.removeHandler('nas:play');
    ipcMain.handle('nas:play', (_event, value: { id: string; relativePath: string }) => {
      state.plays.push(value);
      state.running = true;
      emit();
      return { ok: true, data: status() };
    });
    ipcMain.removeHandler('player:close');
    ipcMain.handle('player:close', () => {
      state.closes++;
      state.running = false;
      emit();
      return { ok: true, data: status() };
    });
  }, base);
  await page.getByRole('button', { name: 'NAS 영상 열기', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'NAS에서 영상 열기' });
  await dialog.getByRole('textbox', { name: '플레이어 NAS 연결 이름' }).fill('Player NAS');
  await dialog
    .getByRole('textbox', { name: '플레이어 NAS 공유 경로' })
    .fill('\\\\127.0.0.1\\video');
  await dialog.getByRole('button', { name: 'NAS 등록', exact: true }).click();
  await expect(dialog.getByRole('combobox', { name: '플레이어 NAS 선택' })).toHaveValue(
    /[a-f0-9-]{36}/,
  );
  await dialog.getByText('계정 설정', { exact: true }).click();
  await dialog
    .getByRole('textbox', { name: 'NAS 아이디', exact: true })
    .fill('synthetic-player-user');
  await dialog.getByLabel('NAS 비밀번호', { exact: true }).fill('synthetic-player-password');
  await dialog.getByRole('button', { name: '로그인 정보 저장', exact: true }).click();
  await expect(dialog.getByRole('status').filter({ hasText: '암호화해 저장' })).toBeVisible();
  await expect(dialog.getByLabel('NAS 비밀번호', { exact: true })).toHaveValue('');
  await expect(dialog.getByRole('button', { name: '폴더 · Movies', exact: true })).toBeVisible();
  await expect(dialog.getByText('ignored.srt', { exact: false })).toHaveCount(0);
  await expect(
    page
      .getByRole('navigation', { name: '주 메뉴' })
      .getByRole('button', { name: '플레이어', exact: true }),
  ).toHaveAttribute('aria-current', 'page');
});

test('browses folders and pages, discards late listings, retries errors and plays a NAS video without navigating away', async () => {
  if (!app) throw Error('Electron missing');
  const dialog = page.getByRole('dialog', { name: 'NAS에서 영상 열기' });
  await dialog.getByText('계정 설정', { exact: true }).click();
  await dialog.getByRole('button', { name: '다음 목록', exact: true }).click();
  await expect(dialog.getByRole('button', { name: '재생 · Other.mp4', exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: '이전 목록', exact: true }).click();
  await dialog.getByRole('button', { name: '폴더 · Slow', exact: true }).dblclick();
  await dialog.getByRole('button', { name: '상위 폴더', exact: true }).click();
  await page.waitForTimeout(800);
  await expect(dialog.getByRole('button', { name: '폴더 · Movies', exact: true })).toBeVisible();
  await expect(
    dialog.getByRole('button', { name: '재생 · NAS movie.mp4', exact: true }),
  ).toHaveCount(0);
  await app.evaluate(() => {
    (globalThis as unknown as { playerNasFixture: { fail: boolean } }).playerNasFixture.fail = true;
  });
  await dialog.getByRole('button', { name: '연결 / 새로고침', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('NAS 모의 연결 실패');
  await dialog.getByRole('button', { name: '연결 / 새로고침', exact: true }).click();
  await dialog.getByRole('button', { name: '폴더 · Movies', exact: true }).dblclick();
  await dialog.getByRole('searchbox', { name: 'NAS 영상 목록 검색' }).fill('movie');
  fs.mkdirSync(path.resolve('scratchpad/design-review'), { recursive: true });
  await page.screenshot({ path: path.resolve('scratchpad/design-review/player-nas-picker.png') });
  await dialog.getByRole('button', { name: '재생 · NAS movie.mp4', exact: true }).dblclick();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'NAS movie.mp4', exact: true })).toBeVisible();
  await expect(page.locator('video')).toHaveCount(0);
  expect(
    await app.evaluate(() =>
      (
        globalThis as unknown as { playerNasFixture: { plays: { relativePath: string }[] } }
      ).playerNasFixture.plays.map((v) => v.relativePath),
    ),
  ).toEqual(['Movies\\NAS movie.mp4']);
});

test('keeps the native source across menus and closes it before switching back to browser playback', async () => {
  if (!app) throw Error('Electron missing');
  await page.getByRole('button', { name: '설정', exact: true }).click();
  await page.getByRole('button', { name: '플레이어', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'NAS movie.mp4', exact: true })).toBeVisible();
  await expect(page.locator('video')).toHaveCount(0);
  await page.getByRole('button', { name: 'NAS 영상 열기', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'NAS에서 영상 열기' });
  await dialog.getByText('계정 설정', { exact: true }).click();
  await expect(dialog.getByRole('textbox', { name: 'NAS 아이디', exact: true })).toHaveValue(
    'synthetic-player-user',
  );
  await expect(dialog.getByLabel('NAS 비밀번호', { exact: true })).toHaveValue('');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '영상 선택', exact: true }).click();
  const picker = page.getByRole('dialog', { name: '라이브러리에서 영상 선택' });
  await picker.getByRole('button').filter({ hasText: '첫 영상.mp4' }).dblclick();
  await expect(
    page.getByRole('region', { name: '플레이어 감상 화면' }).locator('video'),
  ).toHaveCount(1);
  expect(
    await app.evaluate(
      () =>
        (globalThis as unknown as { playerNasFixture: { closes: number } }).playerNasFixture.closes,
    ),
  ).toBe(1);
});

test('also closes native playback when a browser video is opened from the library workspace', async () => {
  if (!app) throw Error('Electron missing');
  await page.getByRole('button', { name: 'NAS 영상 열기', exact: true }).click();
  const picker = page.getByRole('dialog', { name: 'NAS에서 영상 열기' });
  await expect(picker.getByLabel('현재 NAS 폴더')).toHaveText('Movies');
  await picker.getByRole('button', { name: '상위 폴더', exact: true }).click();
  await expect(picker.getByRole('button', { name: '폴더 · Movies', exact: true })).toBeVisible();
  await picker.getByRole('button', { name: '폴더 · Movies', exact: true }).dblclick();
  await picker.getByRole('button', { name: '재생 · NAS movie.mp4', exact: true }).dblclick();
  await expect(page.locator('video')).toHaveCount(0);
  await page.getByRole('button', { name: '라이브러리', exact: true }).click();
  await page.getByRole('option', { name: '첫 영상.mp4', exact: true }).click();
  await page.getByRole('button', { name: '플레이어에서 열기', exact: true }).click();
  await expect(
    page.getByRole('region', { name: '플레이어 감상 화면' }).locator('video'),
  ).toHaveCount(1);
  expect(
    await app.evaluate(
      () =>
        (globalThis as unknown as { playerNasFixture: { closes: number } }).playerNasFixture.closes,
    ),
  ).toBe(2);
});

test('shares browsing controls while restoring independent library and player state', async () => {
  test.setTimeout(30000);
  const nav = page.getByRole('navigation', { name: '주 메뉴' });
  await nav.getByRole('button', { name: '라이브러리', exact: true }).click();
  await page.getByRole('searchbox', { name: '파일명 검색' }).fill('다음');
  await expect(page.getByRole('listbox', { name: '미디어 항목' }).getByRole('option')).toHaveCount(
    1,
  );
  await page.getByRole('button', { name: '목록 보기', exact: true }).click();
  await page.getByRole('option', { name: '다음 영상.mp4', exact: true }).click();
  await nav.getByRole('button', { name: '플레이어', exact: true }).click();
  await page.getByRole('button', { name: '영상 선택', exact: true }).click();
  const picker = page.getByRole('dialog', { name: '라이브러리에서 영상 선택' });
  await expect(picker.locator('[data-browser-navigation]')).toBeVisible();
  await picker
    .getByRole('group', { name: '보관 폴더 트리' })
    .getByRole('button', { name: /^영상 \(2\)$/ })
    .click();
  await expect(picker.getByRole('textbox', { name: '폴더 경로' })).toHaveValue(
    path.join(work, '영상'),
  );
  await picker.getByRole('searchbox', { name: '영상 제목 검색' }).fill('첫 영상');
  await expect(picker.getByRole('list', { name: '선택할 영상' }).getByRole('listitem')).toHaveCount(
    1,
  );
  await picker.getByRole('button', { name: '썸네일 보기', exact: true }).click();
  const chosen = picker
    .getByRole('list', { name: '선택할 영상' })
    .getByRole('button')
    .filter({ hasText: '첫 영상.mp4' });
  await chosen.click();
  await expect(chosen).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Control+l');
  await expect(picker.getByRole('textbox', { name: '폴더 경로' })).toBeFocused();
  await page.keyboard.press('Control+f');
  await expect(picker.getByRole('searchbox', { name: '영상 제목 검색' })).toBeFocused();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '영상 선택', exact: true }).click();
  await expect(picker.getByRole('textbox', { name: '폴더 경로' })).toHaveValue(
    path.join(work, '영상'),
  );
  await expect(picker.getByRole('searchbox', { name: '영상 제목 검색' })).toHaveValue('첫 영상');
  await expect(picker.getByRole('button', { name: '썸네일 보기', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(chosen).toHaveAttribute('aria-pressed', 'true');
  await chosen.focus();
  await page.keyboard.press('Alt+ArrowUp');
  await expect(picker.getByRole('textbox', { name: '폴더 경로' })).toHaveValue('');
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(picker.getByRole('textbox', { name: '폴더 경로' })).toHaveValue(
    path.join(work, '영상'),
  );
  await page.screenshot({
    path: path.resolve('scratchpad/design-review/unified-library-picker.png'),
  });
  await page.keyboard.press('Escape');
  await nav.getByRole('button', { name: '라이브러리', exact: true }).click();
  await expect(page.getByRole('searchbox', { name: '파일명 검색' })).toHaveValue('다음');
  await expect(page.getByRole('button', { name: '목록 보기', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.getByRole('option', { name: '다음 영상.mp4', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await nav.getByRole('button', { name: '플레이어', exact: true }).click();
  await page.getByRole('button', { name: 'NAS 영상 열기', exact: true }).click();
  const nas = page.getByRole('dialog', { name: 'NAS에서 영상 열기' });
  await expect(nas.getByLabel('현재 NAS 폴더')).toHaveText('Movies');
  await nas.getByRole('button', { name: '재생 · NAS movie.mp4', exact: true }).click();
  await nas.getByRole('button', { name: '썸네일 보기', exact: true }).click();
  await nas.getByRole('searchbox', { name: 'NAS 영상 목록 검색' }).fill('NAS movie');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'NAS 영상 열기', exact: true }).click();
  await expect(nas.getByRole('searchbox', { name: 'NAS 영상 목록 검색' })).toHaveValue('NAS movie');
  await expect(
    nas.getByRole('button', { name: '재생 · NAS movie.mp4', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(
    nas
      .getByRole('tree', { name: 'NAS 폴더 트리' })
      .getByRole('button', { name: 'Movies', exact: true }),
  ).toBeVisible();
  await page.screenshot({ path: path.resolve('scratchpad/design-review/unified-nas-picker.png') });
  await page.keyboard.press('Escape');
});

test('keeps the newest library search when an older query is still pending', async () => {
  if (!app) throw Error('Electron missing');
  const nav = page.getByRole('navigation', { name: '주 메뉴' });
  await nav.getByRole('button', { name: '라이브러리', exact: true }).click();
  await expect(page.getByRole('option', { name: '다음 영상.mp4', exact: true })).toBeVisible();
  await app.evaluate(({ ipcMain }) => {
    type Handler = (event: unknown, value: { search: string }) => unknown;
    const original = (
      ipcMain as unknown as { _invokeHandlers: Map<string, Handler> }
    )._invokeHandlers.get('library:items.query');
    if (!original) throw Error('Missing library query handler');
    const state = {
      started: false,
      finished: false,
      restore: () => {
        ipcMain.removeHandler('library:items.query');
        ipcMain.handle('library:items.query', original);
      },
    };
    (globalThis as unknown as { browserQueryFixture: typeof state }).browserQueryFixture = state;
    ipcMain.removeHandler('library:items.query');
    ipcMain.handle('library:items.query', async (event, value: { search: string }) => {
      if (value.search === '첫') {
        state.started = true;
        await new Promise((resolve) => setTimeout(resolve, 1200));
        const result = await original(event, value);
        state.finished = true;
        return result;
      }
      return original(event, value);
    });
  });
  try {
    await page.getByRole('searchbox', { name: '파일명 검색' }).fill('첫');
    await expect
      .poll(() =>
        app?.evaluate(
          () =>
            (globalThis as unknown as { browserQueryFixture: { started: boolean } })
              .browserQueryFixture.started,
        ),
      )
      .toBe(true);
    await page.getByRole('searchbox', { name: '파일명 검색' }).fill('다음');
    await expect
      .poll(() =>
        app?.evaluate(
          () =>
            (globalThis as unknown as { browserQueryFixture: { finished: boolean } })
              .browserQueryFixture.finished,
        ),
      )
      .toBe(true);
    await expect(page.getByRole('option', { name: '다음 영상.mp4', exact: true })).toBeVisible();
    await expect(page.getByRole('option', { name: '첫 영상.mp4', exact: true })).toHaveCount(0);
  } finally {
    await app.evaluate(() =>
      (
        globalThis as unknown as { browserQueryFixture: { restore: () => void } }
      ).browserQueryFixture.restore(),
    );
  }
});

test('opens the keyboard-focused video rather than a previously selected row', async () => {
  const nav = page.getByRole('navigation', { name: '주 메뉴' });
  await nav.getByRole('button', { name: '플레이어', exact: true }).click();
  await page.getByRole('button', { name: '영상 선택', exact: true }).click();
  const picker = page.getByRole('dialog', { name: '라이브러리에서 영상 선택' });
  await picker.getByRole('searchbox', { name: '영상 제목 검색' }).fill('');
  const list = picker.getByRole('list', { name: '선택할 영상' });
  await expect(list.getByRole('listitem')).toHaveCount(2);
  await list.getByRole('button').filter({ hasText: '첫 영상.mp4' }).click();
  await list.getByRole('button').filter({ hasText: '다음 영상.mp4' }).focus();
  await page.keyboard.press('Enter');
  await expect(picker).toHaveCount(0);
  await expect(
    page
      .getByRole('complementary', { name: '감상 재생 목록' })
      .getByRole('button')
      .filter({ hasText: '다음 영상.mp4' }),
  ).toHaveAttribute('aria-current', 'true');
});
