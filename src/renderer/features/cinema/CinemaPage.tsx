import { useEffect, useRef, useState, type ReactNode } from 'react';
import type {
  CinemaMovie,
  CinemaQuery,
  CinemaCatalog,
  MovieInfo,
  MovieCandidate,
  CinemaImportState,
} from '../../../shared/cinema';
import type { LibraryRoot } from '../../../shared/types/domain';
import { call, subscribe } from '../../api';
import { Button } from '../../components/ui';
import { formatDuration } from '../../format';
import { nasErrorText } from '../nas/explorerModel';
import { NasDialog } from '../nas/NasDialog';
import { NextPlayerControl } from '../../library/NextPlayerControl';
import { LibrarySourcesDialog } from './LibrarySourcesDialog';
import { useAppStore } from '../../hooks/useAppStore';
import '../nas/nasExplorer.css';
import './cinema.css';

const shelves = [
  ['all', '전체 작품'],
  ['continue', '이어보기'],
  ['watchlist', '나의 목록'],
  ['unwatched', '아직 안 본 작품'],
  ['watched', '감상 완료'],
] as const;
export function CinemaPage({
  onNas,
  onFiles,
}: {
  onNas: () => void;
  onFiles: () => void;
}): ReactNode {
  const [query, setQuery] = useState<CinemaQuery>({
    rootId: null,
    search: '',
    genre: '',
    shelf: 'all',
    sort: 'recent',
    offset: 0,
    limit: 36,
  });
  const [catalog, setCatalog] = useState<CinemaCatalog>({ movies: [], total: 0, genres: [] });
  const [roots, setRoots] = useState<LibraryRoot[]>([]),
    [search, setSearch] = useState(''),
    [error, setError] = useState('');
  const [loading, setLoading] = useState(false),
    [revision, setRevision] = useState(0),
    [selected, setSelected] = useState<CinemaMovie | null>(null);
  const [providerOpen, setProviderOpen] = useState(false),
    [sourcesOpen, setSourcesOpen] = useState(false),
    [playerOpen, setPlayerOpen] = useState(false),
    [working, setWorking] = useState(false);
  const { indexing } = useAppStore();
  const wasIndexing = useRef(false);
  const [importing, setImporting] = useState<CinemaImportState | null>(null);
  useEffect(() => {
    let active = true;
    void call('cinema:import.status')
      .then((value) => {
        if (active) setImporting(value);
      })
      .catch(() => {});
    const off = subscribe('cinema:import.changed', (value) => {
      setImporting(value);
      if (!value.running) setRevision((old) => old + 1);
    });
    return () => {
      active = false;
      off();
    };
  }, []);
  useEffect(() => {
    let active = true;
    void call('library:roots.list')
      .then((value) => {
        if (active) setRoots(value);
      })
      .catch((reason: unknown) => {
        if (active) setError(nasErrorText(reason));
      });
    return () => {
      active = false;
    };
  }, [revision]);
  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) setLoading(true);
    });
    void call('cinema:query', query)
      .then((value) => {
        if (active) {
          setCatalog(value);
          setError('');
        }
      })
      .catch((reason: unknown) => {
        if (active) setError(nasErrorText(reason));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [query, revision]);
  useEffect(() => {
    const timer = setTimeout(
      () => setQuery((old) => (old.search === search ? old : { ...old, search, offset: 0 })),
      250,
    );
    return () => clearTimeout(timer);
  }, [search]);
  useEffect(() => {
    if (wasIndexing.current && !indexing.running)
      queueMicrotask(() => setRevision((old) => old + 1));
    wasIndexing.current = indexing.running;
  }, [indexing.running]);
  const run = async (action: () => Promise<void>): Promise<void> => {
    setWorking(true);
    setError('');
    try {
      await action();
    } catch (reason) {
      setError(nasErrorText(reason));
    } finally {
      setWorking(false);
    }
  };
  const changed = (movie: CinemaMovie): void => {
    setSelected(movie);
    setRevision((old) => old + 1);
  };
  const play = (movie: CinemaMovie, resume = true): void => {
    void run(async () => {
      setPlayerOpen(true);
      await call('cinema:play', { id: movie.item.id, resume });
    });
  };
  const hero =
    catalog.movies.find((movie) => movie.posterUrl || movie.info.overview) || catalog.movies[0];
  return (
    <section className="cinema-page" aria-label="영상 컬렉션">
      <header className="cinema-header">
        <div>
          <p className="cinema-eyebrow">YOUR PRIVATE CINEMA</p>
          <h1>나의 영상 컬렉션</h1>
          <p>NAS와 PC에 보관한 이야기를 한곳에서.</p>
        </div>
        <div className="cinema-actions">
          <Button variant="primary" onClick={() => setSourcesOpen(true)}>
            영상 추가
          </Button>
          <Button onClick={() => setSourcesOpen(true)}>폴더 관리</Button>
          <details className="cinema-tools">
            <summary>관리 도구</summary>
            <div className="cinema-actions">
              <Button onClick={onNas}>NAS 관리 열기</Button>
              <Button onClick={onFiles}>파일 관리 화면 열기</Button>
              <Button
                disabled={working || indexing.running || !roots.length}
                onClick={() =>
                  void run(async () => {
                    await call('cinema:sync', { rootId: query.rootId });
                    setRevision((old) => old + 1);
                  })
                }
              >
                {indexing.running ? '동기화 중…' : '동기화'}
              </Button>
              <Button onClick={() => setProviderOpen(true)}>영화 정보 설정</Button>
              <Button
                disabled={working || importing?.running || !catalog.movies.length}
                onClick={() =>
                  void run(async () => {
                    setImporting(
                      await call('cinema:import.start', {
                        ids: catalog.movies.map((movie) => movie.item.id),
                      }),
                    );
                  })
                }
              >
                목록의 로컬 정보 읽기
              </Button>
            </div>
          </details>
        </div>
      </header>
      {error && (
        <p role="alert" className="cinema-error">
          {error}
        </p>
      )}
      {importing && importing.total > 0 && (
        <div className="cinema-import" role="status">
          <span>
            로컬 정보 {importing.completed}/{importing.total} · 가져옴 {importing.imported} · 건너뜀{' '}
            {importing.skipped}
            {importing.current ? ` · ${importing.current}` : ''}
            {importing.cancelled ? ' · 중지 요청됨' : ''}
          </span>
          {importing.running && (
            <Button
              disabled={importing.cancelled}
              onClick={() =>
                void run(async () => {
                  setImporting(await call('cinema:import.cancel'));
                })
              }
            >
              현재 항목 후 중지
            </Button>
          )}
        </div>
      )}
      {hero && query.shelf === 'all' && !query.search && !query.genre && !query.offset && (
        <div className="cinema-hero">
          <div className="cinema-hero-copy">
            <span className="cinema-eyebrow">내 보관함에서 만나보세요</span>
            <h2>{hero.info.title}</h2>
            <p className="cinema-facts">
              {hero.info.year ?? '나의 영상'} ·{' '}
              {hero.info.genres.join(' · ') || '아직 분류하지 않은 작품'}
              {hero.item.durationSec ? ` · ${formatDuration(hero.item.durationSec)}` : ''}
            </p>
            <p className="cinema-overview">
              {hero.info.overview ||
                '포스터와 영화 정보를 연결해 나만의 영화관을 완성하세요. 원본 영상은 그대로 보관합니다.'}
            </p>
            <div className="cinema-actions">
              <Button
                variant="primary"
                disabled={working || hero.item.missing}
                onClick={() => play(hero)}
              >
                {hero.positionMs && !hero.watched ? '이어보기' : '재생'}
              </Button>
              <Button onClick={() => setSelected(hero)}>작품 정보</Button>
            </div>
          </div>
          <Poster movie={hero} hero />
        </div>
      )}
      <div className="cinema-toolbar">
        <nav aria-label="컬렉션 분류">
          {shelves.map(([value, label]) => (
            <button
              key={value}
              aria-current={query.shelf === value ? 'page' : undefined}
              onClick={() => setQuery((old) => ({ ...old, shelf: value, offset: 0 }))}
            >
              {label}
            </button>
          ))}
        </nav>
        <div className="cinema-filters">
          <input
            aria-label="작품 검색"
            placeholder="제목으로 찾아보세요"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select
            aria-label="컬렉션 보관 위치"
            value={query.rootId ?? ''}
            onChange={(e) =>
              setQuery((old) => ({ ...old, rootId: e.target.value || null, offset: 0 }))
            }
          >
            <option value="">모든 보관 위치</option>
            {roots.map((root) => (
              <option key={root.id} value={root.id}>
                {root.path.startsWith('\\\\') ? 'NAS · ' : ''}
                {root.path.split(/[\\/]/).filter(Boolean).pop()}
              </option>
            ))}
          </select>
          <select
            aria-label="영화 장르"
            value={query.genre}
            onChange={(e) => setQuery((old) => ({ ...old, genre: e.target.value, offset: 0 }))}
          >
            <option value="">모든 장르</option>
            {catalog.genres.map((genre) => (
              <option key={genre}>{genre}</option>
            ))}
          </select>
          <select
            aria-label="작품 정렬"
            value={query.sort}
            onChange={(e) =>
              setQuery((old) => ({
                ...old,
                sort: e.target.value as CinemaQuery['sort'],
                offset: 0,
              }))
            }
          >
            <option value="recent">최근 등록</option>
            <option value="title">제목순</option>
            <option value="year">개봉 연도</option>
          </select>
        </div>
      </div>
      <div className="cinema-section-title">
        <h2>{shelves.find(([value]) => value === query.shelf)?.[1]}</h2>
        <span role="status">
          {loading ? '불러오는 중…' : `${catalog.total}편`}
          {indexing.running ? ` · 분석 ${indexing.processed}/${indexing.total}` : ''}
        </span>
      </div>
      {indexing.lastError && <p className="cinema-error">동기화 안내: {indexing.lastError}</p>}
      <div className="cinema-grid" role="list" aria-label="작품 목록" aria-busy={loading}>
        {catalog.movies.map((movie) => (
          <button
            key={movie.item.id}
            className="cinema-card"
            role="listitem"
            aria-label={`${movie.info.title} 작품 정보`}
            onClick={() => setSelected(movie)}
          >
            <div className="cinema-cover">
              <Poster movie={movie} />
              <span className="cinema-badges">
                {movie.watchlist && <span>나의 목록</span>}
                {movie.watched && <span>감상 완료</span>}
                {movie.item.path.startsWith('\\\\') && <span>NAS</span>}
                {movie.item.missing && <span>연결 확인</span>}
              </span>
              {movie.positionMs > 0 && !movie.watched && (
                <progress
                  aria-label={`${movie.info.title} 시청 진행`}
                  value={movie.positionMs}
                  max={Math.max(movie.positionMs, (movie.item.durationSec ?? 0) * 1000)}
                />
              )}
            </div>
            <strong>{movie.info.title}</strong>
            <span>
              {movie.info.year ?? '연도 미지정'} · {movie.info.genres[0] ?? '개인 영상'}
            </span>
          </button>
        ))}
      </div>
      {!loading && !catalog.movies.length && (
        <div className="cinema-empty">
          <h2>{roots.length ? '이곳에 작품을 모아보세요' : '당신만의 영화관을 시작하세요'}</h2>
          <p>
            {roots.length
              ? '다른 분류를 선택하거나 보관 폴더를 동기화하세요.'
              : 'NAS 공유 폴더나 PC 영상 폴더를 등록하면 포스터 중심으로 감상할 수 있습니다.'}
          </p>
          <div className="cinema-actions">
            <Button variant="primary" onClick={() => setSourcesOpen(true)}>
              영상 폴더 추가
            </Button>
          </div>
        </div>
      )}
      <footer className="cinema-pagination">
        <Button
          disabled={!query.offset || loading}
          onClick={() =>
            setQuery((old) => ({ ...old, offset: Math.max(0, old.offset - old.limit) }))
          }
        >
          이전
        </Button>
        <span>
          {Math.floor(query.offset / query.limit) + 1} /{' '}
          {Math.max(1, Math.ceil(catalog.total / query.limit))}
        </span>
        <Button
          disabled={loading || query.offset + query.limit >= catalog.total}
          onClick={() => setQuery((old) => ({ ...old, offset: old.offset + old.limit }))}
        >
          다음
        </Button>
      </footer>
      {playerOpen && <NextPlayerControl itemId={null} />}
      {selected && (
        <MovieDetails
          key={selected.item.id}
          movie={selected}
          changed={changed}
          close={() => setSelected(null)}
          play={(resume) => play(selected, resume)}
        />
      )}
      {providerOpen && <ProviderSettings close={() => setProviderOpen(false)} />}
      {sourcesOpen && (
        <LibrarySourcesDialog
          initialRoots={roots}
          close={() => setSourcesOpen(false)}
          onNas={onNas}
          changed={(rootId) => {
            setSearch('');
            setQuery((old) => ({ ...old, rootId, search: '', genre: '', shelf: 'all', offset: 0 }));
            setRevision((old) => old + 1);
          }}
        />
      )}
    </section>
  );
}

