import { BrowserWindow } from 'electron';
import fs from 'node:fs/promises';
import {
  annotationsSchema,
  paintAnnotations,
  type ImageAnnotation,
} from '../../../shared/imageAnnotations';
import { AppError } from '../AppError';

export type AnnotationRender = (
  input: string,
  output: string,
  annotations: ImageAnnotation[],
  width: number,
  height: number,
  referenceWidth: number,
  signal?: AbortSignal,
) => Promise<void>;
/** No preload, IPC bridge, network or user-provided executable HTML/JS. */
export class AnnotationRenderer {
  private readonly windows = new Set<BrowserWindow>();
  constructor(
    private readonly access: () => boolean,
    private readonly version: () => number,
  ) {}
  cancel(): void {
    for (const win of this.windows) if (!win.isDestroyed()) win.destroy();
    this.windows.clear();
  }
  render: AnnotationRender = async (input, output, raw, width, height, referenceWidth, signal) => {
    const annotations = annotationsSchema.parse(raw),
      epoch = this.version();
    const check = () => {
      if (!this.access() || epoch !== this.version()) throw new AppError('AUTH_REQUIRED');
      if (signal?.aborted) throw new AppError('CANCELLED');
    };
    check();
    if (
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      width < 1 ||
      height < 1 ||
      width > 16384 ||
      height > 16384 ||
      width * height > 32_000_000
    )
      throw new AppError(
        'INVALID_REQUEST',
        '주석 렌더링은 최대 3,200만 픽셀 및 한 변 16,384px까지 지원합니다.',
      );
    const png = await fs.readFile(input);
    check();
    const win = new BrowserWindow({
      show: false,
      width: 64,
      height: 64,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        offscreen: true,
        backgroundThrottling: false,
        partition: 'image-annotation-local',
      },
      backgroundColor: '#00000000',
    });
    this.windows.add(win);
    win.webContents.session.webRequest.onBeforeRequest((details, callback) =>
      callback({ cancel: !details.url.startsWith('data:') && details.url !== 'about:blank' }),
    );
    win.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) =>
      callback(false),
    );
    const abort = () => {
      if (!win.isDestroyed()) win.destroy();
    };
    signal?.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(abort, 30000);
    try {
      win.webContents.on('will-navigate', (event) => event.preventDefault());
      win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      const html = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:"><canvas id="canvas" width="${width}" height="${height}"></canvas><img id="source">`;
      await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
      check();
      const result: unknown = await win.webContents.executeJavaScript(
        `(async()=>{const image=document.getElementById('source');image.src=${JSON.stringify('data:image/png;base64,' + png.toString('base64'))};await image.decode();await document.fonts.ready;const canvas=document.getElementById('canvas'),ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.drawImage(image,0,0,${width},${height});(${paintAnnotations.toString()})(ctx,${JSON.stringify(annotations)},${width},${height},${referenceWidth});return canvas.toDataURL('image/png');})()`,
      );
      check();
      if (
        typeof result !== 'string' ||
        !result.startsWith('data:image/png;base64,') ||
        result.length > 180_000_000
      )
        throw new AppError('IMAGE_EDIT_FAILED', '주석 렌더링 결과를 확인할 수 없습니다.');
      await fs.writeFile(output, Buffer.from(result.slice(22), 'base64'));
      check();
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      this.windows.delete(win);
      abort();
    }
  };
}
