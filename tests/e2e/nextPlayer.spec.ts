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
import type { PlayerStatus } from '../../src/shared/types/domain';

test.skip(process.platform !== 'win32', 'Integrated native output currently supports Windows');
let app: ElectronApplication | null = null;
let page: Page;
let work = '';
let closed = false;
test.beforeAll(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'videoslim-nextplayer-e2e-'));
  const library = path.join(work, '내 영상');
  fs.mkdirSync(library);
  execFileSync(process.env['FFMPEG_PATH'] ?? 'ffmpeg', [
    '-hide_banner',
    '-loglevel',
    'error',
    '-stream_loop',
    '19',
    '-i',
    generateAll()['h264_sdr.mp4'],
    '-t',
    '30',
    '-c',
    'copy',
    path.join(library, '통합 재생.mp4'),
  ]);
  fs.copyFileSync(path.join(library, '통합 재생.mp4'), path.join(library, '다른 영상.mp4'));
  execFileSync(process.env['FFMPEG_PATH'] ?? 'ffmpeg', [
    '-v',
    'error',
    '-i',
    path.join(library, '통합 재생.mp4'),
    '-c:v',
    'copy',
    '-c:a',
    'eac3',
    path.join(library, 'MKV 재생검증.mkv'),
  ]);
  const packaged = process.env['VIDEOSLIM_PACKAGED_EXE'];
  const env = { ...process.env, NODE_ENV: 'test' };
  delete (env as NodeJS.ProcessEnv)['ELECTRON_RUN_AS_NODE'];
  app = await electron.launch({
    ...(packaged ? { executablePath: packaged } : {}),
    args: [
      ...(process.env.VIDEOSLIM_E2E_NO_SANDBOX === '1' ? ['--no-sandbox'] : []),
      ...(packaged ? [] : [path.resolve('out/main/index.js')]),
      `--user-data-dir=${path.join(work, 'data')}`,
    ],
    env,
    timeout: 60000,
  });
  page = await app.firstWindow();
  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
  }, library);
  await page.getByRole('button', { name: '라이브러리', exact: true }).click();
  await page.getByRole('button', { name: '파일 관리', exact: true }).click();
  await page.getByRole('button', { name: '폴더 등록', exact: true }).click();
  await expect(page.getByRole('listbox', { name: '미디어 항목' }).getByRole('option')).toHaveCount(
    3,
    { timeout: 60000 },
  );
});
test.afterAll(async () => {
  if (!closed && app) await app.close();
  if (work) fs.rmSync(work, { recursive: true, force: true });
});
const status = async (): Promise<PlayerStatus> =>
  page.evaluate(async () => {
    const bridge = (
      globalThis as unknown as { videoSlim: { invoke: (channel: string) => Promise<PlayerStatus> } }
    ).videoSlim;
    return bridge.invoke('player:status');
  });

function preferencesVisible(processId: number): boolean {
  const script = `Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
  $root=[System.Windows.Automation.AutomationElement]::RootElement
  $main=$root.FindFirst([System.Windows.Automation.TreeScope]::Children,[System.Windows.Automation.AndCondition]::new([System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ProcessIdProperty,${String(processId)}),[System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::AutomationIdProperty,'MainWindow')))
  if($main){$dialog=$main.FindFirst([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::AutomationIdProperty,'PreferencesWindow')); if($dialog){'open'}}`;
  return (
    execFileSync(
      path.join(
        process.env['SystemRoot'] ?? 'C:\\Windows',
        'System32/WindowsPowerShell/v1.0/powershell.exe',
      ),
      ['-NoProfile', '-Command', script],
      { encoding: 'utf8', windowsHide: true },
    ).trim() === 'open'
  );
}