function Poster({ movie, hero = false }: { movie: CinemaMovie; hero?: boolean }): ReactNode {
  const [thumb, setThumb] = useState<{ id: string; url: string | null } | null>(null),
    [failed, setFailed] = useState<string | null>(null);
  const url = movie.posterUrl ?? (thumb?.id === movie.item.id ? thumb.url : null);
  const element = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (movie.posterUrl) return;
    const node = element.current;
    if (!node) return;
    let alive = true;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        void call('library:thumb', { id: movie.item.id })
          .then((result) => {
            if (alive) setThumb({ id: movie.item.id, url: result?.url ?? null });
          })
          .catch(() => {});
      },
      { rootMargin: '150px' },
    );
    observer.observe(node);
    return () => {
      alive = false;
      observer.disconnect();
    };
  }, [movie.item.id, movie.posterUrl]);
  return (
    <div className={`cinema-poster ${hero ? 'is-hero' : ''}`} ref={element}>
      {url && failed !== url ? (
        <img
          src={url}
          alt={`${movie.info.title} 포스터`}
          loading="lazy"
          onError={() => setFailed(url)}
        />
      ) : (
        <div className="cinema-poster-fallback">
          <span>▶</span>
          <strong>{movie.info.title}</strong>
          <small>{movie.info.year ?? 'MY COLLECTION'}</small>
        </div>
      )}
    </div>
  );
}

