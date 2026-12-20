import { resolveLibraryLocation, parentLibraryLocation } from '../browser/libraryLocation';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { BrowserNavigation, BrowserTools, BrowserFileList } from '../browser/FileBrowser';
import { LibraryFolderTree } from '../browser/LibraryFolderTree';
import { useBrowserState } from '../browser/BrowserSessionContext';
import { useBrowserLocation, useBrowserAddress } from '../browser/useBrowserLocation';
import type {
  LibraryRoot,
  LibraryTreeNode,
  LibraryItem,
  LibraryQuery,
} from '../../../shared/types/domain';
import { call } from '../../api';
import { Button } from '../../components/ui';
import { Icon } from '../../design-system/Icon';
import { formatBytes, formatDuration } from '../../format';
import { errorText } from '../../stores/appStore';
import type { PlaybackListItem } from './playbackSession';

const PAGE_SIZE = 50;
export function LibraryVideoPicker({
  onSelect,
  onClose,
  onManage,
}: {
  onSelect: (id: string, items: PlaybackListItem[]) => void;
  onClose: () => void;
  onManage: () => void;
}): ReactNode {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [search, setSearch] = useBrowserState('player:library:search', '');
  const [sort, setSort] = useBrowserState('player:library:sort', 'name:asc');
  const [view, setView] = useBrowserState<'grid' | 'list'>('player:library:view', 'list');
  const [selected, setSelected] = useBrowserState('player:library:selected', '');
  const [roots, setRoots] = useState<LibraryRoot[]>([]);
  const [trees, setTrees] = useState<Record<string, LibraryTreeNode>>({});
  const navigation = useBrowserLocation<{ rootId: string | null; dir: string | null }>(
    'player:library:location',
    { rootId: null, dir: null },
  );
  const { location } = navigation;
  const path = location.dir ?? roots.find((root) => root.id === location.rootId)?.path ?? '';
  const [address, setAddress] = useBrowserAddress(path);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    void call('library:roots.list')
      .then(async (values) => {
        const pairs = await Promise.all(
          values.map(
            async (root) => [root.id, await call('library:tree', { rootId: root.id })] as const,
          ),
        );
        if (active) {
          setRoots(values);
          setTrees(Object.fromEntries(pairs));
        }
      })
      .catch((reason: unknown) => {
        if (active) setError(errorText(reason));
      });
    return () => {
      active = false;
    };
  }, []);
  const navigate = (rootId: string | null, dir: string | null): void => {
    navigation.navigate({ rootId, dir });
    setOffset(0);
    setSelected('');
  };
  const [offset, setOffset] = useBrowserState('player:library:offset', 0);
  const [items, setItems] = useState<LibraryItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const element = dialog.current;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    element?.showModal();
    element?.querySelector<HTMLInputElement>('input[type="search"]')?.focus();
    return () => {
      element?.close();
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);
  useEffect(() => {
    let alive = true;
    const timer = setTimeout(
      () => {
        setLoading(true);
        setError('');
        const query: LibraryQuery = {
          rootId: location.rootId,
          dir: location.dir,
          kinds: ['video'],
          search: search.trim(),
          minRating: 0,
          label: null,
          tags: [],
          compressed: 'any',
          includeMissing: false,
          sort: sort.split(':')[0] as LibraryQuery['sort'],
          order: sort.split(':')[1] as LibraryQuery['order'],
          limit: PAGE_SIZE,
          offset,
        };
        void call('library:items.query', query)
          .then((result) => {
            if (alive) {
              setItems(result.items);
              setTotal(result.total);
            }
          })
          .catch((reason: unknown) => {
            if (alive) setError(errorText(reason));
          })
          .finally(() => {
            if (alive) setLoading(false);
          });
      },
      search.trim() ? 180 : 0,
    );
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [search, offset, retry, location, sort]);
  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      data-file-browser
      className="video-picker"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          onClose();
        }
      }}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <header className="video-picker-header">
        <div>
          <h2 id={titleId}>라이브러리에서 영상 선택</h2>
          <p>영상을 선택한 뒤 Enter 또는 두 번 클릭하여 재생합니다.</p>
        </div>
        <Button aria-label="영상 선택 닫기" onClick={onClose}>
          <Icon name="close" />
        </Button>
      </header>
      <div className="file-browser-layout">
        <LibraryFolderTree
          roots={roots}
          trees={trees}
          rootId={location.rootId}
          dir={location.dir}
          onPick={navigate}
        />
        <div className="file-browser-pane">
          <BrowserNavigation
            address={address}
            onAddress={setAddress}
            onGo={() => {
              const target = resolveLibraryLocation(roots, address);
              if (target) {
                navigate(target.rootId, target.dir);
              } else setError('등록된 보관 폴더 안의 경로를 입력하세요.');
            }}
            back={
              navigation.back
                ? () => {
                    setOffset(0);
                    setSelected('');
                    navigation.back?.();
                  }
                : undefined
            }
            forward={
              navigation.forward
                ? () => {
                    setOffset(0);
                    setSelected('');
                    navigation.forward?.();
                  }
                : undefined
            }
            up={
              location.dir || location.rootId
                ? () => {
                    const target = parentLibraryLocation(roots, location);
                    navigate(target.rootId, target.dir);
                  }
                : undefined
            }
            refresh={() => setRetry((value) => value + 1)}
          />
          <BrowserTools
            search={search}
            onSearch={(value) => {
              setSearch(value);
              setOffset(0);
              setSelected('');
            }}
            searchLabel="영상 제목 검색"
            sort={sort}
            onSort={(value) => {
              setSort(value);
              setOffset(0);
            }}
            sortOptions={[
              { value: 'name:asc', label: '이름 ↑' },
              { value: 'name:desc', label: '이름 ↓' },
              { value: 'date:desc', label: '최근 수정' },
              { value: 'size:desc', label: '큰 파일' },
              { value: 'duration:desc', label: '긴 영상' },
            ]}
            view={view}
            onView={setView}
          />
          <div className="video-picker-results" aria-busy={loading}>
            {error ? (
              <div role="alert" className="video-picker-empty">
                <p>{error}</p>
                <Button onClick={() => setRetry((value) => value + 1)}>다시 불러오기</Button>
              </div>
            ) : loading ? (
              <p role="status" className="video-picker-empty">
                영상을 불러오는 중…
              </p>
            ) : items.length === 0 ? (
              <div className="video-picker-empty">
                <Icon name="video" size={28} />
                <p>{search ? '검색 결과가 없습니다.' : '라이브러리에 등록된 영상이 없습니다.'}</p>
              </div>
            ) : (
              <BrowserFileList
                label="선택할 영상"
                items={items.map((item) => ({
                  id: item.id,
                  name: item.fileName,
                  disabled: item.missing,
                  detail: formatDuration(item.durationSec) + ' · ' + formatBytes(item.sizeBytes),
                }))}
                selected={selected}
                onSelect={setSelected}
                onActivate={(id) => {
                  if (items.some((item) => item.id === id && !item.missing))
                    onSelect(
                      id,
                      items
                        .filter((item) => !item.missing)
                        .map(({ id, fileName }) => ({ id, fileName })),
                    );
                }}
                view={view}
              />
            )}
          </div>
        </div>
      </div>
      <footer className="video-picker-footer">
        <Button
          disabled={loading || !items.some((item) => item.id === selected && !item.missing)}
          onClick={() =>
            onSelect(
              selected,
              items.filter((item) => !item.missing).map(({ id, fileName }) => ({ id, fileName })),
            )
          }
        >
          선택한 영상 재생
        </Button>
        <Button onClick={onManage}>라이브러리 관리</Button>
        <span>{total}개 영상 · 현재 페이지가 재생 목록으로 열립니다.</span>
        <Button
          disabled={loading || offset === 0}
          onClick={() => setOffset((value) => Math.max(0, value - PAGE_SIZE))}
        >
          이전 목록
        </Button>
        <Button
          disabled={loading || offset + PAGE_SIZE >= total}
          onClick={() => setOffset((value) => value + PAGE_SIZE)}
        >
          다음 목록
        </Button>
      </footer>
    </dialog>
  );
}
