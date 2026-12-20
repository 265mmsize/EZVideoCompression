import { NativeDspRuntime } from './features/audio/NativeDspRuntime';
import { Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useAppStore } from './hooks/useAppStore';
import type { ViewSeed } from './viewer/ViewerPage';
import { Button } from './components/ui';
import { Icon } from './design-system/Icon';
import { AppShell } from './app/AppShell';
import { WorkspaceRouter } from './app/WorkspaceRouter';
import { WorkspaceBoundary } from './app/WorkspaceBoundary';
import { createPlaybackSession, type PlaybackSession } from './features/playback/playbackSession';
import {
  readWorkspacePreferences,
  saveWorkspacePreferences,
  type WorkspaceId,
} from './app/workspaces';
import { call, subscribe } from './api';
import { recheckTools } from './actions';
import { errorText, notify, initStore } from './stores/appStore';
import { NativeDualSubtitleRuntime } from './features/subtitles/NativeDualSubtitleRuntime';
import { SettingsNavigationContext } from './app/SettingsNavigation';
import { BrowserSession } from './features/browser/browserSession';
import { BrowserSessionContext } from './features/browser/BrowserSessionContext';
import { NasWorkspaceSession } from './features/nas/nasWorkspaceSession';

export function App({
  lockEnabled = false,
  onLock,
}: {
  lockEnabled?: boolean;
  onLock?: () => Promise<void>;
}): ReactNode {
  const [preferences, setPreferences] = useState(readWorkspacePreferences);
  const [browserSession] = useState(() => new BrowserSession());
  const [nasSession] = useState(() => new NasWorkspaceSession());
  useEffect(
    () =>
      subscribe('nas:files.changed', (task) => {
        if (['done', 'failed', 'cancelled'].includes(task.status))
          nasSession.invalidate(task.connectionIds);
      }),
    [nasSession],
  );
  const [compareJobId, setCompareJobId] = useState<string | null>(null);
  const [captureRequest, setCaptureRequest] = useState(0);
  const [imagePath, setImagePath] = useState<string | null>(null);
  const [viewerSeed, setViewerSeed] = useState<ViewSeed | null>(null);
  const [viewerKey, setViewerKey] = useState(0);
  const [playbackSession, setPlaybackSession] = useState<PlaybackSession | null>(null);
  const playbackRequest = useRef(0);
  const [revision, setRevision] = useState(0);
  const [navigating, setNavigating] = useState(false);
  const [dismissedNotice, setDismissedNotice] = useState<number | null>(null);
  const [startupError, setStartupError] = useState(false);
  const [compact, setCompact] = useState(() => window.matchMedia('(max-width: 1120px)').matches);
  const [expandedCompact, setExpandedCompact] = useState(false);
  const beforeLeave = useRef<(() => Promise<boolean>) | null>(null);
  const navigationPending = useRef(false);
  const activeRef = useRef(preferences.active);
  const { ready, tools, settings, notice } = useAppStore();
  const registerBeforeLeave = useCallback((guard: () => Promise<boolean>) => {
    beforeLeave.current = guard;
    return () => {
      if (beforeLeave.current === guard) beforeLeave.current = null;
    };
  }, []);
  const move = useCallback(
    async (id: WorkspaceId, prepare?: () => void | Promise<void>): Promise<void> => {
      if (navigationPending.current || (activeRef.current === id && !prepare)) return;
      navigationPending.current = true;
      setNavigating(true);
      try {
        if (beforeLeave.current && !(await beforeLeave.current())) return;
        await prepare?.();
        beforeLeave.current = null;
        activeRef.current = id;
        setPreferences((old) => ({ ...old, active: id }));
      } catch (error) {
        notify('error', `화면을 이동하지 못했습니다: ${errorText(error)}`);
      } finally {
        navigationPending.current = false;
        setNavigating(false);
      }
    },
    [],
  );
  useEffect(
    () =>
      subscribe('capture:completed', (path) => {
        void move('editor', () => setImagePath(path));
      }),
    [move],
  );
  useEffect(
    () =>
      subscribe('capture:requested', () => {
        void move('editor', () => setCaptureRequest((n) => n + 1));
      }),
    [move],
  );
  const navigate = useCallback(
    (id: WorkspaceId): void => {
      void move(id);
    },
    [move],
  );
  const initialize = useCallback((): void => {
    void initStore().catch((error: unknown) => {
      setStartupError(true);
      notify('error', `초기화 실패: ${errorText(error)}`);
    });
  }, []);
  useEffect(() => {
    initialize();
  }, [initialize]);
  useEffect(() => {
    const media = window.matchMedia('(max-width: 1120px)');
    const change = (): void => {
      setCompact(media.matches);
      setExpandedCompact(false);
    };
    media.addEventListener('change', change);
    return () => media.removeEventListener('change', change);
  }, []);
  const collapsed = preferences.collapsed || (compact && !expandedCompact);
  useEffect(() => {
    saveWorkspacePreferences(preferences);
  }, [preferences]);
  useEffect(() => {
    const key = (event: KeyboardEvent): void => {
      if (event.key === 'F5' && !event.ctrlKey && !event.altKey && !event.metaKey) {
        event.preventDefault();
        void call('player:command', { command: 'preferences' }).catch((error: unknown) =>
          notify('error', errorText(error)),
        );
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
  useEffect(() => {
    if (!settings || settings.theme === 'system')
      document.documentElement.removeAttribute('data-theme');
    else document.documentElement.dataset.theme = settings.theme;
  }, [settings]);
  return (
    <BrowserSessionContext.Provider value={browserSession}>
      <SettingsNavigationContext.Provider value={() => navigate('settings')}>
        <AppShell
          active={preferences.active}
          collapsed={collapsed}
          navigating={navigating}
          onNavigate={navigate}
          onLock={
            lockEnabled
              ? () => {
                  void (async () => {
                    try {
                      if (!beforeLeave.current || (await beforeLeave.current())) await onLock?.();
                    } catch (error) {
                      notify('error', errorText(error));
                    }
                  })();
                }
              : undefined
          }
          onToggle={() => {
            setExpandedCompact(collapsed);
            setPreferences((old) => ({ ...old, collapsed: !collapsed }));
          }}
        >
          <NativeDspRuntime />
          <NativeDualSubtitleRuntime />
          {tools && !tools.ready && (
            <div role="alert" className="tool-alert">
              <Icon name="help" />
              <div>
                <strong>미디어 도구를 확인해주세요</strong>
                <p>영상 분석·압축을 시작할 수 없습니다. 설정에서 FFmpeg 경로를 확인하세요.</p>
              </div>
              <Button variant="secondary" onClick={() => void recheckTools()}>
                다시 확인
              </Button>
              <Button onClick={() => navigate('settings')}>설정 열기</Button>
            </div>
          )}
          {!ready ? (
            <div className="workspace-loading" role="status">
              {startupError ? (
                <>
                  <p>작업 환경을 불러오지 못했습니다.</p>
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setStartupError(false);
                      initialize();
                    }}
                  >
                    초기화 다시 시도
                  </Button>
                </>
              ) : (
                <>
                  <span className="loading-bar" />
                  작업 공간을 준비하고 있습니다
                </>
              )}
            </div>
          ) : (
            <WorkspaceBoundary
              key={`${preferences.active}:${revision}`}
              onRetry={() => setRevision((value) => value + 1)}
            >
              <Suspense
                fallback={
                  <div className="workspace-loading" role="status">
                    <span className="loading-bar" />
                    화면을 불러오는 중
                  </div>
                }
              >
                <WorkspaceRouter
                  id={preferences.active}
                  context={{
                    nasSession,
                    navigate,
                    registerBeforeLeave,
                    compareJobId,
                    imagePath,
                    captureRequest,
                    viewerSeed,
                    viewerKey,
                    playbackSession,
                    openNativePlayer: () => {
                      playbackRequest.current++;
                      setPlaybackSession(null);
                    },
                    openPlayer: (id, items) =>
                      void move('player', async () => {
                        const next = createPlaybackSession(id, items, playbackRequest.current + 1);
                        playbackRequest.current = next.revision;
                        await call('player:close');
                        if (playbackRequest.current !== next.revision) return;
                        setPlaybackSession(next);
                      }),
                    openCompare: (id) => void move('compare', () => setCompareJobId(id)),
                    openImage: (path) => void move('editor', () => setImagePath(path)),
                    openViewer: (ids, startId) =>
                      void move('viewer', () => {
                        setViewerSeed({ ids, startId });
                        setViewerKey((value) => value + 1);
                      }),
                  }}
                />
              </Suspense>
            </WorkspaceBoundary>
          )}
          {notice && notice.id !== dismissedNotice && (
            <div
              className={`app-notice ${notice.kind === 'error' ? 'is-error' : ''}`}
              role={notice.kind === 'error' ? 'alert' : 'status'}
              aria-live={notice.kind === 'error' ? 'assertive' : 'polite'}
            >
              <span>{notice.text}</span>
              <button
                type="button"
                aria-label="알림 닫기"
                onClick={() => setDismissedNotice(notice.id)}
              >
                <Icon name="close" size={16} />
              </button>
            </div>
          )}
        </AppShell>
      </SettingsNavigationContext.Provider>
    </BrowserSessionContext.Provider>
  );
}
