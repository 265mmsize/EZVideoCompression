import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '../components/ui';
import { PageHeader } from '../design-system/PageHeader';
import { formatDuration } from '../format';
import { call } from '../api';
import { errorText, setSettingsLocal } from '../stores/appStore';
import {
  LISTENING_MESSAGE,
  parsePlayerEvent,
  playerCommand,
  youTubeErrorMessage,
  type PlayerFunc,
} from './playerMessages';
import {
  EMBED_ORIGIN,
  MAX_YOUTUBE_START_SEC,
  embedUrl,
  parseYouTubeUrl,
  watchUrl,
  type YouTubeTarget,
} from './youtubeUrl';

const DRAFT_KEY = 'videoslim.youtube.draft';
function draft(): string {
  try {
    return sessionStorage.getItem(DRAFT_KEY) ?? '';
  } catch {
    return '';
  }
}

export function YouTubePage({
  embedEnabled,
  onOpenBrowser,
  onOpenSettings,
}: {
  embedEnabled: boolean;
  onOpenBrowser?: () => void;
  onOpenSettings: () => void;
}): ReactNode {
  const [text, setText] = useState(draft);
  const [target, setTarget] = useState<YouTubeTarget | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [phase, setPhase] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [attempt, setAttempt] = useState(0);
  const [now, setNow] = useState(0);
  const [duration, setDuration] = useState<number | null>(null);
  const [enabling, setEnabling] = useState(false);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const clipboardActive = useRef(false);
  const clipboardRequest = useRef(0);
  const manuallyEdited = useRef(false);
  const fillFromClipboard = useCallback((): void => {
    if (!clipboardActive.current || manuallyEdited.current) return;
    const request = ++clipboardRequest.current;
    void call('youtube:clipboardUrl')
      .then((url) => {
        if (
          url &&
          clipboardActive.current &&
          request === clipboardRequest.current &&
          !manuallyEdited.current
        )
          setText(url);
      })
      .catch(() => {
        /* Clipboard availability must not interrupt manual input. */
      });
  }, []);
  useEffect(() => {
    clipboardActive.current = true;
    fillFromClipboard();
    window.addEventListener('focus', fillFromClipboard);
    return () => {
      clipboardActive.current = false;
      window.removeEventListener('focus', fillFromClipboard);
    };
  }, [fillFromClipboard]);
  const post = (func: PlayerFunc, args: unknown[] = []): void =>
    frameRef.current?.contentWindow?.postMessage(playerCommand(func, args), EMBED_ORIGIN);

  useEffect(() => {
    if (!embedEnabled || !target) return;
    let ready = false;
    let failed = false;
    const acknowledge = (): void => {
      if (failed) return;
      ready = true;
      setPhase('ready');
      setError(null);
      clearTimeout(timeout);
      clearInterval(listening);
    };
    const receive = (event: MessageEvent): void => {
      if (
        event.origin !== EMBED_ORIGIN ||
        event.source !== frameRef.current?.contentWindow ||
        failed
      )
        return;
      const value = parsePlayerEvent(event.data);
      if (!value) return;
      if (value.type === 'error') {
        failed = true;
        setPhase('error');
        setError(youTubeErrorMessage(value.code));
        clearTimeout(timeout);
        clearInterval(listening);
        return;
      }
      if (value.type === 'blocked') {
        acknowledge();
        setError('유튜브 플레이어 안의 재생 버튼을 눌러 시작하세요.');
        return;
      }
      if (value.type === 'ready' || value.type === 'state') acknowledge();
      if (value.type === 'info' && (value.time !== null || value.duration !== null)) {
        acknowledge();
        if (value.time !== null) setNow(value.time);
        if (value.duration !== null) setDuration(value.duration);
      }
    };
    const listen = (): void => {
      if (ready || failed) return;
      const window = frameRef.current?.contentWindow;
      window?.postMessage(LISTENING_MESSAGE, EMBED_ORIGIN);
      for (const event of ['onReady', 'onError', 'onStateChange', 'onAutoplayBlocked'])
        window?.postMessage(playerCommand('addEventListener', [event]), EMBED_ORIGIN);
    };
    const listening = setInterval(listen, 500);
    const timeout = setTimeout(() => {
      if (!ready) {
        failed = true;
        clearInterval(listening);
        setPhase('error');
        setError(
          '유튜브 플레이어가 응답하지 않습니다. 네트워크를 확인하거나 브라우저에서 열어보세요.',
        );
      }
    }, 20_000);
    window.addEventListener('message', receive);
    return () => {
      clearTimeout(timeout);
      clearInterval(listening);
      window.removeEventListener('message', receive);
    };
  }, [embedEnabled, target, attempt]);

  const open = (): void => {
    const video = parseYouTubeUrl(text);
    if (!video) {
      setTarget(null);
      setPhase('idle');
      setError(
        '유튜브 영상 주소가 아닙니다. youtube.com/watch?v=… 또는 youtu.be/… 형식을 넣으세요.',
      );
      return;
    }
    try {
      sessionStorage.setItem(DRAFT_KEY, watchUrl(video));
    } catch {
      /* Draft persistence is optional. */
    }
    setError(null);
    setTarget(video);
    setAttempt((value) => value + 1);
    setNow(video.startSec);
    setDuration(null);
    setPhase(embedEnabled ? 'loading' : 'idle');
  };
  const seekBy = (delta: number): void => {
    const next = Math.min(
      duration && duration > 0 ? duration : MAX_YOUTUBE_START_SEC,
      Math.max(0, now + delta),
    );
    setNow(next);
    post('seekTo', [next, true]);
  };
  const external = (): void => {
    if (target)
      void call('youtube:openExternal', {
        ...target,
        startSec: Math.min(MAX_YOUTUBE_START_SEC, Math.floor(now)),
      }).catch((reason: unknown) => setError(errorText(reason)));
  };
  const enablePlayback = async (): Promise<void> => {
    setEnabling(true);
    setError(null);
    try {
      const settings = await call('settings:update', { youtubeEmbedEnabled: true });
      if (target) setPhase('loading');
      setSettingsLocal(settings);
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setEnabling(false);
    }
  };
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-5 p-7 text-sm">
      <PageHeader
        title="유튜브 재생"
        actions={
          onOpenBrowser && (
            <Button variant="secondary" onClick={onOpenBrowser}>
              내장 브라우저 · OTT
            </Button>
          )
        }
        description="공식 임베드로 감상하고, 재생 제한이 있으면 브라우저로 이어갑니다."
      />
      {!embedEnabled && (
        <div
          role="status"
          className="flex flex-wrap items-center gap-3 rounded-lg bg-[var(--c-surface)] p-4"
        >
          <span className="flex-1">
            유튜브 임베드 재생이 꺼져 있습니다. 허용하면 유튜브 서버에 접속합니다.
          </span>
          <Button variant="primary" disabled={enabling} onClick={() => void enablePlayback()}>
            {enabling ? '설정 저장 중…' : '유튜브 재생 허용'}
          </Button>
          <Button variant="secondary" onClick={onOpenSettings}>
            설정 열기
          </Button>
        </div>
      )}
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          open();
        }}
      >
        <input
          aria-label="유튜브 주소"
          className="min-w-0 flex-1 rounded border border-[var(--c-border)] bg-[var(--c-surface)] px-3 py-2"
          placeholder="https://www.youtube.com/watch?v=…"
          maxLength={4096}
          value={text}
          onFocus={fillFromClipboard}
          onChange={(event) => {
            manuallyEdited.current = true;
            setText(event.target.value);
          }}
        />
        <Button variant="primary" type="submit">
          재생 준비
        </Button>
      </form>
      {error && (
        <p role="alert" className="rounded-lg bg-[var(--c-surface)] p-3 text-[var(--c-danger)]">
          {error}
        </p>
      )}
      {embedEnabled && target && (
        <div className="space-y-3">
          <iframe
            key={`${target.videoId}:${target.startSec}:${attempt}`}
            ref={frameRef}
            id="videoslim-youtube"
            title="유튜브 플레이어"
            src={embedUrl(target)}
            allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
            sandbox="allow-scripts allow-same-origin allow-presentation"
            referrerPolicy="strict-origin-when-cross-origin"
            className="aspect-video w-full rounded-lg bg-black"
            onLoad={() =>
              frameRef.current?.contentWindow?.postMessage(LISTENING_MESSAGE, EMBED_ORIGIN)
            }
          />
          {phase === 'loading' && <p role="status">유튜브 플레이어 응답을 기다리고 있습니다…</p>}
          <div className="flex flex-wrap items-center gap-2">
            <Button disabled={phase !== 'ready'} onClick={() => post('playVideo')}>
              재생
            </Button>
            <Button disabled={phase !== 'ready'} onClick={() => post('pauseVideo')}>
              일시정지
            </Button>
            <Button disabled={phase !== 'ready'} onClick={() => seekBy(-10)}>
              -10초
            </Button>
            <Button disabled={phase !== 'ready'} onClick={() => seekBy(10)}>
              +10초
            </Button>
            <span className="text-xs tabular-nums text-[var(--c-muted)]">
              위치 {formatDuration(now)}
              {duration !== null && ` / ${formatDuration(duration)}`}
            </span>
            <Button onClick={open}>다시 연결</Button>
            <Button
              onClick={() => {
                setTarget(null);
                setPhase('idle');
                setError(null);
              }}
            >
              플레이어 닫기
            </Button>
          </div>
        </div>
      )}
      {target && (
        <Button variant="secondary" onClick={external}>
          브라우저에서 영상 열기
        </Button>
      )}
      <section className="space-y-2 border-t border-[var(--c-border)] pt-4">
        <h2 className="font-semibold">YouTube Music</h2>
        <p className="text-xs text-[var(--c-muted)]">YouTube Music은 기본 브라우저에서 엽니다.</p>
        <Button
          onClick={() =>
            void call('youtube:openMusic').catch((reason: unknown) => setError(errorText(reason)))
          }
        >
          기본 브라우저에서 YouTube Music 열기
        </Button>
      </section>
    </div>
  );
}
