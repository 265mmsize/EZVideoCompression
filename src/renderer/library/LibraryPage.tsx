import { resolveLibraryLocation, parentLibraryLocation } from '../features/browser/libraryLocation';
import { LibraryFolderTree } from '../features/browser/LibraryFolderTree';
import { useBrowserLocation, useBrowserAddress } from '../features/browser/useBrowserLocation';
import { BrowserNavigation, BrowserTools } from '../features/browser/FileBrowser';
import { useBrowserState } from '../features/browser/BrowserSessionContext';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type {
  DuplicateGroup,
  LibraryItem,
  LibraryQuery,
  LibraryRoot,
  LibraryTreeNode,
  MediaLabel,
} from '../../shared/types/domain';
import { MEDIA_LABELS } from '../../shared/types/domain';
import { useAppStore } from '../hooks/useAppStore';
import { formatBytes, formatDuration } from '../format';
import { Button, ProgressBar } from '../components/ui';
import { Icon } from '../design-system/Icon';
import { MediaGrid, invalidateThumbCaches } from './MediaGrid';
import { MediaDetail } from './MediaDetail';
import {
  DETAIL_PRESETS,
  clampDetailWidth,
  readDetailWidth,
  saveDetailWidth,
  type DetailWidth,
} from './detailWidth';
import { LABEL_COLORS, LABEL_NAMES, libraryApi } from './libraryActions';

const PAGE = 300;

const DEFAULT_QUERY: LibraryQuery = {
  rootId: null,
  dir: null,
  kinds: [],
  search: '',
  minRating: 0,
  label: null,
  tags: [],
  compressed: 'any',
  includeMissing: false,
  sort: 'name',
  order: 'asc',
  limit: PAGE,
  offset: 0,
};

