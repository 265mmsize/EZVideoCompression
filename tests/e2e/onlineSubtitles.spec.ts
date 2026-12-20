import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test';
import type { VideoSlimApi } from '../../src/shared/contracts/ipc';
import type {
  OnlineSubtitleDocument,
  OnlineSubtitleSettings,
} from '../../src/shared/onlineSubtitles';
import { generateAll } from '../fixtures/generate';

let app: ElectronApplication | undefined;
let page: Page, work: string, folder: string, originalHash: string;
test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'vslim-online-subs-ui-'));
  folder = path.join(work, 'media');
  fs.mkdirSync(folder);
  fs.copyFileSync(generateAll()['h264_sdr.mp4'], path.join(folder, 'subtitle-test.mp4'));
  originalHash = createHash('sha256')
    .update(fs.readFileSync(path.join(folder, 'subtitle-test.mp4')))
    .digest('hex');
  const env = { ...process.env, NODE_ENV: 'test' };
  delete (env as NodeJS.ProcessEnv).ELECTRON_RUN_AS_NODE;
  const packaged = process.env.VIDEOSLIM_PACKAGED_EXE;
  app = await electron.launch({
    ...(packaged ? { executablePath: packaged } : {}),
    args: [
      ...(packaged ? [] : [path.resolve('out/main/index.js')]),
      `--user-data-dir=${path.join(work, 'data')}`,
      // Opt-in for isolated synthetic tests only; product sandbox defaults and system ACLs stay intact.
      ...(process.env.VIDEOSLIM_E2E_NO_SANDBOX === '1' ? ['--no-sandbox'] : []),
    ],
    env,
    timeout: 60000,
  });
  page = await app.firstWindow();
  await expect
    .poll(
      () =>
        page
          .evaluate(() =>
            (globalThis as unknown as { videoSlim: VideoSlimApi }).videoSlim.invoke('tools:status'),
          )
          .then((value) => value.ready),
      { timeout: 30000 },
    )
    .toBe(true);
  await app.evaluate(({ ipcMain }) => {
    type Fixture = {
      settings: OnlineSubtitleSettings;
      saved: Record<string, OnlineSubtitleDocument[]>;
      downloads: number;
      applies: number;
      translatorEnabled: boolean;
      translationRequests: { to: string; texts: string[] }[];
      delayedLanguage: string;
      failTranslations: boolean;
    };
    const fixture: Fixture = {
      settings: {
        enabled: false,
        configured: false,
        username: '',
        saveBesideVideo: true,
        useAccount: true,
      },
      saved: {},
      downloads: 0,
      applies: 0,
      translatorEnabled: false,
      translationRequests: [],
      delayedLanguage: '',
      failTranslations: false,
    };
    (globalThis as unknown as { subtitleFixture: Fixture }).subtitleFixture = fixture;
    const wrap = (channel: string, action: (request: Record<string, unknown>) => unknown): void => {
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, async (_event, request: Record<string, unknown>) => {
        try {
          return { ok: true, data: await action(request) };
        } catch {
          return {
            ok: false,
            error: { code: 'INVALID_STATE', detail: 'Synthetic translation failure' },
          };
        }
      });
    };
    wrap('subtitles:online.status', () => fixture.settings);
    wrap('subtitles:online.configure', (request) => {
      (globalThis as unknown as { lastSubtitleConfig: unknown }).lastSubtitleConfig = request;
      fixture.settings = request.enabled
        ? {
            enabled: true,
            configured: true,
            username:
              typeof request.username === 'string' ? request.username : fixture.settings.username,
            saveBesideVideo: request.saveBesideVideo !== false,
            useAccount: request.useAccount !== false,
          }
        : {
            enabled: false,
            configured: false,
            username: '',
            saveBesideVideo: request.saveBesideVideo !== false,
            useAccount: request.useAccount !== false,
          };
      return fixture.settings;
    });
    wrap('subtitles:online.search', () => [
      {
        id: 'fixture-candidate',
        title: 'Subtitle test',
        fileName: 'subtitle-test.ko.srt',
        language: 'ko',
        release: 'Synthetic fixture release',
        downloads: 123,
        hearingImpaired: false,
        fps: 24,
      },
    ]);
    wrap('subtitles:online.download', (request) => {
      fixture.downloads++;
      (globalThis as unknown as { lastSubtitleDownload: unknown }).lastSubtitleDownload = request;
      const document: OnlineSubtitleDocument = {
        id: 'fixture-downloaded',
        fileName: 'subtitle-test.ko.srt',
        language: 'ko',
        format: 'srt',
        text: '1\n00:00:00,000 --> 00:00:20,000\n온라인 자막 적용 테스트\n',
        provider: 'OpenSubtitles',
      };
      fixture.saved[String(request.itemId)] = [document];
      return {
        subtitle: document,
        nativeApplied: request.target === 'native',
        ...(request.saveBesideVideo ? { savedFileName: document.fileName } : {}),
        quota: { remaining: 7, resetAt: null },
      };
    });
    wrap('subtitles:online.saveSidecar', () => ({ fileName: 'subtitle-test.ko.srt' }));
    wrap('subtitles:online.saved', (request) => fixture.saved[String(request.itemId)] ?? []);
    wrap('subtitles:online.apply', (request) => {
      fixture.applies++;
      return { subtitle: fixture.saved[String(request.itemId)]?.[0], nativeApplied: false };
    });
    wrap('translator:status', () => ({
      enabled: fixture.translatorEnabled,
      configured: fixture.translatorEnabled,
      region: 'test-region',
    }));
    wrap('translator:configure', (request) => {
      fixture.translatorEnabled = request.enabled === true;
      return {
        enabled: fixture.translatorEnabled,
        configured: fixture.translatorEnabled,
        region: 'test-region',
      };
    });
    wrap('translator:translate', async (request) => {
      const to = typeof request.to === 'string' ? request.to : 'unknown';
      const texts = Array.isArray(request.texts)
        ? request.texts.filter((value: unknown): value is string => typeof value === 'string')
        : [];
      fixture.translationRequests.push({ to, texts });
      if (fixture.failTranslations) throw Error('Synthetic failure');
      if (to === fixture.delayedLanguage)
        await new Promise<void>((resolve) => setTimeout(resolve, 900));
      return { texts: texts.map((value) => `${to}: ${value}`) };
    });
  });
  await page
    .getByRole('navigation', { name: '주 메뉴' })
    .getByRole('button', { name: '라이브러리', exact: true })
    .click();
  await page.evaluate(
    (dir) =>
      (globalThis as unknown as { videoSlim: VideoSlimApi }).videoSlim.invoke(
        'library:roots.addPath',
        { path: dir, includeSubfolders: false },
      ),
    folder,
  );
  await page.getByRole('button', { name: '파일 관리', exact: true }).click();
  await expect(page.getByRole('listbox', { name: '미디어 항목' }).getByRole('option')).toHaveCount(
    1,
    { timeout: 60000 },
  );
  await page.getByRole('listbox', { name: '미디어 항목' }).getByRole('option').first().click();
  await expect(page.locator('video')).toHaveCount(1);
});
test.afterAll(async () => {
  // A failed Electron startup may leave a process holding its temp profile; retain it for diagnostics.
  if (!app) return;
  await app.close();
  const resolved = path.resolve(work);
  if (
    path.dirname(resolved) !== path.resolve(os.tmpdir()) ||
    !path.basename(resolved).startsWith('vslim-online-subs-ui-')
  )
    throw Error('Unsafe cleanup');
  fs.rmSync(resolved, { recursive: true, force: true });
});

