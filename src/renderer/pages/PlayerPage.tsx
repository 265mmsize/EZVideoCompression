import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { LibraryItem, PlayerStatus } from '../../shared/types/domain';
import { NextPlayerControl } from '../library/NextPlayerControl';
import { MediaPlayer } from '../library/MediaPlayer';
import { Button } from '../components/ui';
import { Icon } from '../design-system/Icon';
import { PageHeader } from '../design-system/PageHeader';
import { LibraryVideoPicker } from '../features/playback/LibraryVideoPicker';
import { NasVideoPicker } from '../features/playback/NasVideoPicker';
import {
  adjacentVideo,
  type PlaybackListItem,
  type PlaybackSession,
} from '../features/playback/playbackSession';
import { call } from '../api';
import { errorText } from '../stores/appStore';

export function PlayerPage({
  onLibrary,
  session,
  onSelect,
  onNativePlay,
}: {
  onLibrary: () => void;
  session: PlaybackSession | null;
  onSelect: (id: string, items: PlaybackListItem[]) => void;
  onNativePlay: () => void;
}): ReactNode {
  const [status, setStatus] = useState<PlayerStatus | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [nasOpen, setNasOpen] = useState(false);
  const [nasLocation, setNasLocation] = useState({ id: '', relativePath: '' });
  const [switching, setSwitching] = useState(false),
    [sourceError, setSourceError] = useState('');
  const selecting = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const [loaded, setLoaded] = useState<{
    id: string;
    revision: number;
    item: LibraryItem | null;
    error: string;
  } | null>(null);
  const [retry, setRetry] = useState(0);
  const currentId = session?.currentId ?? null;
  const revision = session?.revision ?? 0;
  useEffect(() => {
    if (!currentId) return;
    let alive = true;
    void call('library:item.get', { id: currentId })
      .then((item) => {
        if (item.kind !== 'video' || item.missing)
          throw new Error('이 영상을 열 수 없습니다. 파일과 라이브러리 상태를 확인하세요.');
        if (alive) setLoaded({ id: currentId, revision, item, error: '' });
      })
      .catch((reason: unknown) => {
        if (alive) setLoaded({ id: currentId, revision, item: null, error: errorText(reason) });
      });
    return () => {
      alive = false;
    };
  }, [currentId, revision, retry]);
  const active = loaded?.id === currentId && loaded.revision === revision ? loaded : null;
  const previous = session ? adjacentVideo(session, -1) : null;
  const next = session ? adjacentVideo(session, 1) : null;
  const select = (id: string, items: PlaybackListItem[]): void => {
    if (selecting.current) return;
    selecting.current = true;
    setPickerOpen(false);
    setSwitching(true);
    setSourceError('');
    (() => {
      try {
        if (alive.current) onSelect(id, items);
      } catch (reason) {
        if (alive.current) setSourceError(errorText(reason));
      } finally {
        selecting.current = false;
        if (alive.current) setSwitching(false);
      }
    })();
  };
  const step = (direction: -1 | 1): void => {
    const target = session ? adjacentVideo(session, direction) : null;
    if (target && session) onSelect(target.id, session.items);
  };
  return (
    <div className="player-workspace">
      <PageHeader
        title="미디어 플레이어"
        description="영상을 선택하고 이곳에서 감상하세요."
        actions={
          <>
            <Button variant="secondary" disabled={switching} onClick={() => setNasOpen(true)}>
              NAS 영상 열기
            </Button>
            <Button variant="secondary" disabled={switching} onClick={() => setPickerOpen(true)}>
              <Icon name="plus" size={16} />
              영상 선택
            </Button>
          </>
        }
      />
      {sourceError && <p role="alert">{sourceError}</p>}
      {switching && <p role="status">재생 소스를 전환하는 중…</p>}
      {currentId && session ? (
        <div className="player-viewing-layout">
          <section aria-label="플레이어 감상 화면" className="player-viewing-surface">
            <div className="player-now-playing">
              <strong>{session.items.find((item) => item.id === currentId)?.fileName}</strong>
              <div>
                <Button aria-label="이전 영상" disabled={!previous} onClick={() => step(-1)}>
                  이전
                </Button>
                <Button aria-label="다음 영상" disabled={!next} onClick={() => step(1)}>
                  다음
                </Button>
              </div>
            </div>
            {!active ? (
              <p role="status" className="player-media-loading">
                영상을 여는 중…
              </p>
            ) : active.error ? (
              <div role="alert" className="player-media-loading">
                <p>{active.error}</p>
                <Button onClick={() => setRetry((value) => value + 1)}>영상 다시 열기</Button>
              </div>
            ) : active.item?.errorCode ? (
              <div className="space-y-3">
                <p className="text-sm text-[var(--c-muted)]">
                  분석 정보를 읽지 못했습니다. 고급 플레이어의 전용 재생 창에서 열어볼 수 있습니다.
                </p>
                <NextPlayerControl itemId={currentId} />
              </div>
            ) : (
              active.item && (
                <MediaPlayer
                  key={`${currentId}:${revision}`}
                  media={{ kind: 'item', id: currentId }}
                  itemId={currentId}
                  presentation="player"
                  onStep={step}
                />
              )
            )}
          </section>
          <aside className="player-queue" aria-label="감상 재생 목록">
            <h2>
              재생 목록 <span>{session.items.length}</span>
            </h2>
            <ol>
              {session.items.map((item, index) => (
                <li key={item.id}>
                  <button
                    type="button"
                    aria-current={item.id === currentId ? 'true' : undefined}
                    onClick={() => onSelect(item.id, session.items)}
                  >
                    <span>{index + 1}</span>
                    <strong>{item.fileName}</strong>
                    {item.id === currentId && <Icon name="player" size={14} />}
                  </button>
                </li>
              ))}
            </ol>
          </aside>
        </div>
      ) : (
        <>
          <div className="player-stage">
            <div className="player-stage-mark">
              <Icon name="player" size={32} />
            </div>
            <h2 className="max-w-full break-all">
              {status?.running && status.fileName ? status.fileName : '감상할 영상을 선택하세요'}
            </h2>
            <p>
              {status?.running && status.fileName
                ? '전용 재생 창과 연결되어 있습니다. 아래에서 재생을 제어하세요.'
                : '라이브러리의 영상을 이 화면에서 선택하고 재생할 수 있습니다.'}
            </p>
            <Button variant="primary" onClick={() => setPickerOpen(true)}>
              라이브러리에서 영상 선택
              <Icon name="arrow" size={16} />
            </Button>
            <span className="player-stage-hint">배속 · 자막 · 구간 반복 · 이전·다음 영상</span>
          </div>
          <div className="player-control-area">
            <NextPlayerControl onStatusChange={setStatus} />
          </div>
        </>
      )}
      {pickerOpen && (
        <LibraryVideoPicker
          onSelect={select}
          onClose={() => setPickerOpen(false)}
          onManage={() => {
            setPickerOpen(false);
            onLibrary();
          }}
        />
      )}
      {nasOpen && (
        <NasVideoPicker
          initial={nasLocation}
          onLocation={setNasLocation}
          onStart={onNativePlay}
          onClose={() => setNasOpen(false)}
          onPlayed={(value) => {
            setStatus(value);
            setNasOpen(false);
          }}
        />
      )}
    </div>
  );
}
