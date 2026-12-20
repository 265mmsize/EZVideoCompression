import { BrowserNavigation, BrowserTools } from '../browser/FileBrowser';
import {
  useEffect,
  useEffectEvent,
  useCallback,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type DragEvent,
} from 'react';
import { call, subscribe } from '../../api';
import { Button } from '../../components/ui';
import { Icon } from '../../design-system/Icon';
import { NextPlayerControl } from '../../library/NextPlayerControl';
import { nasErrorText as errorText } from './explorerModel';
import {
  validNasManagedPath,
  type NasConnection,
  type NasFileEntry,
  type NasFileOperation,
  type NasFileTask,
  type NasTrashItem,
} from '../../../shared/nas';
import { NasDialog } from './NasDialog';
import { NasFolderTree } from './NasFolderTree';
import type { NasWorkspaceSession, NasFolderSnapshot } from './nasWorkspaceSession';
import { useNasDragAndDrop } from './useNasDragAndDrop';
import {
  chooseNasSelection,
  fileType,
  pushNasHistory,
  sortNasEntries,
  setNasClipboard,
  trackNasMove,
  reconcileNasMoves,
  formatNasSize,
  useNasClipboard,
  type NasHistory,
  type NasSort,
} from './explorerModel';

type Dialog =
  | { type: 'mkdir' | 'rename'; name: string; paths: string[] }
  | { type: 'trash'; paths: string[] }
  | { type: 'properties'; entry: NasFileEntry }
  | { type: 'destination'; action: 'copy' | 'move'; paths: string[] }
  | { type: 'recycle' };
const taskNames: Record<NasFileTask['type'], string> = {
  mkdir: '새 폴더',
  rename: '이름 변경',
  copy: '복사',
  move: '이동',
  trash: '복구함 이동',
  restore: '복원',
  upload: '업로드',
  download: '다운로드',
};
const statusNames: Record<NasFileTask['status'], string> = {
  queued: '대기',
  running: '진행 중',
  cancelling: '취소 중',
  done: '완료',
  failed: '실패',
  cancelled: '취소됨',
};
const pageSize = 100;

