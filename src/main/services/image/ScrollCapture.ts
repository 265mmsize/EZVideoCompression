import { BrowserWindow, nativeImage, screen, type NativeImage } from 'electron';
import { scrollOffset } from '../../../shared/scrollStitch';
import { AppError } from '../AppError';
import { windowsCaptureTool } from './WindowsCaptureTools';

export async function captureScroll(
  sourceId: string,
  first: NativeImage,
  region: { x: number; y: number; width: number; height: number },
  fullSize: { width: number; height: number },
  pid: number,
  maxFrames: number,
  grab: () => Promise<NativeImage>,
  signal: AbortSignal,
): Promise<NativeImage> {
  const display = screen.getPrimaryDisplay().workArea;
  const win = new BrowserWindow({
    x: display.x + display.width - 330,
    y: display.y + 16,
    width: 310,
    height: 110,
    show: false,
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      partition: 'capture-progress-local',
    },
  });
  win.webContents.session.webRequest.onBeforeRequest((d, done) =>
    done({ cancel: !d.url.startsWith('data:') && d.url !== 'about:blank' }),
  );
  win.webContents.session.setPermissionRequestHandler((_w, _p, done) => done(false));
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  const close = () => {
    if (!win.isDestroyed()) win.destroy();
  };
  signal.addEventListener('abort', close, { once: true });
  const check = async () => {
    if (signal.aborted || win.isDestroyed()) throw new AppError('CANCELLED');
    if (await win.webContents.executeJavaScript('window.cancelCapture===true'))
      throw new AppError('CANCELLED');
  };
  try {
    await win.loadURL(
      'data:text/html;charset=utf-8,' +
        encodeURIComponent(
          `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none';script-src 'unsafe-inline';style-src 'unsafe-inline'"><style>body{background:#1d2030;color:white;font:14px 'Malgun Gothic';padding:8px}button{float:right;padding:8px;background:#7161c6;color:white;border:0;border-radius:6px}</style><button onclick="window.cancelCapture=true">취소</button><p id="status">스크롤 캡처 준비 중…</p>`,
        ),
    );
    win.showInactive();
    const { width, height } = region;
    if (width * height > 8_000_000)
      throw new AppError('CAPTURE_FAILED', '스크롤 본문 영역은 최대 800만 픽셀까지 선택하세요.');
    let previous = first.toBitmap(),
      totalHeight = height,
      moved = false;
    const strips: Buffer[] = [previous];
    for (let frame = 1; frame < maxFrames; frame++) {
      await check();
      await windowsCaptureTool(sourceId, 'scroll', signal, pid, {
        x: (region.x + width / 2) / fullSize.width,
        y: (region.y + height / 2) / fullSize.height,
      });
      await new Promise((r) => setTimeout(r, 300));
      let current: Buffer = Buffer.alloc(0);
      let stable = false;
      for (let sample = 0; sample < 12; sample++) {
        await check();
        const full = await grab();
        if (full.getSize().width !== fullSize.width || full.getSize().height !== fullSize.height)
          throw new AppError('CAPTURE_FAILED', '캡처 중 창 크기가 변경되었습니다.');
        const next = full.crop(region).toBitmap();
        if (current.length && current.equals(next)) {
          current = next;
          stable = true;
          break;
        }
        current = next;
        await new Promise((r) => setTimeout(r, 100));
      }
      if (!stable)
        throw new AppError(
          'CAPTURE_FAILED',
          '스크롤 화면이 계속 움직입니다. 영상이나 애니메이션을 제외하고 다시 선택하세요.',
        );
      const offset = scrollOffset(previous, current, width, height);
      if (offset === 0) break;
      if (offset === null)
        throw new AppError(
          'CAPTURE_FAILED',
          '스크롤 화면을 정확하게 연결할 수 없습니다. 움직이는 영상·고정 메뉴를 제외한 본문 영역을 선택하세요.',
        );
      if (totalHeight + offset > 16384 || width * (totalHeight + offset) > 32_000_000)
        throw new AppError(
          'CAPTURE_FAILED',
          '스크롤 결과가 최대 이미지 크기를 초과했습니다. 범위를 줄이세요.',
        );
      strips.push(Buffer.from(current.subarray((height - offset) * width * 4)));
      totalHeight += offset;
      previous = current;
      moved = true;
      await win.webContents.executeJavaScript(
        `document.querySelector('#status').textContent=${JSON.stringify(`스크롤 ${frame + 1}/${maxFrames} · ${width}×${totalHeight}`)}`,
      );
    }
    await check();
    if (!moved)
      throw new AppError(
        'CAPTURE_FAILED',
        '선택한 창이 스크롤되지 않았습니다. 스크롤 가능한 본문을 선택하세요.',
      );
    return nativeImage.createFromBitmap(Buffer.concat(strips), {
      width,
      height: totalHeight,
      scaleFactor: 1,
    });
  } catch (error) {
    if (signal.aborted) throw new AppError('CANCELLED');
    throw error;
  } finally {
    signal.removeEventListener('abort', close);
    close();
  }
}