function nativeInfo(processId: number, action: 'read' | 'text' | 'close'): string {
  const script = `Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
  $root=[System.Windows.Automation.AutomationElement]::RootElement
  $main=$root.FindFirst([System.Windows.Automation.TreeScope]::Children,[System.Windows.Automation.AndCondition]::new([System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ProcessIdProperty,${String(processId)}),[System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::AutomationIdProperty,'MainWindow')))
  if(!$main){exit 0}
  $window=$main.FindFirst([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::AutomationIdProperty,'AdvancedWindow'))
  if(!$window){exit 0}
  function FindId($id){$window.FindFirst([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::AutomationIdProperty,$id))}
  if('${action}' -eq 'read'){
    $tab=$window.FindFirst([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::NameProperty,'미디어 정보'))
    if(!$tab){exit 0}
    $tab.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Select()
    $read=FindId 'ReadMediaInfo'
    if(!$read){exit 0}
    $read.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
    'ready'
  } elseif('${action}' -eq 'close') {
    $window.GetCurrentPattern([System.Windows.Automation.WindowPattern]::Pattern).Close()
  } else {
    $details=FindId 'MediaDetails'
    if($details){$details.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).Current.Value}
  }`;
  return execFileSync(
    path.join(
      process.env.SystemRoot ?? 'C:/Windows',
      'System32/WindowsPowerShell/v1.0/powershell.exe',
    ),
    ['-NoProfile', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
    { encoding: 'utf8', windowsHide: true },
  ).trim();
}

test('VideoSlim controls native audio/video, reads media with packaged tools, changes media in one player, opens F5 and joins its child on app exit', async () => {
  if (!app) throw new Error('Electron did not start');
  const grid = page.getByRole('listbox', { name: '미디어 항목' });
  await grid.getByRole('option', { name: /통합 재생/ }).click();
  let controls = page.getByRole('region', { name: 'HongsPlayer 재생' });
  await controls.getByRole('button', { name: '고급 플레이어로 재생', exact: true }).click();
  await expect
    .poll(
      async () => {
        const current = await status();
        return (
          current.state === 'Playing' &&
          current.playedAudioBuffers > 0 &&
          current.displayedPictures > 0
        );
      },
      { timeout: 30000 },
    )
    .toBe(true);
  const child = (await status()).processId;
  expect(child).not.toBeNull();
  expect(
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0]!.webContents.getBackgroundThrottling(),
    ),
  ).toBe(false);
  await page.evaluate(() =>
    (
      globalThis as unknown as {
        videoSlim: { invoke: (channel: string, payload: unknown) => Promise<unknown> };
      }
    ).videoSlim.invoke('player:command', { command: 'advanced' }),
  );
  await expect.poll(() => nativeInfo(child!, 'read'), { timeout: 15000 }).toBe('ready');
  await expect.poll(() => nativeInfo(child!, 'text'), { timeout: 20000 }).toContain('h264');
  nativeInfo(child!, 'close');
  await controls.getByRole('button', { name: '재생 / 일시정지', exact: true }).click();
  await expect.poll(async () => (await status()).state).toBe('Paused');
  await page.evaluate(() =>
    (
      globalThis as unknown as {
        videoSlim: { invoke: (channel: string, payload: unknown) => Promise<unknown> };
      }
    ).videoSlim.invoke('player:command', { command: 'seek', value: 12000 }),
  );
  await expect.poll(async () => (await status()).timeMs).toBeGreaterThanOrEqual(11000);
  const subtitleTarget = (await status()).itemId;
  if (!subtitleTarget) throw new Error('Missing playing item');
  const cachedSubtitle = await app.evaluate(({ app }, itemId) => {
    const fileSystem = process.getBuiltinModule('fs');
    const paths = process.getBuiltinModule('path');
    const crypto = process.getBuiltinModule('crypto');
    const { DatabaseSync } = process.getBuiltinModule<'node:sqlite'>('node:sqlite');
    const directory = paths.join(app.getPath('userData'), 'online-subtitles');
    fileSystem.mkdirSync(directory, { recursive: true });
    const db = new DatabaseSync(paths.join(app.getPath('userData'), 'videoslim.sqlite'));
    try {
      const row = db.prepare('SELECT path FROM library_items WHERE id=?').get(itemId) as {
        path: string;
      };
      const canonical = fileSystem.realpathSync(row.path);
      const stat = fileSystem.statSync(canonical);
      const id = crypto.randomUUID();
      const text = '1\n00:00:00,000 --> 00:00:29,000\nNative online caption fixture\n';
      fileSystem.writeFileSync(paths.join(directory, id + '.srt'), text, { flag: 'wx' });
      db.prepare(
        'INSERT INTO online_subtitles(id,media_key,provider_file_id,source_size,source_mtime,disk_name,file_name,language,created_at) VALUES(?,?,?,?,?,?,?,?,?)',
      ).run(
        id,
        crypto.createHash('sha256').update(canonical.toLowerCase()).digest('hex'),
        42,
        stat.size,
        stat.mtimeMs,
        id + '.srt',
        'native-online.srt',
        'en',
        new Date().toISOString(),
      );
      return id;
    } finally {
      db.close();
    }
  }, subtitleTarget);
  const beforeSubtitle = await status();
  const applied = await page.evaluate(
    ({ itemId, subtitleId }) =>
      (
        globalThis as unknown as {
          videoSlim: {
            invoke: (channel: string, payload: unknown) => Promise<{ nativeApplied: boolean }>;
          };
        }
      ).videoSlim.invoke('subtitles:online.apply', { itemId, subtitleId, target: 'native' }),
    { itemId: subtitleTarget, subtitleId: cachedSubtitle },
  );
  expect(applied.nativeApplied).toBe(true);
  expect((await status()).processId).toBe(beforeSubtitle.processId);
  expect((await status()).state).toBe('Paused');
  expect(Math.abs((await status()).timeMs - beforeSubtitle.timeMs)).toBeLessThan(1000);
  const captionSession = (await status()).mediaSession;
  if (!captionSession) throw new Error('Missing playback session');
  const dualFrame = {
    itemId: subtitleTarget,
    mediaSession: captionSession,
    enabled: true,
    primary: 'Native original caption',
    secondary: '실시간 번역 자막',
    primaryX: 50,
    primaryY: 90,
    secondaryX: 50,
    secondaryY: 10,
    fontSize: 28,
  };
  await page.evaluate(
    (frame) =>
      (
        globalThis as unknown as {
          videoSlim: { invoke: (channel: string, payload: unknown) => Promise<unknown> };
        }
      ).videoSlim.invoke('player:dualCaption', frame),
    dualFrame,
  );
  expect((await status()).state).toBe('Paused');
  expect((await status()).processId).toBe(beforeSubtitle.processId);
  expect(Math.abs((await status()).timeMs - beforeSubtitle.timeMs)).toBeLessThan(1000);
  const staleFrame = await page.evaluate(
    (frame) =>
      (
        globalThis as unknown as {
          videoSlim: { invoke: (channel: string, payload: unknown) => Promise<unknown> };
        }
      ).videoSlim
        .invoke('player:dualCaption', frame)
        .then(
          () => 'unexpected success',
          (error: unknown) => (error instanceof Error ? error.message : String(error)),
        ),
    { ...dualFrame, mediaSession: 'stale-playback-session' },
  );
  expect(staleFrame).toContain('INVALID_STATE');
  await page.evaluate(
    (frame) =>
      (
        globalThis as unknown as {
          videoSlim: { invoke: (channel: string, payload: unknown) => Promise<unknown> };
        }
      ).videoSlim.invoke('player:dualCaption', frame),
    { ...dualFrame, enabled: false, primary: '', secondary: '' },
  );
  const savedPosition = await status();
  if (!savedPosition.itemId) throw new Error('Missing library item');
  const history = await page.evaluate(
    (id) =>
      (
        globalThis as unknown as {
          videoSlim: {
            invoke: (channel: string, payload: unknown) => Promise<{ positionMs: number }>;
          };
        }
      ).videoSlim.invoke('cinema:get', { id }),
    savedPosition.itemId,
  );
  expect(history.positionMs).toBeGreaterThanOrEqual(11000);
  await page.evaluate(
    (id) =>
      (
        globalThis as unknown as {
          videoSlim: { invoke: (channel: string, payload: unknown) => Promise<unknown> };
        }
      ).videoSlim.invoke('cinema:play', { id, resume: true }),
    savedPosition.itemId,
  );
  await expect
    .poll(async () => (await status()).timeMs)
    .toBeGreaterThanOrEqual(Math.max(0, history.positionMs - 1000));
  await controls.getByRole('combobox', { name: '고급 재생 배속' }).selectOption('1.5');
  await expect.poll(async () => (await status()).rate).toBeCloseTo(1.5, 2);
  await grid.getByRole('option', { name: /MKV 재생검증/ }).click();
  await controls.getByRole('button', { name: '고급 플레이어로 재생', exact: true }).click();
  await expect
    .poll(
      async () => {
        const current = await status();
        return (
          current.fileName === 'MKV 재생검증.mkv' &&
          current.state === 'Playing' &&
          current.displayedPictures > 0 &&
          current.playedAudioBuffers > 0
        );
      },
      { timeout: 30000 },
    )
    .toBe(true);
  expect((await status()).processId).toBe(child);
  await grid.getByRole('option', { name: /다른 영상/ }).click();
  await controls.getByRole('button', { name: '고급 플레이어로 재생', exact: true }).click();
  await expect.poll(async () => (await status()).fileName).toBe('다른 영상.mp4');
  expect((await status()).processId).toBe(child);
  await expect(
    page.getByRole('complementary', { name: '미디어 상세' }).locator('video'),
  ).toBeVisible();
  await page.getByRole('button', { name: '플레이어', exact: true }).click();
  controls = page.getByRole('region', { name: 'HongsPlayer 재생' });
  await expect(controls.getByRole('status')).toContainText('다른 영상.mp4');
  await page.keyboard.press('F5');
  await expect.poll(() => preferencesVisible(child!), { timeout: 15000 }).toBe(true);
  await controls.getByRole('button', { name: '재생 창 닫기', exact: true }).click();
  await expect.poll(async () => (await status()).running, { timeout: 20000 }).toBe(false);
  expect(
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0]!.webContents.getBackgroundThrottling(),
    ),
  ).toBe(true);
  await page.getByRole('button', { name: '라이브러리', exact: true }).click();
  await grid.getByRole('option', { name: /통합 재생/ }).click();
  await page.getByRole('button', { name: '고급 플레이어로 재생', exact: true }).click();
  await expect.poll(async () => (await status()).state, { timeout: 30000 }).toBe('Playing');
  const last = (await status()).processId!;
  await app.close();
  closed = true;
  await expect
    .poll(
      () => {
        try {
          process.kill(last, 0);
          return true;
        } catch {
          return false;
        }
      },
      { timeout: 20000 },
    )
    .toBe(false);
});