export function LibraryPage({
  onCompare,
  onEdit,
  onViewer,
  onPlay,
}: {
  onCompare: (jobId: string) => void;
  onEdit: (path: string) => void;
  onViewer: (ids: string[], startId: string) => void;
  onPlay: (id: string, items: { id: string; fileName: string }[]) => void;
}): ReactNode {
  const { indexing, settings } = useAppStore();
  const [roots, setRoots] = useState<LibraryRoot[]>([]);
  const [trees, setTrees] = useState<Record<string, LibraryTreeNode>>({});
  const [storedQuery, setQuery] = useBrowserState<LibraryQuery>('library:query', DEFAULT_QUERY);
  const navigation = useBrowserLocation<{ rootId: string | null; dir: string | null }>(
    'library:location',
    { rootId: storedQuery.rootId, dir: storedQuery.dir },
  );
  const query = useMemo(
    () => ({ ...storedQuery, ...navigation.location }),
    [storedQuery, navigation.location],
  );
  const currentPath = query.dir ?? roots.find((root) => root.id === query.rootId)?.path ?? '';
  const [navigationError, setNavigationError] = useState('');
  const [address, setAddress] = useBrowserAddress(currentPath);
  const [items, setItems] = useState<LibraryItem[]>([]);
  const [total, setTotal] = useState(0);
  const [selected, setSelected] = useBrowserState<Set<string>>('library:selected', new Set());
  const [view, setView] = useBrowserState<'grid' | 'list'>('library:view', 'grid');
  const [tags, setTags] = useState<{ name: string; count: number }[]>([]);
  const [dupes, setDupes] = useState<DuplicateGroup[] | null>(null);
  const [includeSub, setIncludeSub] = useState<boolean>(settings?.includeSubfoldersDefault ?? true);
  // 상세(미리보기) 패널 너비: 프리셋 스위치 또는 드래그 핸들로 조절하고 브라우저 저장소에 기억한다
  const [detailWidth, setDetailWidth] = useState<DetailWidth>(() => readDetailWidth());
  const setDetail = (w: DetailWidth): void => {
    setDetailWidth(w);
    saveDetailWidth(w);
  };
  const dragRef = useRef<{ startX: number; startW: number } | null>(null);
  const onHandleDown = (e: React.MouseEvent): void => {
    e.preventDefault();
    const startW = detailWidth === 'max' ? DETAIL_PRESETS.l : detailWidth;
    dragRef.current = { startX: e.clientX, startW };
    const move = (ev: MouseEvent): void => {
      const d = dragRef.current;
      if (!d) return;
      setDetailWidth(clampDetailWidth(d.startW + (d.startX - ev.clientX)));
    };
    const up = (ev: MouseEvent): void => {
      const d = dragRef.current;
      dragRef.current = null;
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      if (d) setDetail(clampDetailWidth(d.startW + (d.startX - ev.clientX)));
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };
  const loadingRef = useRef(false);
  const loadGeneration = useRef(0);
  const priorQuery = useRef(query);
  const wasIndexing = useRef(false);

  const loadRoots = useCallback(async () => {
    const r = await libraryApi.listRoots();
    if (!r) return;
    setRoots(r);
    const t: Record<string, LibraryTreeNode> = {};
    for (const root of r) {
      const tree = await libraryApi.tree(root.id);
      if (tree) t[root.id] = tree;
    }
    setTrees(t);
    const tg = await libraryApi.tags();
    if (tg) setTags(tg);
  }, []);

  const load = useCallback(async (q: LibraryQuery, append: boolean) => {
    if (append && loadingRef.current) return;
    const generation = ++loadGeneration.current;
    loadingRef.current = true;
    try {
      const res = await libraryApi.query(q);
      if (!res || generation !== loadGeneration.current) return;
      setTotal(res.total);
      setItems((prev) => (append ? [...prev, ...res.items] : res.items));
    } finally {
      if (generation === loadGeneration.current) loadingRef.current = false;
    }
  }, []);

  useEffect(() => {
    // 초기 조회는 외부 시스템(IPC) 호출이다. 결과 반영은 비동기 콜백에서 이뤄진다.
    queueMicrotask(() => void loadRoots());
  }, [loadRoots]);

  useEffect(() => {
    if (priorQuery.current !== query) setSelected(new Set());
    priorQuery.current = query;
    void load({ ...query, offset: 0 }, false);
  }, [query, load, setSelected]);

  // 인덱싱이 끝나면 목록·트리를 새로 읽는다
  useEffect(() => {
    if (wasIndexing.current && !indexing.running) {
      invalidateThumbCaches();
      void loadRoots();
      void load({ ...query, offset: 0 }, false);
    }
    wasIndexing.current = indexing.running;
  }, [indexing.running, loadRoots, load, query]);

  const needMore = useCallback(() => {
    if (items.length >= total) return;
    void load({ ...query, offset: items.length }, true);
  }, [items.length, total, query, load]);

  const onSelect = (id: string, multi: boolean): void => {
    setSelected((prev) => {
      const next = new Set(multi ? prev : []);
      if (multi && prev.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectedItem = useMemo(() => {
    if (selected.size !== 1) return null;
    const id = [...selected][0];
    return items.find((i) => i.id === id) ?? null;
  }, [selected, items]);

  const patchItem = (it: LibraryItem): void =>
    setItems((prev) => prev.map((p) => (p.id === it.id ? it : p)));

  /** 목록에서 이전·다음 항목 선택 (킹뷰 ← → 넘김, 킹플레이어 PgUp/PgDn) */
  const stepSelection = (dir: 1 | -1): void => {
    if (!selectedItem) return;
    const idx = items.findIndex((i) => i.id === selectedItem.id);
    const next = idx < 0 ? undefined : items[idx + dir];
    if (next) setSelected(new Set([next.id]));
  };
  /** 현재 목록의 이미지 가운데 선택한 항목부터 킹뷰로 연다 */
  const openViewer = (startId: string): void => {
    const ids = items.filter((i) => i.kind === 'image' && !i.missing).map((i) => i.id);
    if (!ids.includes(startId)) return;
    onViewer(ids, startId);
  };
  const openPlayer = (id: string): void => {
    const videos = items.filter((item) => item.kind === 'video' && !item.missing);
    if (videos.some((item) => item.id === id))
      onPlay(
        id,
        videos.map(({ id, fileName }) => ({ id, fileName })),
      );
  };
  // Ctrl+M: 선택한 이미지를 킹뷰로 연다
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'm' || !selectedItem) return;
      e.preventDefault();
      openViewer(selectedItem.id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // 목록과 선택이 바뀔 때만 다시 등록한다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedItem, items]);
  // Alt+1~5: 선택한 항목에 별점을 매기고 다음 항목으로 넘어간다 (킹뷰 별점 선별)
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (!e.altKey || !/^[1-5]$/.test(e.key) || !selectedItem) return;
      e.preventDefault();
      const rating = Number(e.key);
      void libraryApi.setMeta(selectedItem.id, { rating }).then((updated) => {
        if (updated) patchItem(updated);
        stepSelection(1);
      });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // patchItem/stepSelection 은 매 렌더 새로 만들어지지만 상태만 읽으므로 선택·목록이 바뀔 때만 다시 등록한다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedItem, items]);

  const addRoot = async (): Promise<void> => {
    const r = await libraryApi.addRoot(includeSub);
    if (r) await loadRoots();
  };

  const removeRoot = async (id: string): Promise<void> => {
    if (
      !window.confirm(
        '이 폴더의 등록을 해제합니다. 파일은 삭제되지 않으며 앱의 항목·평점·태그 기록만 지워집니다. 계속할까요?',
      )
    )
      return;
    await libraryApi.removeRoot(id);
    if (query.rootId === id) navigation.navigate({ rootId: null, dir: null });
    await loadRoots();
    setQuery((q) => (q.rootId === id ? { ...q, rootId: null, dir: null } : { ...q }));
  };

  const findDuplicates = async (): Promise<void> => {
    const g = await libraryApi.duplicates();
    if (g) setDupes(g);
  };

  return (
    <div data-file-browser className="flex h-full min-h-0 gap-4 p-4">
      {/* 왼쪽: 폴더 */}
      <nav
        aria-label="라이브러리 폴더"
        className="flex w-[200px] shrink-0 flex-col gap-3 overflow-y-auto border-r border-[var(--c-border)] pr-3"
      >
        <div className="px-2 text-xs font-medium text-[var(--c-muted)]">보관 폴더</div>
        <div className="flex flex-col items-start gap-2">
          <Button variant="primary" onClick={() => void addRoot()}>
            <Icon name="folder" size={16} />
            폴더 등록
          </Button>
          <label className="flex items-center gap-1 text-xs">
            <input
              type="checkbox"
              checked={includeSub}
              onChange={(e) => setIncludeSub(e.target.checked)}
            />{' '}
            하위 폴더 포함
          </label>
        </div>
        <LibraryFolderTree
          roots={roots}
          trees={trees}
          rootId={query.rootId}
          dir={query.dir}
          onPick={(rootId, dir) => navigation.navigate({ rootId, dir })}
          actions={(root) => (
            <details className="px-2 text-xs text-[var(--c-muted)]">
              <summary className="w-fit cursor-pointer py-1">폴더 관리</summary>
              <div className="flex flex-col items-start py-1">
                <Button
                  onClick={() => void libraryApi.reindex(root.id)}
                  aria-label={`${root.path} 다시 인덱싱`}
                  disabled={indexing.running}
                >
                  <Icon name="history" size={14} /> 다시 인덱싱
                </Button>
                <Button
                  onClick={() => void removeRoot(root.id)}
                  aria-label={`${root.path} 등록 해제`}
                >
                  <Icon name="close" size={14} /> 등록 해제
                </Button>
              </div>
            </details>
          )}
        />
        {indexing.running && (
          <div className="mt-auto space-y-1 text-xs">
            <ProgressBar
              ratio={indexing.total > 0 ? indexing.processed / indexing.total : null}
              label="인덱싱 진행률"
            />
            <p className="truncate text-[var(--c-muted)]" title={indexing.currentFile ?? ''}>
              인덱싱 {indexing.processed}/{indexing.total}
            </p>
            <Button onClick={() => void libraryApi.cancelIndexing()}>인덱싱 취소</Button>
          </div>
        )}
        {indexing.lastError && (
          <p className="text-xs text-[var(--c-danger)]">{indexing.lastError}</p>
        )}
      </nav>

      {/* 가운데: 필터 + 그리드. 상세가 '최대'이면 숨긴다 */}
      <div
        className={`flex min-w-0 flex-1 flex-col gap-3 ${selectedItem && detailWidth === 'max' ? 'hidden' : ''}`}
      >
        <BrowserNavigation
          address={address}
          onAddress={setAddress}
          onGo={() => {
            const target = resolveLibraryLocation(roots, address);
            if (target) {
              setNavigationError('');
              navigation.navigate(target);
            } else setNavigationError('등록된 보관 폴더 안의 경로를 입력하세요.');
          }}
          back={navigation.back}
          forward={navigation.forward}
          up={
            query.dir || query.rootId
              ? () => {
                  const target = parentLibraryLocation(roots, query);
                  navigation.navigate(target);
                }
              : undefined
          }
          refresh={() => {
            void loadRoots();
            void load({ ...query, offset: 0 }, false);
          }}
        />
        {navigationError && <p role="alert">{navigationError}</p>}
        <FilterBar query={query} onChange={setQuery} tags={tags} view={view} onView={setView} />
        <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--c-muted)]">
          <span>
            {total}개 중 {items.length}개 표시
            {selected.size > 0 ? ` · ${String(selected.size)}개 선택` : ''}
          </span>
          {selected.size > 0 && (
            <>
              <Button variant="secondary" onClick={() => void libraryApi.enqueue([...selected])}>
                선택 항목 압축 대기열에 추가
              </Button>
              <Button onClick={() => setSelected(new Set())}>선택 해제</Button>
            </>
          )}
          <details className="ml-auto">
            <summary className="cursor-pointer rounded px-2 py-1.5 hover:bg-[var(--c-surface-2)]">
              목록 작업
            </summary>
            <div className="flex flex-wrap gap-1 py-1">
              <Button onClick={() => setSelected(new Set(items.map((i) => i.id)))}>
                모두 선택
              </Button>
              <Button onClick={() => void findDuplicates()}>중복 후보 찾기</Button>
            </div>
          </details>
        </div>
        {dupes && (
          <DuplicatesPanel
            groups={dupes}
            onClose={() => setDupes(null)}
            onPick={(id) => setSelected(new Set([id]))}
          />
        )}
        <div className="min-h-0 flex-1">
          <MediaGrid
            items={items}
            total={total}
            selectedIds={selected}
            onSelect={onSelect}
            onActivate={(id) => {
              const item = items.find((entry) => entry.id === id);
              if (item?.kind === 'video') openPlayer(id);
              else if (item?.kind === 'image') openViewer(id);
            }}
            onNeedMore={needMore}
            view={view}
          />
        </div>
      </div>

      {selectedItem && (
        <>
          {detailWidth !== 'max' && (
            <div
              role="separator"
              aria-label="미리보기 크기 조절"
              aria-orientation="vertical"
              title="끌어서 미리보기 크기 조절"
              onMouseDown={onHandleDown}
              className="w-1.5 shrink-0 cursor-col-resize rounded bg-[var(--c-border)] hover:bg-[var(--c-accent)]"
            />
          )}
          <MediaDetail
            key={selectedItem.id}
            item={selectedItem}
            onChanged={patchItem}
            onClose={() => setSelected(new Set())}
            onCompare={onCompare}
            onEdit={onEdit}
            onViewer={() => openViewer(selectedItem.id)}
            onPlay={() => openPlayer(selectedItem.id)}
            onStep={stepSelection}
            width={detailWidth}
            onWidth={setDetail}
          />
        </>
      )}
    </div>
  );
}

function FilterBar({
  query,
  onChange,
  tags,
  view,
  onView,
}: {
  query: LibraryQuery;
  onChange: (q: LibraryQuery) => void;
  tags: { name: string; count: number }[];
  view: 'grid' | 'list';
  onView: (v: 'grid' | 'list') => void;
}): ReactNode {
  const [search, setSearch] = useState(query.search);
  useEffect(() => {
    const t = setTimeout(() => {
      if (search !== query.search) onChange({ ...query, search });
    }, 250);
    return () => clearTimeout(t);
  }, [search, query, onChange]);
  const kind = query.kinds.length === 1 ? query.kinds[0] : 'all';
  const activeFilters = [
    query.minRating > 0,
    query.label !== null,
    query.tags.length > 0,
    query.compressed !== 'any',
    query.includeMissing,
  ].filter(Boolean).length;
  return (
    <div className="space-y-2 text-sm">
      <BrowserTools
        search={search}
        onSearch={setSearch}
        sort={`${query.sort}:${query.order}`}
        onSort={(value) => {
          const [sort, order] = value.split(':') as [LibraryQuery['sort'], LibraryQuery['order']];
          onChange({ ...query, sort, order });
        }}
        sortOptions={[
          { value: 'name:asc', label: '이름 ↑' },
          { value: 'name:desc', label: '이름 ↓' },
          { value: 'date:desc', label: '최근 수정' },
          { value: 'date:asc', label: '오래된 수정' },
          { value: 'size:desc', label: '큰 파일' },
          { value: 'size:asc', label: '작은 파일' },
          { value: 'duration:desc', label: '긴 영상' },
          { value: 'rating:desc', label: '평점 높은 순' },
        ]}
        view={view}
        onView={onView}
        extra={
          <select
            aria-label="종류"
            value={kind}
            onChange={(e) =>
              onChange({
                ...query,
                kinds: e.target.value === 'all' ? [] : [e.target.value as 'video' | 'image'],
              })
            }
          >
            <option value="all">영상+이미지</option>
            <option value="video">영상</option>
            <option value="image">이미지</option>
          </select>
        }
      />
      <details className="text-xs text-[var(--c-muted)]">
        <summary className="w-fit cursor-pointer rounded px-1 py-1.5 hover:text-[var(--c-text)]">
          상세 필터{activeFilters > 0 ? ` · ${String(activeFilters)}개 적용 중` : ''}
        </summary>
        <div className="flex flex-wrap items-center gap-2 pb-2 pt-1">
          <select
            className="rounded border border-[var(--c-border)] bg-[var(--c-surface)] p-1.5"
            value={query.minRating}
            onChange={(e) => onChange({ ...query, minRating: Number(e.target.value) })}
            aria-label="최소 평점"
          >
            <option value={0}>평점 전체</option>
            {[1, 2, 3, 4, 5].map((n) => (
              <option key={n} value={n}>
                {'★'.repeat(n)} 이상
              </option>
            ))}
          </select>
          <select
            className="rounded border border-[var(--c-border)] bg-[var(--c-surface)] p-1.5"
            value={query.label ?? ''}
            onChange={(e) =>
              onChange({
                ...query,
                label: e.target.value === '' ? null : (e.target.value as MediaLabel),
              })
            }
            aria-label="라벨"
          >
            <option value="">라벨 전체</option>
            {MEDIA_LABELS.map((l) => (
              <option key={l} value={l}>
                {LABEL_NAMES[l]}
              </option>
            ))}
          </select>
          <select
            className="rounded border border-[var(--c-border)] bg-[var(--c-surface)] p-1.5"
            value={query.tags[0] ?? ''}
            onChange={(e) =>
              onChange({ ...query, tags: e.target.value === '' ? [] : [e.target.value] })
            }
            aria-label="태그"
          >
            <option value="">태그 전체</option>
            {tags.map((t) => (
              <option key={t.name} value={t.name}>
                {t.name} ({t.count})
              </option>
            ))}
          </select>
          <select
            className="rounded border border-[var(--c-border)] bg-[var(--c-surface)] p-1.5"
            value={query.compressed}
            onChange={(e) =>
              onChange({ ...query, compressed: e.target.value as LibraryQuery['compressed'] })
            }
            aria-label="압축 여부"
          >
            <option value="any">압축 여부 전체</option>
            <option value="no">아직 압축 안 함</option>
            <option value="yes">압축 작업 있음</option>
          </select>
          <label className="flex items-center gap-1 text-xs">
            <input
              type="checkbox"
              checked={query.includeMissing}
              onChange={(e) => onChange({ ...query, includeMissing: e.target.checked })}
            />{' '}
            없어진 파일 포함
          </label>
          {activeFilters > 0 && (
            <Button
              onClick={() =>
                onChange({
                  ...query,
                  minRating: 0,
                  label: null,
                  tags: [],
                  compressed: 'any',
                  includeMissing: false,
                })
              }
            >
              상세 필터 초기화
            </Button>
          )}
        </div>
      </details>
    </div>
  );
}

function DuplicatesPanel({
  groups,
  onClose,
  onPick,
}: {
  groups: DuplicateGroup[];
  onClose: () => void;
  onPick: (id: string) => void;
}): ReactNode {
  const [hashes, setHashes] = useState<Record<string, string>>({});
  const verify = async (g: DuplicateGroup): Promise<void> => {
    const r = await libraryApi.verifyDuplicates(g.items.map((i) => i.id));
    if (r) setHashes((h) => ({ ...h, ...r.hashes }));
  };
  return (
    <section
      aria-label="중복 후보"
      className="max-h-56 overflow-y-auto rounded-lg border border-[var(--c-border)] bg-[var(--c-surface)] p-2 text-xs"
    >
      <div className="mb-1 flex items-center justify-between">
        <span className="font-semibold">
          중복 후보 {groups.length}묶음 (크기·길이 동일 기준. "해시 확인"으로 동일 파일을
          확정합니다. 삭제는 하지 않습니다.)
        </span>
        <Button onClick={onClose}>닫기</Button>
      </div>
      {groups.length === 0 && <p className="text-[var(--c-muted)]">중복 후보가 없습니다.</p>}
      {groups.map((g) => (
        <div key={g.key} className="mb-1 rounded border border-[var(--c-border)] p-1">
          <div className="flex items-center gap-2">
            <span>
              {formatBytes(g.sizeBytes)}
              {g.durationSec !== null ? ` · ${formatDuration(g.durationSec)}` : ''} ·{' '}
              {g.items.length}개
            </span>
            <Button onClick={() => void verify(g)}>해시 확인</Button>
          </div>
          <ul>
            {g.items.map((i) => (
              <li key={i.id} className="flex items-center gap-2">
                <button
                  type="button"
                  className="truncate text-left text-[var(--c-accent)] hover:underline"
                  onClick={() => onPick(i.id)}
                  title={i.path}
                >
                  {i.path}
                </button>
                {hashes[i.id] && (
                  <span className="font-mono text-[var(--c-muted)]">
                    {hashes[i.id]?.slice(0, 12)}…
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

export { LABEL_COLORS };