test('manages OpenSubtitles credentials only in common settings, then searches from the player', async () => {
  await page.getByRole('button', { name: '온라인 자막 찾기', exact: true }).click();
  let dialog = page.getByRole('dialog', { name: '온라인 자막 검색', exact: true });
  await expect(dialog.getByLabel('OpenSubtitles API 키', { exact: true })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: '자막 검색', exact: true })).toBeDisabled();
  await dialog.getByRole('button', { name: '설정에서 자막 다운로드 관리', exact: true }).click();
  const settings = page.getByRole('region', {
    name: 'OpenSubtitles 자막 다운로드 설정',
    exact: true,
  });
  await settings
    .getByRole('checkbox', { name: 'OpenSubtitles 검색·다운로드 허용', exact: true })
    .check();
  await settings.getByLabel('OpenSubtitles API 키', { exact: true }).fill('test-placeholder-key');
  await expect(
    settings.getByRole('checkbox', {
      name: '내려받은 자막을 원본 영상 폴더에도 저장',
      exact: true,
    }),
  ).toBeChecked();
  await settings.getByRole('button', { name: '자막 사이트 설정 저장', exact: true }).click();
  await expect(settings.getByRole('status')).toContainText('검색 설정을 저장했습니다');
  await expect(settings.getByLabel('OpenSubtitles API 키', { exact: true })).toHaveValue('');
  await page.getByRole('button', { name: '라이브러리', exact: true }).click();
  await page.getByRole('listbox', { name: '미디어 항목' }).getByRole('option').first().click();
  await page.getByRole('button', { name: '온라인 자막 찾기', exact: true }).click();
  dialog = page.getByRole('dialog', { name: '온라인 자막 검색', exact: true });
  await dialog.getByRole('textbox', { name: '자막 검색어', exact: true }).fill('Subtitle test');
  await dialog.getByRole('combobox', { name: '자막 언어', exact: true }).selectOption('ko');
  await dialog.getByRole('button', { name: '자막 검색', exact: true }).click();
  await expect(
    dialog.getByRole('list', { name: '온라인 자막 검색 결과' }).getByRole('listitem'),
  ).toHaveCount(1);
  await expect(dialog.getByText('Synthetic fixture release', { exact: true })).toBeVisible();
});

