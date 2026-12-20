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

let app: ElectronApplication,
  page: Page,
  work = '';
const outputStats = async (): Promise<{ rms: number; peak: number }> =>
  page.evaluate(`(()=>{
 const a=window.__dspAnalysers.find(n=>n.context.state!=='closed');if(!a)return {rms:0,peak:0};
 const data=new Float32Array(a.fftSize);a.getFloatTimeDomainData(data);let power=0,peak=0;
 for(const v of data){power+=v*v;peak=Math.max(peak,Math.abs(v));}return {rms:Math.sqrt(power/data.length),peak};
})()`);
test.beforeAll(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'vslim-dsp-'));
  const files = ['voice', 'quiet', 'loud', 'stereo'].map((name) => path.join(work, `${name}.wav`));
  const expressions = [
    '0.2*sin(2*PI*2200*t)',
    '0.02*sin(2*PI*2200*t)',
    '0.7*sin(2*PI*2200*t)',
    '0.2*sin(2*PI*440*t)|0.2*sin(2*PI*880*t)',
  ];
  for (let i = 0; i < files.length; i++)
    execFileSync(process.env['FFMPEG_PATH'] ?? 'ffmpeg', [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      `aevalsrc=${expressions[i]}:s=48000:d=120`,
      '-c:a',
      'pcm_s16le',
      files[i] ?? '',
    ]);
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
  await app.evaluate(({ BrowserWindow }) => {
    for (const win of BrowserWindow.getAllWindows()) win.webContents.setAudioMuted(true);
  });
  await app.evaluate(({ dialog }, paths) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: paths });
  }, files);
  // Observe real output nodes; do not replace DSP processing or its parameters.
  await page.evaluate(`(()=>{
   window.__dspAnalysers=[];const Native=window.AudioContext;
   window.AudioContext=class extends Native {createAnalyser(){const node=super.createAnalyser();window.__dspAnalysers.push(node);return node;}};
  })()`);
  await page.getByRole('button', { name: '뮤직', exact: true }).click();
  await page.getByRole('tab', { name: '음악 파일', exact: true }).click();
  await page.getByRole('button', { name: '음악 파일 열기', exact: true }).click();
});
test.afterAll(async () => {
  await app.close();
  if (work) fs.rmSync(work, { recursive: true, force: true });
});
const controls = () => page.getByRole('region', { name: 'Hongs Spatial 음향 효과' });
async function choose(name: string): Promise<void> {
  await page
    .getByRole('list', { name: '음악 목록' })
    .getByRole('button')
    .filter({ hasText: name })
    .dblclick();
  // Wait for the new source, not the previous analyser window or a partial startup buffer.
  await expect
    .poll(() =>
      page
        .getByLabel('음악 재생 컨트롤')
        .evaluate(
          (el: {
            currentTime: number;
            currentSrc: string;
            src: string;
            readyState: number;
            paused: boolean;
          }) =>
            el.currentSrc === el.src && el.readyState >= 2 && !el.paused && el.currentTime > 0.15,
        ),
    )
    .toBe(true);
  await expect.poll(() => outputStats().then((value) => value.rms)).toBeGreaterThan(0.001);
}
async function configure(flags: {
  voice?: boolean;
  normalize?: boolean;
  limiter?: boolean;
  spatial?: boolean;
}): Promise<void> {
  await controls().getByRole('checkbox', { name: '자체 DSP 사용', exact: true }).check();
  for (const [key, label] of [
    ['voice', '음성 강조'],
    ['normalize', '음량 평준화'],
    ['limiter', '피크 리미터'],
    ['spatial', '헤드폰 공간음향'],
  ] as const)
    await controls()
      .getByRole('checkbox', { name: label, exact: true })
      .setChecked(flags[key] ?? false);
}
test('emphasizes the actual voice band and bypasses cleanly without restarting playback', async () => {
  await choose('voice.wav');
  const baseline = await outputStats();
  await configure({ voice: true });
  await controls().getByRole('slider', { name: '음성 강조 강도' }).focus();
  await page.keyboard.press('End');
  await expect
    .poll(() => outputStats().then((value) => value.rms))
    .toBeGreaterThan(baseline.rms * 1.4);
  const before = await page
    .getByLabel('음악 재생 컨트롤')
    .evaluate((el: { currentTime: number }) => el.currentTime);
  await controls().getByRole('checkbox', { name: '자체 DSP 사용', exact: true }).uncheck();
  await expect
    .poll(() => outputStats().then((value) => Math.abs(value.rms - baseline.rms) / baseline.rms))
    .toBeLessThan(0.1);
  expect(
    await page
      .getByLabel('음악 재생 컨트롤')
      .evaluate((el: { currentTime: number }) => el.currentTime),
  ).toBeGreaterThan(before);
});
test('raises quiet audio and reduces the measured loud-to-quiet level difference', async () => {
  await controls().getByRole('button', { name: '음향 효과 초기화', exact: true }).click();
  await choose('quiet.wav');
  const quietDry = await outputStats();
  await configure({ normalize: true });
  await expect
    .poll(() => outputStats().then((value) => value.rms))
    .toBeGreaterThan(quietDry.rms * 1.25);
  const quietWet = await outputStats();
  await choose('loud.wav');
  await expect.poll(() => outputStats().then((value) => value.rms / quietWet.rms)).toBeLessThan(20);
});
test('limits overdriven samples and restores the original signal when disabled', async () => {
  await choose('loud.wav');
  await controls().getByRole('button', { name: '음향 효과 초기화', exact: true }).click();
  if (!(await page.getByRole('combobox', { name: '음악 이퀄라이저 프리셋' }).isVisible()))
    await page.getByText('10밴드 이퀄라이저', { exact: true }).click();
  await page.getByRole('slider', { name: '음악 EQ 2000 Hz', exact: true }).focus();
  await page.keyboard.press('End');
  await expect.poll(() => outputStats().then((value) => value.peak)).toBeGreaterThan(1.3);
  await configure({ limiter: true });
  await controls().getByRole('slider', { name: '리미터 피크 상한' }).focus();
  await page.keyboard.press('Home');
  await expect.poll(() => outputStats().then((value) => value.peak)).toBeLessThan(0.254);
  expect((await outputStats()).rms).toBeGreaterThan(0.001);
  await controls().getByRole('checkbox', { name: '자체 DSP 사용', exact: true }).uncheck();
  await expect.poll(() => outputStats().then((value) => value.peak)).toBeGreaterThan(1.3);
});
test('renders cross-ear spatial content and persists shared settings across screens and reload', async () => {
  if (!(await page.getByRole('combobox', { name: '음악 이퀄라이저 프리셋' }).isVisible()))
    await page.getByText('10밴드 이퀄라이저', { exact: true }).click();
  await page.getByRole('combobox', { name: '음악 이퀄라이저 프리셋' }).selectOption('평탄');
  await controls().getByRole('button', { name: '음향 효과 초기화', exact: true }).click();
  await choose('stereo.wav');
  await page.evaluate(`(()=>{
   const a=window.__dspAnalysers.find(n=>n.context.state!=='closed'),c=a.context,s=c.createChannelSplitter(2);
   const left=c.createAnalyser(),right=c.createAnalyser();left.fftSize=right.fftSize=4096;left.smoothingTimeConstant=right.smoothingTimeConstant=0;
   a.connect(s);s.connect(left,0);s.connect(right,1);window.__spatialRight=right;
  })()`);
  const right440 = async (): Promise<number> =>
    page.evaluate(
      `(()=>{const a=window.__spatialRight,bins=new Float32Array(a.frequencyBinCount);a.getFloatFrequencyData(bins);const i=Math.round(440*a.fftSize/a.context.sampleRate);return Math.max(-200,...Array.from(bins.slice(i-1,i+2)));})()`,
    );
  await expect.poll(right440).toBeLessThan(-50);
  const baseline = await right440();
  await configure({ spatial: true });
  await controls().getByRole('slider', { name: '공간음향 강도' }).focus();
  await page.keyboard.press('End');
  await expect.poll(right440).toBeGreaterThan(baseline + 10);
  await page
    .getByRole('navigation', { name: '주 메뉴' })
    .getByRole('button', { name: '설정', exact: true })
    .click();
  await expect(
    controls().getByRole('checkbox', { name: '자체 DSP 사용', exact: true }),
  ).toBeChecked();
  await expect(controls().getByRole('slider', { name: '공간음향 강도' })).toHaveValue('100');
  await expect
    .poll(() => page.evaluate("window.__dspAnalysers.filter(n=>n.context.state!=='closed').length"))
    .toBe(0);
  await page.reload();
  await expect(
    controls().getByRole('checkbox', { name: '헤드폰 공간음향', exact: true }),
  ).toBeChecked();
  await expect(controls().getByRole('slider', { name: '공간음향 강도' })).toHaveValue('100');
});
