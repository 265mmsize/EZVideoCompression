import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron, expect, test } from '@playwright/test';
import type { VideoSlimApi } from '../../src/shared/contracts/ipc';
import { captureOptionsSchema } from '../../src/shared/capture';

test('scrolls only an owned fixture window and stitches its viewport', async () => {
  test.skip(process.platform !== 'win32', 'Windows window messaging');
  test.setTimeout(90000);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'capture-scroll-')),
    bin = path.resolve('resources/binaries/win32-x64');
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
      '--disable-smooth-scrolling',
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
    const main = await app.firstWindow();
    await main.waitForLoadState();
    const fixtureData = await app.evaluate(
      async ({ BrowserWindow, desktopCapturer, nativeImage }) => {
        const fixture = new BrowserWindow({
          x: 60,
          y: 100,
          width: 640,
          height: 500,
          show: true,
          webPreferences: {
            sandbox: true,
            contextIsolation: true,
            nodeIntegration: false,
            partition: 'test-scroll-fixture',
            backgroundThrottling: false,
          },
        });
        await fixture.loadURL(
          'data:text/html,' +
            encodeURIComponent(
              `<!doctype html><style>*{margin:0}html{overflow-y:scroll}canvas{display:block;width:600px;height:3000px}</style><canvas width="600" height="3000"></canvas><script>const c=document.querySelector('canvas'),x=c.getContext('2d'),d=x.createImageData(600,3000);let s=42;for(let i=0;i<d.data.length;i+=4){s=(Math.imul(s,1664525)+1013904223)>>>0;d.data[i]=s>>>24;d.data[i+1]=s>>>16;d.data[i+2]=s>>>8;d.data[i+3]=255}x.putImageData(d,0,0)</script>`,
            ),
        );
        const handle = fixture.getNativeWindowHandle();
        const id = `window:${handle.readUInt32LE(0)}:0`;
        desktopCapturer.getSources = async () => [
          {
            id,
            display_id: '',
            name: 'Owned scroll fixture',
            thumbnail: await fixture.webContents.capturePage(),
            appIcon: nativeImage.createEmpty(),
          },
        ];
        const initial = await fixture.webContents.capturePage(),
          size = initial.getSize();
        (globalThis as unknown as { scrollInitial: Electron.NativeImage }).scrollInitial = initial;
        return { source: id, id: fixture.id, size };
      },
    );
    const source = fixtureData.source;
    const template = fs
      .readFileSync('src/main/services/image/WindowsCaptureTools.ts', 'utf8')
      .split('const SCRIPT = String.raw`')[1]
      ?.split('`;')[0];
    if (!template) throw Error('helper missing');
    const payload = Buffer.from(
      JSON.stringify({
        handle: source.split(':')[1],
        action: 'inspect',
        expectedPid: 0,
        point: { x: 0.5, y: 0.5 },
      }),
    ).toString('base64');
    const diagnostic = spawnSync(
      path.join(
        process.env.SystemRoot ?? 'C:\\Windows',
        'System32/WindowsPowerShell/v1.0/powershell.exe',
      ),
      [
        '-NoProfile',
        '-EncodedCommand',
        Buffer.from(template.replace('__PAYLOAD__', payload), 'utf16le').toString('base64'),
      ],
      { encoding: 'utf8', windowsHide: true, timeout: 20000 },
    );
    expect(diagnostic.status, diagnostic.stderr).toBe(0);
    const options = captureOptionsSchema.parse({ mode: 'scroll', scrollFrames: 3 });
    const overlayPending = app.waitForEvent('window');
    const taking = main
      .evaluate(
        async (args) =>
          (globalThis as unknown as { videoSlim: VideoSlimApi }).videoSlim.invoke('capture:take', {
            sourceId: args.source,
            delaySec: 0,
            hideApp: false,
            options: args.options,
          }),
        { source, options },
      )
      .then(
        (result) => ({ result, error: null }),
        (error: unknown) => ({ result: null, error: String(error) }),
      );
    const overlay = await Promise.race([
      overlayPending,
      taking.then((t) => {
        if (t.error) throw Error(t.error);
        return overlayPending;
      }),
    ]);
    await overlay.locator('#view').waitFor();
    const bounds = await overlay.locator('#view').boundingBox();
    if (!bounds) throw Error('overlay missing');
    await overlay.mouse.move(bounds.x + bounds.width * 0.1, bounds.y + bounds.height * 0.1);
    await overlay.mouse.down();
    await overlay.mouse.move(bounds.x + bounds.width * 0.8, bounds.y + bounds.height * 0.8);
    await overlay.mouse.up();
    try {
      await overlay.keyboard.press('Enter');
    } catch (error) {
      if (!overlay.isClosed()) throw error;
    }
    const taken = await taking;
    expect(taken.error).toBeNull();
    const result = taken.result;
    if (!result) throw Error('capture missing');
    expect(result.height).toBeGreaterThan(
      Math.round(fixtureData.size.height * 0.8) - Math.round(fixtureData.size.height * 0.1),
    );
    expect(fs.existsSync(result.path)).toBe(true);
    const pixelsMatch = await app.evaluate(
      async ({ BrowserWindow, nativeImage }, args) => {
        const win = BrowserWindow.fromId(args.id);
        if (!win) throw Error('fixture closed');
        const first = (globalThis as unknown as { scrollInitial: Electron.NativeImage })
          .scrollInitial;
        const size = first.getSize(),
          rect = {
            x: Math.round(size.width * 0.1),
            y: Math.round(size.height * 0.1),
            width: Math.round(size.width * 0.8) - Math.round(size.width * 0.1),
            height: Math.round(size.height * 0.8) - Math.round(size.height * 0.1),
          };
        const last = (await win.webContents.capturePage()).crop(rect),
          output = nativeImage.createFromPath(args.path);
        return {
          first: output
            .crop({ x: 0, y: 0, width: rect.width, height: rect.height })
            .toBitmap()
            .equals(first.crop(rect).toBitmap()),
          last: output
            .crop({
              x: 0,
              y: output.getSize().height - rect.height,
              width: rect.width,
              height: rect.height,
            })
            .toBitmap()
            .equals(last.toBitmap()),
        };
      },
      { id: fixtureData.id, path: result.path },
    );
    expect(pixelsMatch).toEqual({ first: true, last: true });
  } finally {
    await app.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