export function NasExplorer({
  connection,
  onLibrary,
  session,
}: {
  connection: NasConnection;
  onLibrary: () => void;
  session: NasWorkspaceSession;
}): ReactNode {
  const id = connection.id;
  const [restored] = useState(() => session.read(connection));
  const snapshot = restored?.snapshot;
  const [treeCache] = useState(() =>
    restored?.stale
      ? new Map<string, NasFolderSnapshot>()
      : (snapshot?.tree ?? new Map<string, NasFolderSnapshot>()),
  );
  const [stale, setStale] = useState(restored?.stale ?? false);
  const reloadStarted = useRef(false);
  const [relative, setRelative] = useState(snapshot?.relative ?? ''),
    [address, setAddress] = useState(snapshot?.address ?? ''),
    [entries, setEntries] = useState<NasFileEntry[]>(snapshot?.entries ?? []),
    [offset, setOffset] = useState<number | null>(snapshot?.offset ?? null);
  const [connected, setConnected] = useState(snapshot?.connected ?? false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [status, setStatus] = useState(
      snapshot?.connected
        ? '이전 폴더 목록을 복원했습니다.'
        : '연결 / 새로고침을 눌러 공유 폴더를 여세요.',
    );
  const [history, setHistory] = useState<NasHistory>(
      snapshot?.history ?? { paths: [''], index: 0 },
    ),
    [search, setSearch] = useState(snapshot?.search ?? ''),
    [sort, setSort] = useState<NasSort>(snapshot?.sort ?? 'name'),
    [descending, setDescending] = useState(snapshot?.descending ?? false),
    [view, setView] = useState<'details' | 'tiles'>(snapshot?.view ?? 'details'),
    [page, setPage] = useState(snapshot?.page ?? 0);
  const [selected, setSelected] = useState<string[]>(snapshot?.selected ?? []),
    [dialog, setDialog] = useState<Dialog | null>(null),
    [tasks, setTasks] = useState<NasFileTask[]>([]),
    [context, setContext] = useState<{ x: number; y: number } | null>(null);
  const [treeVersion, setTreeVersion] = useState(0),
    [treeVisible, setTreeVisible] = useState(snapshot?.treeVisible ?? true),
    [playerOpen, setPlayerOpen] = useState(false);
  const [destinationId, setDestinationId] = useState(id),
    [destinationPath, setDestinationPath] = useState(''),
    [connections, setConnections] = useState<NasConnection[]>([]),
    [trash, setTrash] = useState<NasTrashItem[]>([]),
    [restoreIds, setRestoreIds] = useState<string[]>([]);
  const alive = useRef(false),
    pending = useRef(false),
    anchor = useRef<string | null>(null),
    list = useRef<HTMLDivElement>(null);
  const clipboard = useNasClipboard();
  const addressInput = useRef<HTMLInputElement>(null);
  const contextMenu = useRef<HTMLDivElement>(null);
  const filtered = useMemo(
    () =>
      sortNasEntries(
        entries.filter((entry) =>
          entry.name.toLocaleLowerCase().includes(search.toLocaleLowerCase()),
        ),
        sort,
        descending,
      ),
    [entries, search, sort, descending],
  );
  const shown = filtered.slice(page * pageSize, (page + 1) * pageSize);
  const updateTask = useCallback(
    (task: NasFileTask): void =>
      setTasks((old) => [task, ...old.filter((value) => value.id !== task.id)].slice(0, 24)),
    [],
  );
  const run = async (action: () => Promise<void>): Promise<void> => {
    setError('');
    try {
      await action();
    } catch (reason) {
      if (alive.current) setError(errorText(reason));
    }
  };
  const open = useCallback(
    async (path: string, start = 0, historyIndex?: number): Promise<void> => {
      if (pending.current) return;
      let target = path;
      if (target.toLowerCase() === connection.path.toLowerCase()) target = '';
      else if (target.toLowerCase().startsWith(connection.path.toLowerCase() + '\\'))
        target = target.slice(connection.path.length + 1);
      if (!validNasManagedPath(target)) {
        setError('등록한 NAS 공유 폴더 안의 경로를 입력하세요.');
        return;
      }
      pending.current = true;
      setBusy(true);
      setError('');
      setContext(null);
      try {
        const result = await call('nas:directory', { id, relativePath: target, offset: start });
        if (!alive.current) return;
        setEntries((old) =>
          start === 0
            ? result.entries
            : [
                ...new Map(
                  [...old, ...result.entries].map((item) => [item.relativePath, item]),
                ).values(),
              ],
        );
        setOffset(result.nextOffset);
        setRelative(target);
        setAddress(target);
        setConnected(true);
        setStale(false);
        if (target !== relative)
          requestAnimationFrame(() => {
            if (alive.current && !document.querySelector('dialog[open]')) list.current?.focus();
          });
        if (start === 0) {
          setSelected((old) =>
            target === relative
              ? old.filter((path) => result.entries.some((entry) => entry.relativePath === path))
              : [],
          );
          anchor.current = null;
          setPage(0);
          if (target !== relative) setSearch('');
          setHistory((old) =>
            historyIndex === undefined
              ? pushNasHistory(old, target)
              : { ...old, index: historyIndex },
          );
        }
        setStatus('연결됨');
      } catch (reason) {
        if (alive.current) {
          setError(errorText(reason));
          setStale(true);
        }
      } finally {
        pending.current = false;
        if (alive.current) setBusy(false);
      }
    },
    [id, connection.path, relative],
  );
  useEffect(() => {
    alive.current = true;
    void call('nas:files.tasks')
      .then((values) => {
        if (alive.current) {
          setTasks(values);
          reconcileNasMoves(values);
        }
      })
      .catch((reason: unknown) => {
        if (alive.current) setError(errorText(reason));
      });
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(
    () =>
      subscribe('nas:files.changed', (task) => {
        updateTask(task);
        reconcileNasMoves([task]);
        if (
          ['done', 'failed', 'cancelled'].includes(task.status) &&
          connected &&
          task.connectionIds.includes(id)
        ) {
          treeCache.clear();
          setTreeVersion((old) => old + 1);
          void open(relative);
        }
      }),
    [open, relative, connected, updateTask, id, treeCache],
  );
  useEffect(() => {
    if (restored?.stale && restored.snapshot.connected && !reloadStarted.current) {
      reloadStarted.current = true;
      void open(restored.snapshot.relative);
    }
  }, [open, restored]);
  useEffect(() => {
    session.write(
      connection,
      {
        relative,
        address,
        entries,
        offset,
        connected,
        history,
        search,
        sort,
        descending,
        view,
        page,
        selected,
        treeVisible,
        tree: treeCache,
      },
      stale || busy,
    );
  }, [
    session,
    connection,
    relative,
    address,
    entries,
    offset,
    connected,
    history,
    search,
    sort,
    descending,
    view,
    page,
    selected,
    treeVisible,
    stale,
    busy,
    treeCache,
  ]);
  useEffect(() => {
    if (!context) return;
    const frame = requestAnimationFrame(() =>
      contextMenu.current?.querySelector<HTMLButtonElement>('button')?.focus(),
    );
    const close = (): void => setContext(null);
    document.addEventListener('click', close);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('click', close);
    };
  }, [context]);
  const start = async (request: NasFileOperation): Promise<void> => {
    await run(async () => {
      const task = await call('nas:files.start', request);
      if (alive.current) {
        updateTask(task);
        setDialog(null);
      }
    });
  };
  const refresh = (): void => {
    treeCache.clear();
    setTreeVersion((old) => old + 1);
    void open(relative);
  };
  const drag = useNasDragAndDrop(id, busy || !connected || !!dialog, (request) => {
    setContext(null);
    setStatus(`${request.type === 'copy' ? '복사' : '이동'} 작업을 시작합니다.`);
    void start(request);
  });
  const parent = (): string => relative.split('\\').slice(0, -1).join('\\');
  const navigateHistory = (step: number): void => {
    const index = history.index + step;
    const path = history.paths[index];
    if (path !== undefined) void open(path, 0, index);
  };
  const select = (entry: NasFileEntry, ctrl = false, shift = false): void => {
    setSelected((old) =>
      chooseNasSelection(
        old,
        entry.relativePath,
        filtered.map((v) => v.relativePath),
        anchor.current,
        ctrl,
        shift,
      ),
    );
    if (!shift) anchor.current = entry.relativePath;
  };
  const selectedEntries = entries.filter((entry) => selected.includes(entry.relativePath));
  const play = async (entry: NasFileEntry): Promise<void> => {
    if (entry.kind === 'folder') {
      await open(entry.relativePath);
      return;
    }
    if (entry.kind === 'video')
      await run(async () => {
        await call('nas:play', { id, relativePath: entry.relativePath });
        setPlayerOpen(true);
        setStatus('HongsPlayer에서 재생 중');
      });
    else setDialog({ type: 'properties', entry });
  };
  const copy = (mode: 'copy' | 'move'): void => {
    if (!selected.length) return;
    setNasClipboard({ id, paths: [...selected], mode });
    setStatus(
      `${selected.length}개 ${mode === 'copy' ? '복사' : '잘라내기'} 준비 · 대상 폴더에서 붙여넣으세요.`,
    );
    setContext(null);
  };
  const paste = (): void => {
    if (clipboard)
      void run(async () => {
        const task = await call('nas:files.start', {
          type: clipboard.mode,
          id: clipboard.id,
          paths: clipboard.paths,
          destinationId: id,
          parent: relative,
        });
        if (clipboard.mode === 'move') {
          trackNasMove(task.id, clipboard);
          reconcileNasMoves(await call('nas:files.tasks'));
        }
        updateTask(task);
      });
  };
  const destination = (action: 'copy' | 'move'): void => {
    setDestinationId(id);
    setDestinationPath(relative);
    setDialog({ type: 'destination', action, paths: [...selected] });
    void call('nas:list')
      .then(setConnections)
      .catch((reason: unknown) => setError(errorText(reason)));
  };
  const recycle = (): void => {
    setDialog({ type: 'recycle' });
    setRestoreIds([]);
    setTrash([]);
    void run(async () => {
      const values = await call('nas:files.trash', { id });
      if (alive.current) setTrash(values);
    });
  };
  const keys = (event: KeyboardEvent | globalThis.KeyboardEvent): void => {
    if (event.defaultPrevented) return;
    if (event.target instanceof Element && event.target.closest('dialog,[role="menu"]')) return;
    if (
      event.altKey &&
      event.key === 'Enter' &&
      selectedEntries[0] &&
      selectedEntries.length === 1
    ) {
      event.preventDefault();
      setDialog({ type: 'properties', entry: selectedEntries[0] });
      return;
    }
    if (event.altKey && ['ArrowLeft', 'ArrowRight', 'ArrowUp'].includes(event.key)) {
      event.preventDefault();
      if (event.key === 'ArrowLeft') navigateHistory(-1);
      else if (event.key === 'ArrowRight') navigateHistory(1);
      else void open(parent());
      return;
    }
    if (event.key === 'F5') {
      event.preventDefault();
      refresh();
      return;
    }
    if (
      event.key === 'F4' ||
      (event.altKey && event.key.toLowerCase() === 'd') ||
      ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'l')
    ) {
      event.preventDefault();
      addressInput.current?.focus();
      addressInput.current?.select();
      return;
    }
    if (
      event.target instanceof HTMLInputElement ||
      event.target instanceof HTMLSelectElement ||
      event.target instanceof HTMLTextAreaElement
    )
      return;
    const ctrl = event.ctrlKey || event.metaKey;
    let handled = true;
    if (ctrl && event.key.toLowerCase() === 'a') {
      setSelected(filtered.slice(0, 200).map((v) => v.relativePath));
      setStatus('불러온 검색 결과에서 최대 200개를 선택했습니다.');
    } else if (ctrl && event.key.toLowerCase() === 'c') copy('copy');
    else if (ctrl && event.key.toLowerCase() === 'x') copy('move');
    else if (ctrl && event.key.toLowerCase() === 'v') paste();
    else if (ctrl && event.shiftKey && event.key.toLowerCase() === 'n')
      setDialog({ type: 'mkdir', name: '새 폴더', paths: [] });
    else if (event.key === 'Backspace') void open(parent());
    else if (event.key === 'F2' && selectedEntries[0] && selectedEntries.length === 1)
      setDialog({ type: 'rename', name: selectedEntries[0].name, paths: [...selected] });
    else if (event.key === 'Delete' && selected.length)
      setDialog({ type: 'trash', paths: [...selected] });
    else if (event.key === 'Escape') {
      setContext(null);
      setSelected([]);
    } else if (event.key === 'Enter' && selectedEntries[0] && selectedEntries.length === 1)
      void play(selectedEntries[0]);
    else if (event.key === ' ') {
      const focused = (document.activeElement as HTMLElement | null)?.dataset.entry;
      const item = filtered.find((entry) => entry.relativePath === focused);
      if (item) select(item, true, event.shiftKey);
    } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && filtered.length) {
      const focused = (document.activeElement as HTMLElement | null)?.dataset.entry;
      const current = filtered.findIndex((v) => v.relativePath === focused);
      const index = Math.max(
        0,
        Math.min(
          filtered.length - 1,
          (current < 0 ? (event.key === 'ArrowDown' ? -1 : filtered.length) : current) +
            (event.key === 'ArrowDown' ? 1 : -1),
        ),
      );
      const item = filtered[index];
      if (!item) return;
      select(item, ctrl, event.shiftKey);
      setPage(Math.floor(index / pageSize));
      requestAnimationFrame(() =>
        list.current?.querySelector<HTMLElement>(`[data-index="${index}"]`)?.focus(),
      );
    } else handled = false;
    if (handled) event.preventDefault();
  };
  const backgroundKeys = useEffectEvent((event: globalThis.KeyboardEvent) => keys(event));
  useEffect(() => {
    const handle = (event: globalThis.KeyboardEvent): void => {
      if (document.activeElement === document.body && !event.defaultPrevented)
        backgroundKeys(event);
    };
    window.addEventListener('keydown', handle);
    return () => window.removeEventListener('keydown', handle);
  }, []);
  const sortBy = (field: NasSort): void => {
    if (sort === field) setDescending((old) => !old);
    else {
      setSort(field);
      setDescending(false);
    }
    setPage(0);
  };
  const rowEvents = (entry: NasFileEntry, index: number) => ({
    draggable: connected && !busy,
    onDragStart: (event: DragEvent<HTMLElement>) => {
      const paths = selected.includes(entry.relativePath) ? selected : [entry.relativePath];
      if (!selected.includes(entry.relativePath)) setSelected(paths);
      setContext(null);
      drag.begin(event, paths);
      setStatus(`${paths.length}개 항목 · 폴더에 놓으면 이동 · Ctrl을 누르면 복사`);
    },
    onDragEnd: drag.end,
    ...(entry.kind === 'folder' ? drag.target(entry.relativePath) : {}),
    tabIndex: 0,
    'data-entry': entry.relativePath,
    'data-index': index,
    onClick: (event: MouseEvent) => select(entry, event.ctrlKey || event.metaKey, event.shiftKey),
    onDoubleClick: () => {
      void play(entry);
    },
    onContextMenu: (event: MouseEvent) => {
      event.preventDefault();
      if (!selected.includes(entry.relativePath)) select(entry);
      setContext({
        x: Math.min(event.clientX, window.innerWidth - 215),
        y: Math.min(event.clientY, window.innerHeight - 340),
      });
    },
  });
  const icon = (entry: NasFileEntry): ReactNode => (
    <Icon
      name={
        entry.kind === 'folder'
          ? 'folder'
          : entry.kind === 'video'
            ? 'video'
            : entry.kind === 'subtitle'
              ? 'subtitles'
              : 'file'
      }
      size={view === 'tiles' ? 30 : 18}
    />
  );
  return (
    <div data-file-browser className="nas-explorer" onKeyDown={keys}>
      <BrowserNavigation
        address={address}
        onAddress={setAddress}
        onGo={() => void open(address)}
        inputRef={addressInput}
        label="NAS 주소"
        disabled={busy}
        back={history.index > 0 ? () => navigateHistory(-1) : undefined}
        forward={history.index < history.paths.length - 1 ? () => navigateHistory(1) : undefined}
        up={relative ? () => void open(parent()) : undefined}
        refresh={refresh}
        refreshLabel="연결 / 새로고침"
      />
      <nav className="nas-breadcrumbs" aria-label="현재 NAS 경로">
        <button disabled={busy} onClick={() => void open('')} {...drag.target('')}>
          {connection.name}
        </button>
        {relative
          .split('\\')
          .filter(Boolean)
          .map((segment, index) => (
            <span key={index}>
              ›{' '}
              <button
                {...drag.target(
                  relative
                    .split('\\')
                    .slice(0, index + 1)
                    .join('\\'),
                )}
                disabled={busy}
                onClick={() =>
                  void open(
                    relative
                      .split('\\')
                      .slice(0, index + 1)
                      .join('\\'),
                  )
                }
              >
                {segment}
              </button>
            </span>
          ))}
      </nav>
      <div className="nas-command-bar" role="toolbar" aria-label="NAS 파일 작업">
        <Button
          disabled={!connected || busy}
          onClick={() => setDialog({ type: 'mkdir', name: '새 폴더', paths: [] })}
        >
          새 폴더
        </Button>
        <Button disabled={!selected.length || busy} onClick={() => copy('copy')}>
          복사
        </Button>
        <Button disabled={!selected.length || busy} onClick={() => copy('move')}>
          잘라내기
        </Button>
        <Button disabled={!clipboard || !connected || busy} onClick={paste}>
          붙여넣기
        </Button>
        <Button
          disabled={selectedEntries.length !== 1 || busy}
          onClick={() =>
            setDialog({
              type: 'rename',
              name: selectedEntries[0]?.name ?? '',
              paths: [...selected],
            })
          }
        >
          이름 변경
        </Button>
        <Button
          disabled={!selected.length || busy}
          onClick={() => setDialog({ type: 'trash', paths: [...selected] })}
        >
          삭제
        </Button>
        <details className="nas-more">
          <summary>더 보기</summary>
          <div>
            <Button disabled={!selected.length} onClick={() => destination('copy')}>
              다른 폴더로 복사
            </Button>
            <Button disabled={!selected.length} onClick={() => destination('move')}>
              다른 폴더로 이동
            </Button>
            <Button
              disabled={!connected}
              onClick={() =>
                void run(async () => {
                  const task = await call('nas:files.upload', { id, parent: relative });
                  if (task) updateTask(task);
                })
              }
            >
              파일 업로드
            </Button>
            <Button
              disabled={!selected.length}
              onClick={() =>
                void run(async () => {
                  const task = await call('nas:files.download', { id, paths: selected });
                  if (task) updateTask(task);
                })
              }
            >
              선택 다운로드
            </Button>
            <Button
              disabled={!connected}
              onClick={() =>
                void run(async () => {
                  await call('nas:files.copyPath', {
                    id,
                    paths: selected.length ? selected : [relative],
                  });
                  setStatus('경로를 Windows 클립보드에 복사했습니다.');
                })
              }
            >
              경로 복사
            </Button>
            <Button
              disabled={!connected}
              onClick={() =>
                void run(async () => {
                  await call('nas:files.explorer', {
                    id,
                    relativePath: selected.length === 1 ? (selected[0] ?? relative) : relative,
                  });
                })
              }
            >
              Windows 탐색기에서 보기
            </Button>
            <Button
              disabled={!connected}
              onClick={() =>
                void run(async () => {
                  await call('nas:addLibrary', {
                    id,
                    relativePath: relative,
                    includeSubfolders: false,
                  });
                  setStatus('현재 폴더를 라이브러리에 등록했습니다.');
                })
              }
            >
              현재 폴더를 라이브러리에 등록
            </Button>
            <Button onClick={onLibrary}>라이브러리 열기</Button>
            <Button
              disabled={selectedEntries.length !== 1}
              onClick={() => {
                const entry = selectedEntries[0];
                if (entry) setDialog({ type: 'properties', entry });
              }}
            >
              속성
            </Button>
          </div>
        </details>
        <span className="nas-toolbar-space" />
        <Button disabled={!connected} onClick={recycle}>
          복구함
        </Button>
        <Button aria-pressed={treeVisible} onClick={() => setTreeVisible((old) => !old)}>
          폴더 트리
        </Button>
      </div>
      <BrowserTools
        search={search}
        onSearch={(value) => {
          setSearch(value);
          setPage(0);
        }}
        searchLabel="현재 목록 검색"
        sort={sort}
        onSort={(value) => {
          setSort(value as NasSort);
          setPage(0);
        }}
        sortLabel="NAS 정렬"
        sortOptions={[
          { value: 'name', label: '이름' },
          { value: 'modified', label: '수정한 날짜' },
          { value: 'type', label: '종류' },
          { value: 'size', label: '크기' },
        ]}
        descending={descending}
        onDirection={() => setDescending((old) => !old)}
        view={view === 'details' ? 'list' : 'grid'}
        onView={(value) => setView(value === 'list' ? 'details' : 'tiles')}
      />
      {error && (
        <p role="alert" className="nas-error">
          {error}
        </p>
      )}
      <div className={`nas-browser ${treeVisible ? 'with-tree' : ''}`}>
        {treeVisible && (
          <aside className="nas-tree">
            <h3>폴더</h3>
            {connected ? (
              <NasFolderTree
                key={`${id}:${treeVersion}`}
                cache={treeCache}
                id={id}
                name={connection.name}
                current={relative}
                disabled={busy}
                onSelect={(path) => {
                  void open(path);
                }}
                dropTarget={drag.target}
              />
            ) : (
              <p className="nas-hint">연결하면 폴더를 탐색할 수 있습니다.</p>
            )}
          </aside>
        )}
        <div
          className="nas-file-pane"
          ref={list}
          tabIndex={0}
          aria-label="NAS 파일 탐색 영역"
          {...drag.target(relative)}
        >
          {view === 'details' ? (
            <table
              role="grid"
              aria-multiselectable="true"
              aria-label="NAS 파일 목록"
              aria-busy={busy}
            >
              <thead>
                <tr>
                  <th>
                    <input
                      type="checkbox"
                      aria-label="현재 페이지 전체 선택"
                      disabled={!shown.length}
                      checked={
                        !!shown.length && shown.every((v) => selected.includes(v.relativePath))
                      }
                      onChange={(event) =>
                        setSelected(
                          event.target.checked
                            ? [
                                ...new Set([...selected, ...shown.map((v) => v.relativePath)]),
                              ].slice(0, 200)
                            : selected.filter(
                                (path) => !shown.some((v) => v.relativePath === path),
                              ),
                        )
                      }
                    />
                  </th>
                  {(
                    [
                      ['name', '이름'],
                      ['modified', '수정한 날짜'],
                      ['type', '종류'],
                      ['size', '크기'],
                    ] as const
                  ).map(([field, title]) => (
                    <th
                      key={field}
                      aria-sort={
                        sort === field ? (descending ? 'descending' : 'ascending') : 'none'
                      }
                    >
                      <button onClick={() => sortBy(field)}>
                        {title}
                        {sort === field ? (descending ? ' ↓' : ' ↑') : ''}
                      </button>
                    </th>
                  ))}
                  <th>
                    <span className="sr-only">열기</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {shown.map((entry, index) => (
                  <tr
                    key={entry.relativePath}
                    aria-selected={selected.includes(entry.relativePath)}
                    className={selected.includes(entry.relativePath) ? 'is-selected' : ''}
                    {...rowEvents(entry, page * pageSize + index)}
                  >
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`${entry.name} 선택`}
                        checked={selected.includes(entry.relativePath)}
                        onClick={(event) => event.stopPropagation()}
                        onChange={() => select(entry, true)}
                      />
                    </td>
                    <td>
                      <span className="nas-file-name">
                        {icon(entry)}
                        <span title={entry.name}>{entry.name}</span>
                        {clipboard?.mode === 'move' &&
                          clipboard.id === id &&
                          clipboard.paths.includes(entry.relativePath) && <small>이동 대기</small>}
                      </span>
                    </td>
                    <td>
                      {entry.modifiedMs === null
                        ? '—'
                        : new Date(entry.modifiedMs).toLocaleString('ko-KR')}
                    </td>
                    <td>{fileType(entry)}</td>
                    <td>{entry.sizeBytes === null ? '—' : formatNasSize(entry.sizeBytes)}</td>
                    <td>
                      {(entry.kind === 'folder' || entry.kind === 'video') && (
                        <Button
                          disabled={busy}
                          onClick={(event) => {
                            event.stopPropagation();
                            void play(entry);
                          }}
                        >
                          {entry.kind === 'folder' ? '폴더 열기' : '재생'}
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div
              className="nas-tiles"
              role="listbox"
              aria-label="NAS 파일 목록"
              aria-multiselectable="true"
            >
              {shown.map((entry, index) => (
                <div
                  key={entry.relativePath}
                  role="option"
                  aria-selected={selected.includes(entry.relativePath)}
                  className={`nas-tile ${selected.includes(entry.relativePath) ? 'is-selected' : ''}`}
                  {...rowEvents(entry, page * pageSize + index)}
                >
                  {icon(entry)}
                  <span>{entry.name}</span>
                  <small>{fileType(entry)}</small>
                </div>
              ))}
            </div>
          )}
          {!shown.length && (
            <div className="nas-empty">
              <Icon name="folder" size={32} />
              <h2>
                {busy
                  ? '폴더를 읽고 있습니다…'
                  : !connected
                    ? '공유 폴더를 열 준비가 되었습니다'
                    : search
                      ? '일치하는 항목이 없습니다'
                      : '폴더가 비어 있습니다'}
              </h2>
              {!connected && <p>상단 연결 / 새로고침으로 파일을 불러오세요.</p>}
            </div>
          )}
        </div>
      </div>
      <footer className="nas-status">
        <span role="status" aria-live="polite">
          {busy ? '읽는 중…' : status} · {entries.length}개 불러옴 · {selected.length}개 선택
        </span>
        <span className="nas-hint">검색·정렬은 불러온 항목에 적용됩니다.</span>
      </footer>
      <div className="nas-pagination">
        <Button disabled={!page} onClick={() => setPage((old) => old - 1)}>
          이전 페이지
        </Button>
        <span>
          {page + 1} / {Math.max(1, Math.ceil(filtered.length / pageSize))}
        </span>
        <Button
          disabled={(page + 1) * pageSize >= filtered.length}
          onClick={() => setPage((old) => old + 1)}
        >
          다음 페이지
        </Button>
        {offset !== null && (
          <Button disabled={busy || offset > 100000} onClick={() => void open(relative, offset)}>
            다음 목록 불러오기
          </Button>
        )}
      </div>
      {!!tasks.length && (
        <details
          className="nas-task-panel"
          open={tasks.some((task) =>
            ['running', 'queued', 'cancelling', 'failed'].includes(task.status),
          )}
        >
          <summary>파일 작업 · 최근 {tasks.length}개</summary>
          {tasks.slice(0, 8).map((task) => (
            <div key={task.id} className="nas-task">
              <span>
                {taskNames[task.type]} · {statusNames[task.status]} · {task.completed}/{task.total}
                개
              </span>
              <span className="nas-hint">
                {task.totalBytes
                  ? `${formatNasSize(task.bytes)} / ${formatNasSize(task.totalBytes)}`
                  : task.current}
              </span>
              {task.totalBytes > 0 && <progress max={task.totalBytes} value={task.bytes} />}
              <span>{task.error}</span>
              {['queued', 'running'].includes(task.status) && (
                <Button
                  onClick={() =>
                    void run(async () => {
                      updateTask(await call('nas:files.cancel', { id: task.id }));
                    })
                  }
                >
                  취소
                </Button>
              )}
            </div>
          ))}
        </details>
      )}
      {playerOpen && <NextPlayerControl itemId={null} />}
      {context && (
        <div
          className="nas-context-menu"
          ref={contextMenu}
          role="menu"
          style={{ left: context.x, top: context.y }}
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              setContext(null);
              list.current?.focus();
            } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
              event.preventDefault();
              const buttons = [
                ...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'),
              ];
              const index = buttons.findIndex((button) => button === document.activeElement);
              const next =
                event.key === 'Home'
                  ? 0
                  : event.key === 'End'
                    ? buttons.length - 1
                    : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) %
                      buttons.length;
              buttons[next]?.focus();
            }
          }}
        >
          <button
            role="menuitem"
            onClick={() => {
              if (selectedEntries[0]) void play(selectedEntries[0]);
              setContext(null);
            }}
          >
            열기
          </button>
          <button role="menuitem" onClick={() => copy('copy')}>
            복사 · Ctrl+C
          </button>
          <button role="menuitem" onClick={() => copy('move')}>
            잘라내기 · Ctrl+X
          </button>
          <button
            role="menuitem"
            disabled={!clipboard}
            onClick={() => {
              paste();
              setContext(null);
            }}
          >
            붙여넣기 · Ctrl+V
          </button>
          <button
            role="menuitem"
            onClick={() => {
              destination('copy');
              setContext(null);
            }}
          >
            다른 폴더로 복사
          </button>
          <button
            role="menuitem"
            onClick={() => {
              destination('move');
              setContext(null);
            }}
          >
            다른 폴더로 이동
          </button>
          <button
            role="menuitem"
            disabled={selectedEntries.length !== 1}
            onClick={() => {
              setDialog({
                type: 'rename',
                name: selectedEntries[0]?.name ?? '',
                paths: [...selected],
              });
              setContext(null);
            }}
          >
            이름 변경 · F2
          </button>
          <button
            role="menuitem"
            onClick={() => {
              setDialog({ type: 'trash', paths: [...selected] });
              setContext(null);
            }}
          >
            복구함으로 삭제
          </button>
          <button
            role="menuitem"
            onClick={() => {
              if (selectedEntries[0]) setDialog({ type: 'properties', entry: selectedEntries[0] });
              setContext(null);
            }}
          >
            속성
          </button>
        </div>
      )}
      {dialog && (
        <NasDialog
          title={
            dialog.type === 'mkdir'
              ? '새 폴더'
              : dialog.type === 'rename'
                ? '이름 변경'
                : dialog.type === 'trash'
                  ? '선택한 항목 삭제'
                  : dialog.type === 'properties'
                    ? '파일 속성'
                    : dialog.type === 'destination'
                      ? dialog.action === 'copy'
                        ? '복사할 폴더 선택'
                        : '이동할 폴더 선택'
                      : 'NAS 복구함'
          }
          onClose={() => setDialog(null)}
        >
          {(dialog.type === 'mkdir' || dialog.type === 'rename') && (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                if (dialog.type === 'mkdir')
                  void start({ type: 'mkdir', id, parent: relative, name: dialog.name });
                else
                  void start({
                    type: 'rename',
                    id,
                    path: dialog.paths[0] ?? '',
                    name: dialog.name,
                  });
              }}
            >
              <label>
                이름
                <input
                  autoFocus
                  required
                  value={dialog.name}
                  onChange={(event) => setDialog({ ...dialog, name: event.target.value })}
                />
              </label>
              <p className="nas-hint">같은 이름의 파일은 덮어쓰지 않습니다.</p>
              <Button type="submit" variant="primary">
                저장
              </Button>
            </form>
          )}
          {dialog.type === 'trash' && (
            <div>
              <p>
                {dialog.paths.length}개 항목을 앱 복구함으로 이동합니다. 영구 삭제하지 않습니다.
              </p>
              <ul className="nas-dialog-items">
                {dialog.paths.slice(0, 15).map((path) => (
                  <li key={path}>{path}</li>
                ))}
              </ul>
              <Button
                variant="primary"
                onClick={() => void start({ type: 'trash', id, paths: dialog.paths })}
              >
                복구함으로 이동
              </Button>
            </div>
          )}
          {dialog.type === 'properties' && (
            <dl className="nas-properties">
              <dt>이름</dt>
              <dd>{dialog.entry.name}</dd>
              <dt>종류</dt>
              <dd>{fileType(dialog.entry)}</dd>
              <dt>경로</dt>
              <dd>
                {connection.path}\{dialog.entry.relativePath}
              </dd>
              <dt>크기</dt>
              <dd>
                {dialog.entry.sizeBytes === null
                  ? '폴더 합산 크기는 계산하지 않습니다.'
                  : formatNasSize(dialog.entry.sizeBytes)}
              </dd>
              <dt>수정일</dt>
              <dd>
                {dialog.entry.modifiedMs === null
                  ? '알 수 없음'
                  : new Date(dialog.entry.modifiedMs).toLocaleString('ko-KR')}
              </dd>
            </dl>
          )}
          {dialog.type === 'destination' && (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void start({
                  type: dialog.action,
                  id,
                  paths: dialog.paths,
                  destinationId,
                  parent: destinationPath,
                });
              }}
            >
              <label>
                대상 NAS
                <select
                  value={destinationId}
                  onChange={(event) => {
                    setDestinationId(event.target.value);
                    setDestinationPath('');
                  }}
                >
                  {connections.map((value) => (
                    <option key={value.id} value={value.id}>
                      {value.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                대상 폴더
                <input
                  value={destinationPath}
                  onChange={(event) => setDestinationPath(event.target.value)}
                  placeholder="공유 폴더 루트"
                />
              </label>
              <div className="nas-destination-tree">
                <NasFolderTree
                  key={destinationId}
                  id={destinationId}
                  name={connections.find((v) => v.id === destinationId)?.name ?? connection.name}
                  current={destinationPath}
                  onSelect={setDestinationPath}
                />
              </div>
              <p className="nas-hint">
                복사는 다른 공유 폴더에도 가능합니다. 이동은 같은 공유 폴더 안에서 지원합니다.
              </p>
              <Button type="submit" variant="primary">
                {dialog.action === 'copy' ? '여기로 복사' : '여기로 이동'}
              </Button>
            </form>
          )}
          {dialog.type === 'recycle' && (
            <div>
              <p className="nas-hint">
                이 앱에서 삭제한 항목을 원래 위치로 복원합니다. 같은 이름이 있으면 덮어쓰지
                않습니다.
              </p>
              <ul className="nas-dialog-items">
                {trash.map((item) => (
                  <li key={item.id}>
                    <label>
                      <input
                        type="checkbox"
                        checked={restoreIds.includes(item.id)}
                        onChange={(event) =>
                          setRestoreIds((old) =>
                            event.target.checked
                              ? [...old, item.id].slice(0, 200)
                              : old.filter((id) => id !== item.id),
                          )
                        }
                      />
                      <span>{item.originalPath}</span>
                      <small>{new Date(item.deletedAt).toLocaleString('ko-KR')}</small>
                    </label>
                  </li>
                ))}
              </ul>
              {!trash.length && <p>복원할 항목이 없습니다.</p>}
              <Button
                disabled={!restoreIds.length}
                onClick={() => void start({ type: 'restore', id, trashIds: restoreIds })}
              >
                선택 복원
              </Button>
            </div>
          )}
          {error && (
            <p role="alert" className="nas-error">
              {error}
            </p>
          )}
        </NasDialog>
      )}
    </div>
  );
}
