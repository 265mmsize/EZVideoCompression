import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { includeCaptureCursor } from './CaptureCursor';
import { windowsCaptureTool } from './WindowsCaptureTools';
import { captureScroll } from './ScrollCapture';
import { captureOptionsSchema, type CaptureOptions } from '../../../shared/capture';
import { selectCaptureRegion } from './CaptureOverlay';
/**
 * 화면·창 캡처. Electron desktopCapturer 의 썸네일을 화면 해상도로 요청해 PNG 로 저장한다.
 *
 * - 캡처는 앱 전용 보관함에 저장한다. 사용자 파일은 덮어쓰지 않는다.
 * - 캡처 전 앱 창을 최소화할 수 있다 (앱 자신이 찍히지 않도록). 캡처 뒤 창을 복원한다.
 * - 네트워크 전송 없음. 캡처 파일은 사용자의 폴더에만 남는다.
 */
import fs from 'node:fs';
import { desktopCapturer, screen, type NativeImage } from 'electron';
import type { CaptureResult, CaptureSource } from '../../../shared/types/domain';
import { AppError } from '../AppError';
import type { Logger } from '../../platform/logger';

export interface CaptureDeps {
  /** 캡처 파일을 둘 폴더 (예: <Pictures>/VideoSlim 캡처) */
  dir: string;
  canAccess?: () => boolean;
  epoch?: () => number;
  logger: Logger;
  /** 앱 창 숨기기·복원 (창이 없으면 아무것도 하지 않는다) */
  hideApp: () => void;
  showApp: () => void;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
}

const LIST_THUMB = { width: 320, height: 200 };

export class ScreenCaptureService {
  private active: AbortController | null = null;
  cancel(): void {
    this.active?.abort();
  }
  constructor(private readonly deps: CaptureDeps) {}

  async sources(): Promise<CaptureSource[]> {
    const list = await desktopCapturer.getSources({
      types: ['screen', 'window'],
      thumbnailSize: LIST_THUMB,
      fetchWindowIcons: false,
    });
    // 썸네일이 아직 비어 있어도(화면 갱신 직후 등) 대상 자체는 보여 준다. 빈 썸네일은 빈 문자열로 표시한다.
    return list.map((s) => ({
      id: s.id,
      name: s.name,
      kind: s.id.startsWith('screen:') ? 'screen' : 'window',
      thumbnailDataUrl: s.thumbnail.isEmpty() ? '' : s.thumbnail.toDataURL(),
    }));
  }