function MovieDetails({
  movie,
  changed,
  close,
  play,
}: {
  movie: CinemaMovie;
  changed: (movie: CinemaMovie) => void;
  close: () => void;
  play: (resume: boolean) => void;
}): ReactNode {
  const [editing, setEditing] = useState(false),
    [info, setInfo] = useState<MovieInfo>(movie.info),
    [genresText, setGenresText] = useState(movie.info.genres.join(', ')),
    [castText, setCastText] = useState(movie.info.cast.join(', ')),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [find, setFind] = useState(false),
    [query, setQuery] = useState(movie.info.title),
    [candidates, setCandidates] = useState<MovieCandidate[]>([]);
  const run = async (action: () => Promise<CinemaMovie | null>): Promise<void> => {
    setBusy(true);
    setError('');
    try {
      const result = await action();
      if (result) {
        changed(result);
        setInfo(result.info);
        setGenresText(result.info.genres.join(', '));
        setCastText(result.info.cast.join(', '));
        setEditing(false);
        setFind(false);
      }
    } catch (reason) {
      setError(nasErrorText(reason));
    } finally {
      setBusy(false);
    }
  };
  return (
    <NasDialog
      title={movie.info.title}
      onClose={() => {
        if (!busy) close();
      }}
    >
      <div className="cinema-detail">
        <Poster movie={movie} />
        <div>
          <p className="cinema-facts">
            {movie.info.year ?? '연도 미지정'} · {movie.info.genres.join(' · ') || '장르 미지정'} ·{' '}
            {formatDuration(movie.item.durationSec ?? 0)}
          </p>
          {movie.info.tagline && (
            <p>
              <em>{movie.info.tagline}</em>
            </p>
          )}
          <p className="cinema-description">
            {movie.info.overview || '아직 등록한 줄거리가 없습니다.'}
          </p>
          <dl>
            <dt>감독</dt>
            <dd>{movie.info.director || '미등록'}</dd>
            <dt>출연</dt>
            <dd>{movie.info.cast.join(', ') || '미등록'}</dd>
            <dt>원제</dt>
            <dd>{movie.info.originalTitle || '미등록'}</dd>
            <dt>보관 파일</dt>
            <dd title={movie.item.path}>{movie.item.fileName}</dd>
            <dt>정보 출처</dt>
            <dd>
              {movie.info.source === 'tmdb'
                ? 'TMDB'
                : movie.info.source === 'nfo'
                  ? '로컬 NFO'
                  : movie.info.source === 'manual'
                    ? '직접 입력'
                    : '파일명 추정'}
            </dd>
          </dl>
          <div className="cinema-actions">
            <Button
              variant="primary"
              disabled={busy || movie.item.missing}
              onClick={() => play(true)}
            >
              {movie.positionMs && !movie.watched
                ? `${formatDuration(movie.positionMs / 1000)}부터 이어보기`
                : '재생'}
            </Button>
            {movie.positionMs > 0 && (
              <Button disabled={busy || movie.item.missing} onClick={() => play(false)}>
                처음부터
              </Button>
            )}
            <Button
              disabled={busy}
              onClick={() =>
                void run(() =>
                  call('cinema:flags', { id: movie.item.id, watchlist: !movie.watchlist }),
                )
              }
            >
              {movie.watchlist ? '나의 목록에서 제외' : '나의 목록에 추가'}
            </Button>
            <Button
              disabled={busy}
              onClick={() =>
                void run(() => call('cinema:flags', { id: movie.item.id, watched: !movie.watched }))
              }
            >
              {movie.watched ? '미시청으로 표시' : '감상 완료로 표시'}
            </Button>
          </div>
        </div>
      </div>
      <div className="cinema-actions cinema-detail-tools">
        <Button disabled={busy} onClick={() => setEditing(!editing)}>
          영화 정보 편집
        </Button>
        <Button
          disabled={busy}
          onClick={() => void run(() => call('cinema:poster', { id: movie.item.id }))}
        >
          포스터 선택
        </Button>
        <Button
          disabled={busy}
          onClick={() => void run(() => call('cinema:sidecar', { id: movie.item.id }))}
        >
          옆의 NFO·포스터 가져오기
        </Button>
        <Button disabled={busy} onClick={() => setFind(!find)}>
          TMDB에서 검색
        </Button>
      </div>
      {error && (
        <p role="alert" className="cinema-error">
          {error}
        </p>
      )}
      {editing && (
        <form
          className="cinema-edit"
          onSubmit={(event) => {
            event.preventDefault();
            void run(() =>
              call('cinema:save', {
                id: movie.item.id,
                info: {
                  ...info,
                  genres: genresText
                    .split(',')
                    .map((v) => v.trim())
                    .filter(Boolean),
                  cast: castText
                    .split(',')
                    .map((v) => v.trim())
                    .filter(Boolean),
                },
              }),
            );
          }}
        >
          <label>
            작품 제목
            <input
              required
              maxLength={300}
              value={info.title}
              onChange={(e) => setInfo((old) => ({ ...old, title: e.target.value }))}
            />
          </label>
          <label>
            원제
            <input
              maxLength={300}
              value={info.originalTitle}
              onChange={(e) => setInfo((old) => ({ ...old, originalTitle: e.target.value }))}
            />
          </label>
          <label>
            개봉 연도
            <input
              type="number"
              min={1880}
              max={2200}
              value={info.year ?? ''}
              onChange={(e) =>
                setInfo((old) => ({ ...old, year: e.target.value ? Number(e.target.value) : null }))
              }
            />
          </label>
          <label>
            장르 (쉼표 구분)
            <input value={genresText} onChange={(e) => setGenresText(e.target.value)} />
          </label>
          <label>
            감독
            <input
              maxLength={300}
              value={info.director}
              onChange={(e) => setInfo((old) => ({ ...old, director: e.target.value }))}
            />
          </label>
          <label>
            출연진 (쉼표 구분)
            <input value={castText} onChange={(e) => setCastText(e.target.value)} />
          </label>
          <label className="cinema-wide">
            줄거리
            <textarea
              rows={5}
              maxLength={12000}
              value={info.overview}
              onChange={(e) => setInfo((old) => ({ ...old, overview: e.target.value }))}
            />
          </label>
          <Button type="submit" variant="primary" disabled={busy}>
            영화 정보 저장
          </Button>
        </form>
      )}
      {find && (
        <div className="cinema-matches">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              setBusy(true);
              setError('');
              void call('cinema:search', { query })
                .then(setCandidates)
                .catch((reason: unknown) => setError(nasErrorText(reason)))
                .finally(() => setBusy(false));
            }}
          >
            <label>
              영화 검색어
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                maxLength={200}
                required
              />
            </label>
            <Button disabled={busy} type="submit">
              영화 검색
            </Button>
          </form>
          <p>제목·연도를 확인한 작품을 선택하세요. 선택 전에는 기존 정보를 바꾸지 않습니다.</p>
          {candidates.map((candidate) => (
            <article key={candidate.id}>
              <div>
                <strong>
                  {candidate.title} ({candidate.year ?? '연도 미상'})
                </strong>
                <p>{candidate.overview}</p>
              </div>
              <Button
                disabled={busy}
                onClick={() =>
                  void run(() => call('cinema:match', { id: movie.item.id, movieId: candidate.id }))
                }
              >
                이 작품으로 연결
              </Button>
            </article>
          ))}
        </div>
      )}
    </NasDialog>
  );
}

