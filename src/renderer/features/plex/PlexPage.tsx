import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { PlexStatus, PlexLibrary, PlexItem } from '../../../shared/plex';
import { call } from '../../api';
import { Button } from '../../components/ui';
import { formatDuration } from '../../format';
import { NasDialog } from '../nas/NasDialog';
import { nasErrorText } from '../nas/explorerModel';
import { NextPlayerControl } from '../../library/NextPlayerControl';
import './plex.css';
import { usePlexFeed } from './usePlexFeed';
import { VirtualPlexGrid } from './VirtualPlexGrid';

export function PlexPage({ onOpenSettings }: { onOpenSettings: () => void }): ReactNode {
  const [status, setStatus] = useState<PlexStatus | null>(null);
  const [libraries, setLibraries] = useState<PlexLibrary[]>([]);
  const [libraryId, setLibraryId] = useState('');
  const [parents, setParents] = useState<PlexItem[]>([]);
  const [search, setSearch] = useState(''),
    [appliedSearch, setAppliedSearch] = useState('');
  const [revision, setRevision] = useState(0);
  const sentinel = useRef<HTMLDivElement>(null);
  const [connecting, setConnecting] = useState(true),
    [busy, setBusy] = useState(false);
  const [error, setError] = useState(''),
    [selected, setSelected] = useState<PlexItem | null>(null),
    [playerOpen, setPlayerOpen] = useState(false);
  useEffect(() => {
    let active = true;
    const isActive = (): boolean => active;
    queueMicrotask(() => {
      if (active) {
        setConnecting(true);
        setError('');
      }
    });
    void (async () => {
      try {
        const value = await call('plex:status');
        if (!isActive()) return;
        setStatus(value);
        const list = value.enabled ? await call('plex:sections', { context: value.context }) : [];
        if (!isActive()) return;
        setLibraries(list);
        setLibraryId((old) => (list.some((v) => v.id === old) ? old : (list[0]?.id ?? '')));
        setParents([]);
        setSelected(null);
      } catch (reason) {
        if (isActive()) {
          setError(nasErrorText(reason));
          setLibraries([]);
          setLibraryId('');
        }
      } finally {
        if (isActive()) setConnecting(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [revision]);
  useEffect(() => {
    const timer = setTimeout(() => {
      setAppliedSearch(search);
    }, 250);
    return () => clearTimeout(timer);
  }, [search]);
  const context = status?.context;
  const parentId = parents.at(-1)?.id;
  const result = usePlexFeed({
    enabled: !connecting && !!status?.enabled && !!libraryId,
    context,
    libraryId,
    parentId,
    search: appliedSearch,
    revision,
  });
  const loading = result.loading;
  const { more } = result;
  useEffect(() => {
    const target = sentinel.current;
    if (
      !target ||
      connecting ||
      loading ||
      busy ||
      selected ||
      result.error ||
      result.nextOffset === null
    )
      return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) more();
      },
      {
        root: target.closest('.library-workspace-content, .workspace-content'),
        rootMargin: '400px',
      },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [
    connecting,
    loading,
    busy,
    selected,
    result.error,
    result.nextOffset,
    result.items.length,
    more,
  ]);
  const navigate = (values: PlexItem[]): void => {
    setParents(values);
    setSearch('');
    setAppliedSearch('');
    setSelected(null);
  };
  const play = async (item: PlexItem, resume: boolean): Promise<void> => {
    if (!status || busy) return;
    setBusy(true);
    setError('');
    setPlayerOpen(true);
    try {
      await call('plex:play', { context: status.context, itemId: item.id, resume });
      setSelected(null);
    } catch (reason) {
      setError(nasErrorText(reason));
    } finally {
      setBusy(false);
    }
  };
  const watched = async (item: PlexItem): Promise<void> => {
    if (!status || busy) return;
    setBusy(true);
    setError('');
    try {
      await call('plex:watched', {
        context: status.context,
        itemId: item.id,
        watched: !item.watched,
      });
      setSelected({ ...item, watched: !item.watched });
      result.update(item.id, { watched: !item.watched });
    } catch (reason) {
      setError(nasErrorText(reason));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="cinema-page plex-page" aria-label="Plex 라이브러리">
      <header className="cinema-header">
        <div>
          <h1>Plex 라이브러리</h1>
          <p>내부망 Plex 서버의 영화와 시리즈를 불러옵니다.</p>
        </div>
        <div className="cinema-actions">
          <Button onClick={() => onOpenSettings()} disabled={busy}>
            설정에서 Plex 연결 관리
          </Button>
          <Button disabled={connecting || busy} onClick={() => setRevision((old) => old + 1)}>
            목록 새로고침
          </Button>
        </div>
      </header>
      {connecting && <p role="status">Plex 연결을 확인하고 있습니다…</p>}
      {!connecting && !status?.enabled && (
        <div className="cinema-empty">
          <h2>Plex 서버를 연결하세요</h2>
          <p>설정 → Plex 연결에서 서버 주소와 인증 토큰을 입력하세요.</p>
        </div>
      )}
      {status?.enabled && !connecting && (
        <>
          <div className="plex-browser-tools">
            <label>
              라이브러리{' '}
              <select
                aria-label="Plex 라이브러리 선택"
                value={libraryId}
                disabled={busy}
                onChange={(event) => {
                  setLibraryId(event.target.value);
                  navigate([]);
                }}
              >
                <option value="">선택하세요</option>
                {libraries.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.title}
                  </option>
                ))}
              </select>
            </label>
            <input
              type="search"
              aria-label="Plex 작품 검색"
              placeholder="작품 제목 검색"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          <nav className="plex-path" aria-label="Plex 탐색 경로">
            <Button disabled={busy} onClick={() => navigate([])}>
              라이브러리 처음
            </Button>
            {parents.map((item, index) => (
              <Button
                key={item.id}
                disabled={busy}
                onClick={() => navigate(parents.slice(0, index + 1))}
              >
                {item.title}
              </Button>
            ))}
          </nav>
          <p role="status">
            {result.items.length} / {result.total}개 항목
          </p>
          {!loading && !result.error && !result.items.length && (
            <p>표시할 작품이 없습니다. 라이브러리 선택과 검색어를 확인하세요.</p>
          )}
          <VirtualPlexGrid
            items={result.items}
            loading={loading}
            render={(item, index) => (
              <button
                className="cinema-card"
                role="listitem"
                aria-posinset={index + 1}
                aria-setsize={result.total}
                aria-label={`${item.title} Plex 작품`}
                key={item.id}
                disabled={busy}
                onClick={() =>
                  ['show', 'season'].includes(item.type)
                    ? navigate([...parents, item])
                    : setSelected(item)
                }
              >
                <div className="cinema-cover">
                  <PlexPoster item={item} context={status.context} />
                  {item.watched && (
                    <span className="cinema-badges">
                      <span>감상 완료</span>
                    </span>
                  )}
                  {item.positionMs > 0 && !item.watched && (
                    <progress
                      aria-label={`${item.title} 시청 진행`}
                      max={Math.max(item.durationMs, item.positionMs)}
                      value={item.positionMs}
                    />
                  )}
                </div>
                <strong>{item.title}</strong>
                <span>{item.year ?? item.parentTitle}</span>
              </button>
            )}
          />
          <div ref={sentinel} className="plex-feed-end" data-testid="plex-feed-sentinel">
            {loading && <p role="status">작품을 이어서 불러오는 중…</p>}
            {result.error ? (
              <>
                <p role="alert">{result.error}</p>
                <Button onClick={result.retry}>이어서 다시 불러오기</Button>
              </>
            ) : (
              !loading &&
              result.items.length > 0 &&
              result.nextOffset === null && (
                <p>
                  {result.items.length >= result.total
                    ? '모든 작품을 불러왔습니다.'
                    : '새 작품이 없어 자동 불러오기를 멈췄습니다. 목록을 새로고침할 수 있습니다.'}
                </p>
              )
            )}
          </div>
        </>
      )}
      {error && !selected && (
        <p role="alert" className="cinema-error">
          {error}
        </p>
      )}
      {playerOpen && <NextPlayerControl itemId={null} />}
      {selected && status && (
        <NasDialog
          title={selected.title}
          onClose={() => {
            if (!busy) setSelected(null);
          }}
        >
          <div className="plex-details">
            <PlexPoster item={selected} context={status.context} />
            <div>
              <p>{selected.parentTitle}</p>
              <p>
                {selected.year ?? ''} · {formatDuration(selected.durationMs / 1000)}
              </p>
              <p>{selected.genres.join(' · ')}</p>
              <p className="plex-summary">{selected.summary || '줄거리가 없습니다.'}</p>
              <div className="cinema-actions">
                {status.mappings.length ? (
                  <>
                    <Button
                      variant="primary"
                      disabled={busy}
                      onClick={() => void play(selected, true)}
                    >
                      {selected.positionMs > 0
                        ? `${formatDuration(selected.positionMs / 1000)}부터 이어보기`
                        : 'HongsPlayer로 재생'}
                    </Button>
                    {selected.positionMs > 0 && (
                      <Button disabled={busy} onClick={() => void play(selected, false)}>
                        처음부터 재생
                      </Button>
                    )}
                  </>
                ) : (
                  <Button
                    onClick={() => {
                      setSelected(null);
                      onOpenSettings();
                    }}
                  >
                    NAS 재생 경로 연결
                  </Button>
                )}
                <Button disabled={busy} onClick={() => void watched(selected)}>
                  {selected.watched ? '감상 완료 해제' : 'Plex 감상 완료 표시'}
                </Button>
              </div>
              <p className="plex-note">
                이어보기 위치는 Plex에서 읽습니다. 이 앱의 재생 위치를 Plex로 자동 전송하는 기능은
                아직 제공하지 않습니다.
              </p>
              {error && (
                <p role="alert" className="cinema-error">
                  {error}
                </p>
              )}
            </div>
          </div>
        </NasDialog>
      )}
    </section>
  );
}

const posterQueue: (() => Promise<void>)[] = [];
let activePosters = 0;
function pumpPosters(): void {
  while (activePosters < 2 && posterQueue.length) {
    const job = posterQueue.shift();
    if (!job) return;
    activePosters++;
    void job().finally(() => {
      activePosters--;
      pumpPosters();
    });
  }
}
function PlexPoster({ item, context }: { item: PlexItem; context: string }): ReactNode {
  const target = useRef<HTMLDivElement>(null);
  const [poster, setPoster] = useState<{ key: string; url: string | null }>({ key: '', url: null });
  const key = context + ':' + item.id;
  useEffect(() => {
    const element = target.current;
    if (!item.hasPoster || !element) return;
    let alive = true;
    let visible = false,
      scheduled = false;
    const isAlive = (): boolean => alive;
    const observer = new IntersectionObserver(
      (entries) => {
        visible = entries.some((entry) => entry.isIntersecting);
        if (!visible || scheduled || posterQueue.length >= 72) return;
        scheduled = true;
        posterQueue.push(async () => {
          try {
            if (!isAlive() || !visible) return;
            const url = await call('plex:poster', { context, itemId: item.id });
            if (isAlive()) setPoster({ key, url });
          } catch {
            /* The title remains available when a poster cannot be loaded. */
          } finally {
            scheduled = false;
          }
        });
        pumpPosters();
      },
      {
        root: element.closest('.library-workspace-content, .workspace-content'),
        rootMargin: '400px',
      },
    );
    observer.observe(element);
    return () => {
      alive = false;
      observer.disconnect();
    };
  }, [context, item.id, item.hasPoster, key]);
  return (
    <div ref={target} className="plex-poster">
      {poster.key === key && poster.url ? (
        <img src={poster.url} alt={`${item.title} 포스터`} />
      ) : (
        <div className="plex-poster-placeholder">{item.title.slice(0, 1)}</div>
      )}
    </div>
  );
}
