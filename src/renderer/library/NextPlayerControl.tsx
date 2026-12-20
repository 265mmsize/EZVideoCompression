import { useEffect, useState, type ReactNode } from 'react';
import type { PlayerCommand, PlayerStatus } from '../../shared/types/domain';
import { call, subscribe } from '../api';
import { errorText } from '../stores/appStore';
import { Button } from '../components/ui';
import { formatDuration } from '../format';
import { OnlineSubtitleDialog } from '../features/subtitles/OnlineSubtitleDialog';
import { NativeDualSubtitlePanel } from '../features/subtitles/NativeDualSubtitlePanel';
import { notifyNativeSubtitleApplied } from '../features/subtitles/nativeDualSubtitleStore';

export function NextPlayerControl({
  itemId = null,
  onOpen,
  onStatusChange,
}: {
  itemId?: string | null;
  onOpen?: () => void;
  onStatusChange?: (status: PlayerStatus | null) => void;
}): ReactNode {
  const [status, setStatus] = useState<PlayerStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [subtitleItem, setSubtitleItem] = useState<{
    itemId: string;
    mediaSession: string;
    fileName: string;
  } | null>(null);
  useEffect(() => {
    onStatusChange?.(status);
  }, [status, onStatusChange]);
  useEffect(() => {
    let alive = true;
    const off = subscribe('player:changed', (value) => {
      if (alive) setStatus(value);
    });
    void call('player:status')
      .then((value) => {
        if (alive) setStatus(value);
      })
      .catch((e: unknown) => {
        if (alive) setError(errorText(e));
      });
    return () => {
      alive = false;
      off();
    };
  }, []);
  const run = async (action: () => Promise<PlayerStatus>): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      setStatus(await action());
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const command = (value: PlayerCommand): void => {
    void run(() => call('player:command', value));
  };
  const connected = status?.running && status.ready;
  return (
    <section
      aria-label="HongsPlayer 재생"
      className="space-y-2 rounded border border-[var(--c-border)] p-3 text-sm"
    >
      <div className="flex flex-wrap items-center gap-2">
        {itemId && (
          <Button
            disabled={!status?.available || busy}
            onClick={() => {
              onOpen?.();
              void run(() => call('player:open', { itemId }));
            }}
          >
            고급 플레이어로 재생
          </Button>
        )}
        <Button
          disabled={!status?.available || busy}
          onClick={() => command({ command: 'preferences' })}
        >
          재생 환경설정 (F5)
        </Button>
        {status?.running && (
          <>
            <Button
              disabled={
                !connected ||
                busy ||
                !status.itemId ||
                !['Playing', 'Paused'].includes(status.state)
              }
              onClick={() => {
                if (status.itemId && status.mediaSession)
                  setSubtitleItem({
                    itemId: status.itemId,
                    mediaSession: status.mediaSession,
                    fileName: status.fileName,
                  });
              }}
            >
              현재 영상 온라인 자막
            </Button>
            <Button disabled={!connected || busy} onClick={() => command({ command: 'focus' })}>
              재생 창 보기
            </Button>
            <Button disabled={busy} onClick={() => void run(() => call('player:close'))}>
              재생 창 닫기
            </Button>
          </>
        )}
      </div>
      {subtitleItem &&
        subtitleItem.itemId === status?.itemId &&
        subtitleItem.mediaSession === status.mediaSession && (
          <OnlineSubtitleDialog
            key={`online-subtitles:${subtitleItem.itemId}:${subtitleItem.mediaSession}`}
            itemId={subtitleItem.itemId}
            initialQuery={subtitleItem.fileName}
            target="native"
            onApplied={(document) => {
              notifyNativeSubtitleApplied(
                subtitleItem.itemId,
                subtitleItem.mediaSession,
                document.id,
              );
            }}
            onClose={() => setSubtitleItem(null)}
          />
        )}
      {status?.running && status.itemId && (
        <NativeDualSubtitlePanel
          key={`dual-subtitles:${status.itemId}:${status.mediaSession ?? ''}`}
          itemId={status.itemId}
          mediaSession={status.mediaSession ?? ''}
        />
      )}
      {status?.running && (
        <>
          <p role="status">
            {!connected
              ? '재생기 연결 중…'
              : `${status.fileName || '미디어를 선택하세요'} · ${status.state === 'Playing' ? '재생 중' : status.state === 'Paused' ? '일시정지' : status.state === 'Opening' ? '여는 중' : status.state === 'Error' ? '재생 오류' : '준비'}`}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button disabled={!connected || busy} onClick={() => command({ command: 'playPause' })}>
              재생 / 일시정지
            </Button>
            <Button disabled={!connected || busy} onClick={() => command({ command: 'stop' })}>
              재생 정지
            </Button>
            <Button
              disabled={!connected || busy || !status.fileName}
              onClick={() => command({ command: 'advanced' })}
            >
              자막·북마크·프레임 분석
            </Button>
            <label>
              배속{' '}
              <select
                aria-label="고급 재생 배속"
                disabled={!connected || busy || !['Playing', 'Paused'].includes(status.state)}
                value={status.rate.toFixed(1)}
                onChange={(e) => command({ command: 'rate', value: Number(e.target.value) })}
              >
                {Array.from({ length: 40 }, (_, i) => ((i + 1) / 10).toFixed(1)).map((rate) => (
                  <option key={rate} value={rate}>
                    {rate}x
                  </option>
                ))}
              </select>
            </label>
            <label>
              볼륨{' '}
              <input
                type="range"
                aria-label="고급 재생 볼륨"
                min="0"
                max="100"
                disabled={!connected || busy}
                value={status.volume}
                onChange={(e) => command({ command: 'volume', value: Number(e.target.value) })}
              />
            </label>
            <Button
              disabled={!connected || busy}
              onClick={() => command({ command: 'mute', value: !status.muted })}
            >
              {status.muted ? '음소거 해제' : '음소거'}
            </Button>
          </div>
          <div className="flex gap-2 items-center">
            <input
              className="min-w-0 flex-1"
              type="range"
              aria-label="고급 재생 위치"
              min="0"
              max={Math.max(0, status.durationMs)}
              step="1000"
              disabled={!connected || busy || !status.canSeek}
              value={Math.min(status.timeMs, status.durationMs)}
              onChange={(e) => command({ command: 'seek', value: Number(e.target.value) })}
            />
            <span>
              {formatDuration(status.timeMs / 1000)} / {formatDuration(status.durationMs / 1000)}
            </span>
          </div>
        </>
      )}
      <p className="text-xs text-[var(--c-muted)]">
        영상·소리는 통합 재생 창에서 출력됩니다. 배속·A-B 반복·자막·북마크·정밀 프레임 분석을 사용할
        수 있습니다.
      </p>
      {status && !status.available && <p>{status.reason}</p>}
      {(error || status?.error) && (
        <p role="alert" className="text-[var(--c-danger)]">
          {error ?? status?.error}
        </p>
      )}
    </section>
  );
}