  async take(
    sourceId: string,
    delaySec: number,
    hideApp: boolean,
    rawOptions?: CaptureOptions,
  ): Promise<CaptureResult> {
    if (this.active) throw new AppError('INVALID_STATE', '캡처가 진행 중입니다.');
    const options = captureOptionsSchema.parse(rawOptions ?? {});
    const epoch = this.deps.epoch?.();
    const controller = new AbortController();
    this.active = controller;
    const check = () => {
      if (controller.signal.aborted) throw new AppError('CANCELLED');
      if (this.deps.canAccess?.() === false || epoch !== this.deps.epoch?.())
        throw new AppError('AUTH_REQUIRED');
    };
    const sleep = this.deps.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
    try {
      check();
      if (hideApp) this.deps.hideApp();
      // 창을 숨겼으면 화면이 갱신될 시간을 조금 준다
      const waitMs = Math.max(delaySec * 1000, hideApp ? 600 : 0);
      if (waitMs > 0) {
        for (let elapsed = 0; elapsed < waitMs; elapsed += 100) {
          check();
          await sleep(Math.min(100, waitMs - elapsed));
        }
      }
      check();
      // 화면 갱신 직후에는 빈 이미지가 올 수 있어 짧게 몇 번 다시 시도한다
      let image = await this.grab(sourceId);
      for (let attempt = 0; attempt < 3 && image.isEmpty(); attempt++) {
        await sleep(300);
        image = await this.grab(sourceId);
      }
      check();
      const grabbed = image.getSize();
      if (image.isEmpty() || !grabbed.width || !grabbed.height)
        throw new AppError('CAPTURE_FAILED', '빈 이미지가 돌아왔습니다.');
      if (grabbed.width * grabbed.height > 32_000_000)
        throw new AppError('CAPTURE_FAILED', '캡처 이미지가 최대 크기를 초과합니다.');
      if (options.includeCursor) {
        if (!sourceId.startsWith('screen:'))
          throw new AppError(
            'INVALID_REQUEST',
            '커서 포함은 화면/영역 캡처에서 사용할 수 있습니다.',
          );
        const display = (
          await desktopCapturer.getSources({
            types: ['screen'],
            thumbnailSize: { width: 0, height: 0 },
          })
        ).find((s) => s.id === sourceId)?.display_id;
        if (display) image = await includeCaptureCursor(image, display, controller.signal);
        check();
      }
      if (options.mode !== 'source') {
        const windowMode = options.mode === 'unit' || options.mode === 'scroll';
        if (windowMode !== sourceId.startsWith('window:'))
          throw new AppError(
            'INVALID_REQUEST',
            windowMode ? '단위/스크롤 캡처는 창을 선택하세요.' : '영역 캡처는 화면을 선택하세요.',
          );
        const source = (
          await desktopCapturer.getSources({
            types: [windowMode ? 'window' : 'screen'],
            thumbnailSize: { width: 0, height: 0 },
          })
        ).find((s) => s.id === sourceId);
        const details = windowMode
          ? await windowsCaptureTool(sourceId, 'inspect', controller.signal)
          : null;
        if (options.mode === 'unit' && !details?.units.length)
          throw new AppError(
            'CAPTURE_FAILED',
            '이 창은 개별 컨트롤 영역을 제공하지 않습니다. 사각 영역 캡처를 사용하세요.',
          );
        const fullSize = image.getSize();
        const selection: {
          region: { x: number; y: number; width: number; height: number } | null;
        } = { region: null };
        image = await selectCaptureRegion(
          image,
          source?.display_id,
          options.mode === 'scroll' ? { ...options, mode: 'rectangle', border: false } : options,
          controller.signal,
          details?.units ?? [],
          (rect) => {
            selection.region = rect;
          },
        );
        check();
        if (options.mode === 'scroll' && selection.region && details)
          image = await captureScroll(
            sourceId,
            image,
            selection.region,
            fullSize,
            details.pid,
            options.scrollFrames,
            () => this.grab(sourceId),
            controller.signal,
          );
        check();
      }
      const size = image.getSize();
      if (image.isEmpty() || size.width === 0 || size.height === 0) {
        throw new AppError('CAPTURE_FAILED', '빈 이미지가 돌아왔습니다');
      }
      if (size.width > 16384 || size.height > 16384 || size.width * size.height > 32_000_000)
        throw new AppError('CAPTURE_FAILED', '캡처 이미지가 최대 크기를 초과합니다.');
      fs.mkdirSync(this.deps.dir, { recursive: true });
      const finalPath = path.join(this.deps.dir, `capture-${randomUUID()}.png`);
      fs.writeFileSync(finalPath, image.toPNG(), { flag: 'wx' });
      const sizeBytes = fs.statSync(finalPath).size;
      this.deps.logger.info('screen captured', { sourceId, finalPath, ...size });
      return { path: finalPath, width: size.width, height: size.height, sizeBytes };
    } finally {
      this.active = null;
      if (hideApp) this.deps.showApp();
    }
  }

  /** 화면 전체 해상도(배율 반영)로 썸네일을 요청해 캡처 이미지로 쓴다 */
  private async grab(sourceId: string): Promise<NativeImage> {
    const displays = screen.getAllDisplays();
    const maxW = Math.max(...displays.map((d) => Math.ceil(d.size.width * d.scaleFactor)), 1);
    const maxH = Math.max(...displays.map((d) => Math.ceil(d.size.height * d.scaleFactor)), 1);
    const kind = sourceId.startsWith('screen:') ? 'screen' : 'window';
    const list = await desktopCapturer.getSources({
      types: [kind],
      thumbnailSize: { width: maxW, height: maxH },
      fetchWindowIcons: false,
    });
    const src = list.find((s) => s.id === sourceId);
    if (!src)
      throw new AppError('CAPTURE_FAILED', '캡처 대상을 찾을 수 없습니다 (창이 닫혔을 수 있음)');
    return src.thumbnail;
  }
}