test('downloads on explicit selection, displays the subtitle and reapplies its cache without consuming a second download', async () => {
  const dialog = page.getByRole('dialog', { name: '온라인 자막 검색', exact: true });
  await dialog.getByRole('button', { name: '내려받아 적용', exact: true }).click();
  await expect(
    dialog.getByRole('status').filter({ hasText: '자막을 적용했습니다.' }),
  ).toContainText('남은 다운로드 7회');
  await expect(dialog.getByRole('status')).toContainText(
    '영상 폴더에 subtitle-test.ko.srt 저장 완료',
  );
  await dialog.getByRole('button', { name: '닫기', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const browserOpener = page.getByRole('button', { name: '온라인 자막 찾기', exact: true });
  await expect(browserOpener).toBeFocused();
  await browserOpener.click();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(browserOpener).toBeFocused();
  await expect(page.getByTestId('subtitle-text')).toHaveText('온라인 자막 적용 테스트');
  await page.getByRole('button', { name: '온라인 자막 찾기', exact: true }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: '보관 자막 적용', exact: true })
    .click();
  if (!app) throw Error('Electron did not start');
  const counts = await app.evaluate(() => {
    const fixture = (
      globalThis as unknown as { subtitleFixture: { downloads: number; applies: number } }
    ).subtitleFixture;
    return { downloads: fixture.downloads, applies: fixture.applies };
  });
  expect(counts).toEqual({ downloads: 1, applies: 1 });
  await page.getByRole('dialog').getByRole('button', { name: '닫기', exact: true }).click();
  expect(
    createHash('sha256')
      .update(fs.readFileSync(path.join(folder, 'subtitle-test.mp4')))
      .digest('hex'),
  ).toBe(originalHash);
  expect(fs.existsSync(path.join(folder, 'subtitle-test.ko.srt'))).toBe(false);
});
test('restores cached tracks and clears credentials from common settings without losing the cache', async () => {
  await page.reload();
  await page.getByRole('button', { name: '라이브러리', exact: true }).click();
  await page.getByRole('listbox', { name: '미디어 항목' }).getByRole('option').first().click();
  await expect(page.getByRole('combobox', { name: '자막 선택', exact: true })).toHaveValue('0');
  await expect(page.getByTestId('subtitle-text')).toHaveText('온라인 자막 적용 테스트');
  await page.getByRole('button', { name: '설정', exact: true }).click();
  const settings = page.getByRole('region', {
    name: 'OpenSubtitles 자막 다운로드 설정',
    exact: true,
  });
  await expect(settings.getByLabel('OpenSubtitles API 키', { exact: true })).toHaveValue('');
  await expect(settings.getByLabel('OpenSubtitles 비밀번호 (선택)', { exact: true })).toHaveValue(
    '',
  );
  await settings
    .getByRole('checkbox', { name: 'OpenSubtitles 검색·다운로드 허용', exact: true })
    .uncheck();
  await settings.getByRole('button', { name: '자막 사이트 설정 저장', exact: true }).click();
  await expect(settings.getByRole('status')).toContainText('외부 검색을 껐습니다');
  await page.getByRole('button', { name: '라이브러리', exact: true }).click();
  await page.getByRole('listbox', { name: '미디어 항목' }).getByRole('option').first().click();
  await page.getByRole('button', { name: '온라인 자막 찾기', exact: true }).click();
  await expect(
    page.getByRole('dialog').getByRole('button', { name: '자막 검색', exact: true }),
  ).toBeDisabled();
});

test('shows original and translated lines simultaneously and persists independent positions and target language', async () => {
  await page.getByRole('dialog').getByRole('button', { name: '닫기', exact: true }).click();
  await page.getByText('이중 자막 · 원문과 실시간 번역', { exact: true }).click();
  await page.getByRole('checkbox', { name: '이중 자막 표시', exact: true }).check();
  await expect(page.getByTestId('subtitle-text')).toHaveText('온라인 자막 적용 테스트');
  await expect(page.getByTestId('translated-subtitle-text')).toHaveCount(0);
  await page.getByRole('combobox', { name: '번역 대상 언어', exact: true }).selectOption('en');
  await page.getByRole('button', { name: '번역 서비스 설정', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '실시간 자막 번역 설정', exact: true });
  await dialog
    .getByRole('checkbox', { name: 'Google Cloud 자막 텍스트 번역 허용', exact: true })
    .check();
  await dialog
    .getByLabel('Google Cloud Translation 키', { exact: true })
    .fill('synthetic-test-key');
  await dialog.getByRole('button', { name: '번역 설정 저장', exact: true }).click();
  await expect(page.getByTestId('translated-subtitle-text')).toHaveText(
    'en: 온라인 자막 적용 테스트',
  );
  await expect(page.getByTestId('subtitle-text')).toHaveText('온라인 자막 적용 테스트');
  await page.getByRole('button', { name: '원문 위 · 번역 아래', exact: true }).click();
  await expect(page.getByTestId('subtitle-text')).toHaveAttribute('style', /top: 10%/);
  await expect(page.getByTestId('translated-subtitle-text')).toHaveAttribute('style', /top: 90%/);
  await page.getByRole('slider', { name: '원문 가로 위치', exact: true }).focus();
  await page.keyboard.press('Home');
  await expect(page.getByTestId('subtitle-text')).toHaveAttribute('style', /left: 0%/);
  await page.getByRole('slider', { name: '번역 가로 위치', exact: true }).focus();
  await page.keyboard.press('End');
  await expect(page.getByTestId('translated-subtitle-text')).toHaveAttribute('style', /left: 100%/);
  await page.getByRole('slider', { name: '이중 자막 글자 크기', exact: true }).focus();
  await page.keyboard.press('End');
  await expect(page.getByTestId('translated-subtitle-text')).toHaveAttribute(
    'style',
    /font-size: 60px/,
  );
});

test('switches translation language without showing late old-language text and keeps original on failure', async () => {
  if (!app) throw Error('Electron did not start');
  await app.evaluate(() => {
    (
      globalThis as unknown as { subtitleFixture: { delayedLanguage: string } }
    ).subtitleFixture.delayedLanguage = 'fr';
  });
  await page.getByRole('combobox', { name: '번역 대상 언어', exact: true }).selectOption('fr');
  await expect
    .poll(async () =>
      app?.evaluate(() =>
        (
          globalThis as unknown as { subtitleFixture: { translationRequests: { to: string }[] } }
        ).subtitleFixture.translationRequests.some((value) => value.to === 'fr'),
      ),
    )
    .toBe(true);
  await page.getByRole('combobox', { name: '번역 대상 언어', exact: true }).selectOption('ja');
  await expect(page.getByTestId('translated-subtitle-text')).toHaveText(
    'ja: 온라인 자막 적용 테스트',
  );
  await page.waitForTimeout(1200);
  await expect(page.getByTestId('translated-subtitle-text')).toHaveText(
    'ja: 온라인 자막 적용 테스트',
  );
  await page.getByRole('checkbox', { name: '원문 표시', exact: true }).uncheck();
  await expect(page.getByTestId('subtitle-text')).toHaveCount(0);
  await app.evaluate(() => {
    (
      globalThis as unknown as { subtitleFixture: { failTranslations: boolean } }
    ).subtitleFixture.failTranslations = true;
  });
  await page.getByRole('combobox', { name: '번역 대상 언어', exact: true }).selectOption('de');
  await expect(
    page.getByRole('alert').filter({ hasText: 'Synthetic translation failure' }),
  ).toBeVisible();
  await expect(page.getByTestId('translated-subtitle-text')).toHaveCount(0);
  await expect(page.getByTestId('subtitle-text')).toHaveText('온라인 자막 적용 테스트');
  await page.reload();
  await page
    .getByRole('navigation', { name: '주 메뉴' })
    .getByRole('button', { name: '라이브러리', exact: true })
    .click();
  await page.getByRole('listbox', { name: '미디어 항목' }).getByRole('option').first().click();
  await page.getByText('이중 자막 · 원문과 실시간 번역', { exact: true }).click();
  await expect(page.getByRole('combobox', { name: '번역 대상 언어', exact: true })).toHaveValue(
    'de',
  );
  await expect(page.getByRole('slider', { name: '원문 가로 위치', exact: true })).toHaveValue('0');
  await expect(page.getByRole('slider', { name: '번역 가로 위치', exact: true })).toHaveValue(
    '100',
  );
  await expect(page.getByRole('slider', { name: '이중 자막 글자 크기', exact: true })).toHaveValue(
    '60',
  );
});

test('manages the Google API key directly in common settings without selecting a video', async () => {
  await page.getByRole('button', { name: '설정', exact: true }).click();
  let section = page.getByRole('region', { name: 'Google 자막 번역 설정' });
  await expect(section.getByLabel('Google Cloud Translation 키', { exact: true })).toHaveValue('');
  await expect(
    section.getByRole('checkbox', { name: 'Google Cloud 자막 텍스트 번역 허용', exact: true }),
  ).toBeChecked();
  await section
    .getByRole('checkbox', { name: 'Google Cloud 자막 텍스트 번역 허용', exact: true })
    .uncheck();
  await section.getByRole('button', { name: '번역 설정 저장', exact: true }).click();
  await expect(section.getByRole('status')).toContainText('보관 키를 삭제했습니다');
  await page.reload();
  section = page.getByRole('region', { name: 'Google 자막 번역 설정' });
  await expect(
    section.getByRole('checkbox', { name: 'Google Cloud 자막 텍스트 번역 허용', exact: true }),
  ).not.toBeChecked();
  await expect(section.getByLabel('Google Cloud Translation 키', { exact: true })).toHaveValue('');
  await section
    .getByRole('checkbox', { name: 'Google Cloud 자막 텍스트 번역 허용', exact: true })
    .check();
  await section
    .getByLabel('Google Cloud Translation 키', { exact: true })
    .fill('synthetic-google-key');
  await section.getByRole('button', { name: '번역 설정 저장', exact: true }).click();
  await expect(section.getByRole('status')).toContainText('Google 번역 설정을 저장했습니다');
  await expect(section.getByLabel('Google Cloud Translation 키', { exact: true })).toHaveValue('');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('shares player translation visibility with settings, persists it, and rejects late hidden text', async () => {
  if (!app) throw Error('Electron did not start');
  await app.evaluate(() => {
    (
      globalThis as unknown as {
        subtitleFixture: { failTranslations: boolean; delayedLanguage: string };
      }
    ).subtitleFixture.failTranslations = false;
    (
      globalThis as unknown as { subtitleFixture: { delayedLanguage: string } }
    ).subtitleFixture.delayedLanguage = 'th';
  });
  const toggle = () =>
    page.getByRole('checkbox', { name: '플레이어에 실시간 번역 자막 표시', exact: true });
  await toggle().check();
  await page.getByRole('combobox', { name: '번역 대상 언어', exact: true }).selectOption('es');
  await page.getByRole('button', { name: '라이브러리', exact: true }).click();
  await page.getByRole('listbox', { name: '미디어 항목' }).getByRole('option').first().click();
  await page.getByText('이중 자막 · 원문과 실시간 번역', { exact: true }).click();
  await expect(toggle()).toBeChecked();
  await expect(page.getByTestId('translated-subtitle-text')).toHaveText(
    'es: 온라인 자막 적용 테스트',
  );
  await toggle().uncheck();
  await expect(page.getByTestId('translated-subtitle-text')).toHaveCount(0);
  await page.getByRole('button', { name: '배치 초기화', exact: true }).click();
  await expect(toggle()).not.toBeChecked();
  await expect(page.getByTestId('subtitle-text')).toHaveText('온라인 자막 적용 테스트');
  const requestCount = await app.evaluate(
    () =>
      (globalThis as unknown as { subtitleFixture: { translationRequests: unknown[] } })
        .subtitleFixture.translationRequests.length,
  );
  await page.getByRole('combobox', { name: '번역 대상 언어', exact: true }).selectOption('vi');
  await page.waitForTimeout(300);
  expect(
    await app.evaluate(
      () =>
        (globalThis as unknown as { subtitleFixture: { translationRequests: unknown[] } })
          .subtitleFixture.translationRequests.length,
    ),
  ).toBe(requestCount);
  await page.getByRole('button', { name: '설정', exact: true }).click();
  await expect(toggle()).not.toBeChecked();
  await page.reload();
  await expect(toggle()).not.toBeChecked();
  await toggle().check();
  await page.getByRole('button', { name: '라이브러리', exact: true }).click();
  await page.getByRole('listbox', { name: '미디어 항목' }).getByRole('option').first().click();
  await page.getByText('이중 자막 · 원문과 실시간 번역', { exact: true }).click();
  await expect(page.getByTestId('translated-subtitle-text')).toHaveText(
    'vi: 온라인 자막 적용 테스트',
  );
  await page.getByRole('combobox', { name: '번역 대상 언어', exact: true }).selectOption('th');
  await expect
    .poll(() =>
      app!.evaluate(() =>
        (
          globalThis as unknown as { subtitleFixture: { translationRequests: { to: string }[] } }
        ).subtitleFixture.translationRequests.some((v) => v.to === 'th'),
      ),
    )
    .toBe(true);
  await toggle().uncheck();
  await page.waitForTimeout(1200);
  await expect(page.getByTestId('translated-subtitle-text')).toHaveCount(0);
  await expect(page.getByTestId('subtitle-text')).toHaveText('온라인 자막 적용 테스트');
});

test('updates native caption frames from settings without reopening the player or clearing its original', async () => {
  if (!app) throw Error('Electron did not start');
  await page.getByRole('button', { name: '설정', exact: true }).click();
  await page.getByRole('combobox', { name: '번역 대상 언어', exact: true }).selectOption('es');
  const base = await page.evaluate(() =>
    (globalThis as unknown as { videoSlim: VideoSlimApi }).videoSlim.invoke('player:status'),
  );
  await app.evaluate(({ ipcMain, BrowserWindow }, base) => {
    const fixture = (
      globalThis as unknown as { subtitleFixture: { saved: Record<string, unknown[]> } }
    ).subtitleFixture;
    const itemId = Object.keys(fixture.saved)[0];
    if (!itemId) throw Error('No synthetic subtitle');
    const frames: { enabled: boolean; primary: string; secondary: string }[] = [];
    (globalThis as unknown as { nativeCaptionFrames: typeof frames }).nativeCaptionFrames = frames;
    ipcMain.removeHandler('player:dualCaption');
    ipcMain.handle('player:dualCaption', (_event, frame: (typeof frames)[number]) => {
      frames.push(frame);
      return { ok: true, data: base };
    });
    for (const window of BrowserWindow.getAllWindows())
      window.webContents.send('player:changed', {
        ...base,
        running: true,
        ready: true,
        itemId,
        mediaSession: 'synthetic-native-caption-session',
        state: 'Paused',
        timeMs: 1000,
        durationMs: 20000,
      });
  }, base);
  const last = () =>
    app!.evaluate(() =>
      (
        globalThis as unknown as {
          nativeCaptionFrames: { primary: string; secondary: string; enabled: boolean }[];
        }
      ).nativeCaptionFrames.at(-1),
    );
  await expect
    .poll(last)
    .toMatchObject({ enabled: true, primary: '온라인 자막 적용 테스트', secondary: '' });
  const toggle = page.getByRole('checkbox', {
    name: '플레이어에 실시간 번역 자막 표시',
    exact: true,
  });
  await toggle.check();
  await expect
    .poll(last)
    .toMatchObject({ enabled: true, secondary: 'es: 온라인 자막 적용 테스트' });
  await toggle.uncheck();
  await expect
    .poll(last)
    .toMatchObject({ enabled: true, primary: '온라인 자막 적용 테스트', secondary: '' });
});

test('searches and downloads for the current NAS video and forwards the sidecar choice without a library item', async () => {
  if (!app) throw Error('Electron did not start');
  const settings = page.getByRole('region', {
    name: 'OpenSubtitles 자막 다운로드 설정',
    exact: true,
  });
  await settings
    .getByRole('checkbox', { name: 'OpenSubtitles 검색·다운로드 허용', exact: true })
    .check();
  await settings.getByLabel('OpenSubtitles API 키', { exact: true }).fill('test-placeholder-key');
  await settings.getByRole('button', { name: '자막 사이트 설정 저장', exact: true }).click();
  await expect(settings.getByRole('status')).toContainText('검색 설정을 저장했습니다');
  const base = await page.evaluate(() =>
    (globalThis as unknown as { videoSlim: VideoSlimApi }).videoSlim.invoke('player:status'),
  );
  await app.evaluate(({ ipcMain, BrowserWindow }, base) => {
    const state = {
      ...base,
      running: true,
      ready: true,
      available: true,
      state: 'Paused',
      itemId: 'nas:synthetic-connection',
      fileName: 'NAS.Movie.1080p.mkv',
      mediaSession: 'nas-subtitle-session',
      timeMs: 1000,
      durationMs: 20000,
    };
    ipcMain.removeHandler('player:status');
    ipcMain.handle('player:status', () => ({ ok: true, data: state }));
    for (const window of BrowserWindow.getAllWindows())
      window.webContents.send('player:changed', state);
  }, base);
  await page.getByRole('button', { name: '플레이어', exact: true }).click();
  await page.getByRole('button', { name: '현재 영상 온라인 자막', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '온라인 자막 검색', exact: true });
  await expect(dialog.getByRole('textbox', { name: '자막 검색어', exact: true })).toHaveValue(
    'NAS Movie',
  );
  await expect(dialog.getByLabel('OpenSubtitles API 키', { exact: true })).toHaveCount(0);
  await expect(
    dialog.getByRole('checkbox', { name: '원본 영상 폴더에도 자막 저장', exact: true }),
  ).toBeChecked();
  await dialog.getByRole('button', { name: '자막 검색', exact: true }).click();
  await dialog.getByRole('button', { name: '내려받아 적용', exact: true }).click();
  await expect(dialog.getByRole('status')).toContainText('저장 완료');
  expect(
    await app.evaluate(
      () => (globalThis as unknown as { lastSubtitleDownload: unknown }).lastSubtitleDownload,
    ),
  ).toMatchObject({ itemId: 'nas:synthetic-connection', target: 'native', saveBesideVideo: true });
  await dialog.getByRole('button', { name: '영상 폴더에 저장', exact: true }).click();
  await expect(dialog.getByRole('status')).toHaveText(
    '영상 폴더에 subtitle-test.ko.srt 저장 완료.',
  );
  const opener = page.getByRole('button', { name: '현재 영상 온라인 자막', exact: true });
  await dialog.getByRole('button', { name: '닫기', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
  await opener.click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
  await opener.click();
});
test('turns account login off without deleting saved account fields or requiring the API key again', async () => {
  await page
    .getByRole('dialog')
    .getByRole('button', { name: '설정에서 자막 다운로드 관리', exact: true })
    .click();
  const settings = page.getByRole('region', {
    name: 'OpenSubtitles 자막 다운로드 설정',
    exact: true,
  });
  await settings.getByLabel('OpenSubtitles 사용자 이름 (선택)', { exact: true }).fill('saved-user');
  await settings.getByLabel('OpenSubtitles 비밀번호 (선택)', { exact: true }).fill('test-password');
  await settings
    .getByRole('checkbox', { name: '다운로드 시 계정 로그인 사용', exact: true })
    .check();
  await settings.getByRole('button', { name: '자막 사이트 설정 저장', exact: true }).click();
  await expect(settings.getByLabel('OpenSubtitles 비밀번호 (선택)', { exact: true })).toHaveValue(
    '',
  );
  await settings
    .getByRole('checkbox', { name: '다운로드 시 계정 로그인 사용', exact: true })
    .uncheck();
  await settings.getByRole('button', { name: '자막 사이트 설정 저장', exact: true }).click();
  await expect(settings.getByRole('status')).toContainText('검색 설정을 저장했습니다');
  expect(
    await app!.evaluate(
      () => (globalThis as unknown as { lastSubtitleConfig: unknown }).lastSubtitleConfig,
    ),
  ).toMatchObject({ enabled: true, useAccount: false });
  await expect(
    settings.getByLabel('OpenSubtitles 사용자 이름 (선택)', { exact: true }),
  ).toHaveValue('saved-user');
  await page.reload();
  await expect(
    settings.getByRole('checkbox', { name: '다운로드 시 계정 로그인 사용', exact: true }),
  ).not.toBeChecked();
  await expect(
    settings.getByLabel('OpenSubtitles 사용자 이름 (선택)', { exact: true }),
  ).toHaveValue('saved-user');
});
test('dismisses a pending native subtitle search with either close or Escape without reopening on late results', async () => {
  await app!.evaluate(({ ipcMain }) => {
    (globalThis as unknown as { lateSubtitleSearches: number }).lateSubtitleSearches = 0;
    ipcMain.removeHandler('subtitles:online.search');
    ipcMain.handle('subtitles:online.search', async () => {
      (globalThis as unknown as { lateSubtitleSearches: number }).lateSubtitleSearches++;
      await new Promise<void>((resolve) => setTimeout(resolve, 1000));
      return { ok: true, data: [] };
    });
  });
  await page.getByRole('button', { name: '플레이어', exact: true }).click();
  const opener = page.getByRole('button', { name: '현재 영상 온라인 자막', exact: true });
  const dialog = page.getByRole('dialog', { name: '온라인 자막 검색', exact: true });
  for (const [index, method] of ['button', 'escape'].entries()) {
    await opener.click();
    await dialog.getByRole('button', { name: '자막 검색', exact: true }).click();
    await expect
      .poll(() =>
        app!.evaluate(
          () => (globalThis as unknown as { lateSubtitleSearches: number }).lateSubtitleSearches,
        ),
      )
      .toBe(index + 1);
    if (method === 'button')
      await dialog.getByRole('button', { name: '닫기', exact: true }).click();
    else await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();
    await page.waitForTimeout(1200);
    await expect(dialog).toHaveCount(0);
  }
  await page.getByRole('button', { name: '설정', exact: true }).click();
  await expect(page.getByRole('heading', { name: '설정', exact: true })).toBeVisible();
});