function ProviderSettings({ close }: { close: () => void }): ReactNode {
  const [enabled, setEnabled] = useState(false),
    [configured, setConfigured] = useState(false),
    [token, setToken] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [loaded, setLoaded] = useState(false);
  useEffect(() => {
    let alive = true;
    void call('cinema:provider.status')
      .then((result) => {
        if (alive) {
          setEnabled(result.enabled);
          setConfigured(result.configured);
          setLoaded(true);
        }
      })
      .catch((reason: unknown) => {
        if (alive) setError(nasErrorText(reason));
      });
    return () => {
      alive = false;
    };
  }, []);
  return (
    <NasDialog
      title="영화 정보 설정"
      onClose={() => {
        if (!busy) close();
      }}
    >
      <form
        className="cinema-provider"
        onSubmit={(event) => {
          event.preventDefault();
          setBusy(true);
          setError('');
          void call('cinema:provider.configure', { enabled, ...(token ? { token } : {}) })
            .then((result) => {
              setConfigured(result.configured);
              setToken('');
              close();
            })
            .catch((reason: unknown) => setError(nasErrorText(reason)))
            .finally(() => setBusy(false));
        }}
      >
        <h3>오프라인이 기본입니다</h3>
        <p>
          직접 입력과 영상 옆 NFO·포스터는 인터넷 없이 사용할 수 있습니다. 영화 파일과 NAS 로그인
          정보는 외부 영화 서비스로 전송하지 않습니다.
        </p>
        <label className="cinema-check">
          <input
            type="checkbox"
            checked={enabled}
            disabled={!loaded || busy}
            onChange={(e) => setEnabled(e.target.checked)}
          />
          TMDB 영화 정보 조회 허용
        </label>
        <p>
          허용 후 검색할 때 영화 검색어를 TMDB로 전송하고, 선택한 영화의 정보와 포스터를
          내려받습니다. 영상 전체를 자동으로 업로드하거나 검색하지 않습니다.
        </p>
        <label>
          TMDB API Read Access Token
          <input
            type="password"
            disabled={!loaded || busy}
            autoComplete="off"
            value={token}
            maxLength={4096}
            onChange={(e) => setToken(e.target.value)}
            placeholder={
              configured ? '암호화 보관 중 · 변경할 때만 입력' : 'TMDB 계정의 API 설정에서 발급'
            }
          />
        </label>
        <p>
          토큰은 Windows 암호화 저장소로 보관합니다. 조회 허용을 끄고 저장하면 보관 토큰도
          삭제합니다.
        </p>
        <details>
          <summary>데이터 출처 / Credits</summary>
          <img src={new URL('./tmdb-logo.svg', import.meta.url).href} alt="TMDB" width={100} />
          <p>This product uses the TMDB API but is not endorsed or certified by TMDB.</p>
          <p>TMDB · https://www.themoviedb.org</p>
        </details>
        {error && (
          <p role="alert" className="cinema-error">
            {error}
          </p>
        )}
        <Button type="submit" variant="primary" disabled={busy || !loaded}>
          설정 저장
        </Button>
      </form>
    </NasDialog>
  );
}
