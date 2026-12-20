/**
 * 유튜브 플레이어와 주고받는 postMessage 형식 (순수 함수).
 * 명령은 JSON 문자열로 보내고, 현재 재생 시각은 infoDelivery 메시지에서 읽는다.
 */

export type PlayerFunc = 'playVideo' | 'pauseVideo' | 'seekTo' | 'addEventListener';

/** 플레이어에게 명령을 보내는 메시지 */
export function playerCommand(func: PlayerFunc, args: unknown[] = []): string {
  return JSON.stringify({ event: 'command', func, args });
}

/** 플레이어가 정보를 보내도록 청취를 요청하는 메시지 */
export const LISTENING_MESSAGE = JSON.stringify({
  event: 'listening',
  id: 'videoslim-youtube',
  channel: 'widget',
});

export type YouTubeEvent =
  | { type: 'ready' }
  | { type: 'error'; code: number }
  | { type: 'blocked' }
  | { type: 'state'; state: number }
  | { type: 'info'; time: number | null; duration: number | null };
function nonnegative(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}
export function parsePlayerEvent(data: unknown): YouTubeEvent | null {
  let raw: unknown = data;
  if (typeof data === 'string') {
    if (data.length > 65536) return null;
    try {
      raw = JSON.parse(data);
    } catch {
      return null;
    }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  if (value.event === 'onReady') return { type: 'ready' };
  if (value.event === 'onError' && Number.isInteger(value.info))
    return { type: 'error', code: value.info as number };
  if (value.event === 'onAutoplayBlocked') return { type: 'blocked' };
  if (
    value.event === 'onStateChange' &&
    typeof value.info === 'number' &&
    [-1, 0, 1, 2, 3, 5].includes(value.info)
  )
    return { type: 'state', state: value.info };
  if (value.event === 'infoDelivery' && value.info && typeof value.info === 'object') {
    const info = value.info as Record<string, unknown>;
    return {
      type: 'info',
      time: nonnegative(info.currentTime),
      duration: nonnegative(info.duration),
    };
  }
  return null;
}

export function youTubeErrorMessage(code: number): string {
  switch (code) {
    case 2:
      return '유튜브 영상 주소가 올바르지 않습니다.';
    case 5:
      return '유튜브 HTML5 플레이어에서 영상을 재생하지 못했습니다.';
    case 100:
      return '삭제되었거나 비공개인 영상입니다.';
    case 101:
    case 150:
      return '이 영상은 앱 안의 임베드 재생을 허용하지 않습니다. 브라우저에서 열어보세요.';
    case 153:
      return '유튜브가 앱의 재생 요청을 확인하지 못했습니다(153). 브라우저에서 열어보세요.';
    default:
      return '유튜브 재생에 실패했습니다. 브라우저에서 열거나 다시 시도하세요.';
  }
}

/** 플레이어 메시지에서 현재 재생 시각(초)을 꺼낸다. 관계없는 메시지는 null. */
export function currentTimeFromMessage(data: unknown): number | null {
  const event = parsePlayerEvent(data);
  return event?.type === 'info' ? event.time : null;
}
