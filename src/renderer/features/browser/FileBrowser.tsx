import { useEffect, useRef, type ReactNode, type RefObject } from 'react';
import { Button } from '../../components/ui';
import { Icon } from '../../design-system/Icon';
import './fileBrowser.css';
export interface BrowserEntry {
  id: string;
  name: string;
  folder?: boolean;
  detail?: string;
  disabled?: boolean;
  label?: string;
}
export function BrowserFileList({
  items,
  selected,
  onSelect,
  onActivate,
  label,
  view = 'list',
}: {
  items: BrowserEntry[];
  selected: string;
  onSelect: (id: string) => void;
  onActivate: (id: string) => void;
  label: string;
  view?: 'grid' | 'list';
}): ReactNode {
  const host = useRef<HTMLDivElement>(null);
  return (
    <div
      ref={host}
      className={`file-browser-results ${view === 'grid' ? 'is-grid' : ''}`}
      onKeyDown={(event) => {
        const focused =
          event.target instanceof Element
            ? event.target.closest<HTMLButtonElement>('button[data-entry-id]')
            : null;
        const active = focused?.dataset.entryId ?? selected;
        const position = items.findIndex((item) => item.id === active);
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          const index = Math.max(
            0,
            Math.min(items.length - 1, position + (event.key === 'ArrowDown' ? 1 : -1)),
          );
          const item = items[index];
          if (item) {
            onSelect(item.id);
            host.current?.querySelectorAll<HTMLButtonElement>('button')[index]?.focus();
          }
        } else if (
          event.key === 'Enter' &&
          active &&
          !items.find((item) => item.id === active)?.disabled
        ) {
          event.preventDefault();
          onActivate(active);
        }
      }}
    >
      <ul aria-label={label}>
        {items.map((item) => (
          <li key={item.id}>
            <button
              type="button"
              data-entry-id={item.id}
              disabled={item.disabled}
              aria-label={item.label}
              aria-pressed={selected === item.id}
              onClick={() => onSelect(item.id)}
              onDoubleClick={() => onActivate(item.id)}
            >
              <Icon name={item.folder ? 'folder' : 'video'} size={view === 'grid' ? 28 : 18} />
              <span className="min-w-0">
                <strong>{item.name}</strong>
                {item.detail && <small>{item.detail}</small>}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {items.length === 0 && (
        <p role="status" className="p-3 text-sm text-[var(--c-muted)]">
          표시할 폴더나 영상이 없습니다.
        </p>
      )}
    </div>
  );
}
export function BrowserNavigation({
  address,
  onAddress,
  onGo,
  back,
  forward,
  up,
  refresh,
  disabled = false,
  label = '폴더 경로',
  refreshLabel = '새로고침',
  inputRef,
}: {
  address: string;
  onAddress: (value: string) => void;
  onGo: () => void;
  back?: () => void;
  forward?: () => void;
  up?: () => void;
  refresh: () => void;
  disabled?: boolean;
  label?: string;
  refreshLabel?: string;
  inputRef?: RefObject<HTMLInputElement | null>;
}): ReactNode {
  const localInput = useRef<HTMLInputElement>(null);
  const input = inputRef ?? localInput;
  useEffect(() => {
    const root = input.current?.closest<HTMLElement>('[data-file-browser]');
    if (!root) return;
    const keys = (event: KeyboardEvent): void => {
      if (
        disabled ||
        !(event.target instanceof Element) ||
        event.target.closest('[data-file-browser]') !== root
      )
        return;
      let action: (() => void) | undefined;
      if (
        ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'l') ||
        event.key === 'F4' ||
        (event.altKey && event.key.toLowerCase() === 'd')
      ) {
        action = () => {
          input.current?.focus();
          input.current?.select();
        };
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
        action = () => root.querySelector<HTMLInputElement>('input[type="search"]')?.focus();
      } else if (event.altKey) {
        action =
          event.key === 'ArrowLeft'
            ? back
            : event.key === 'ArrowRight'
              ? forward
              : event.key === 'ArrowUp'
                ? up
                : undefined;
      } else if (event.key === 'F5') action = refresh;
      if (action) {
        event.preventDefault();
        action();
      }
    };
    root.addEventListener('keydown', keys);
    return () => root.removeEventListener('keydown', keys);
  }, [input, back, forward, up, refresh, disabled]);
  return (
    <div
      className="file-browser-navigation"
      data-browser-navigation
      onKeyDown={(event) => {
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'l') {
          event.preventDefault();
          input.current?.focus();
          input.current?.select();
        }
      }}
    >
      <Button aria-label="뒤로" disabled={disabled || !back} onClick={back}>
        ←
      </Button>
      <Button aria-label="앞으로" disabled={disabled || !forward} onClick={forward}>
        →
      </Button>
      <Button disabled={disabled || !up} onClick={up}>
        상위 폴더
      </Button>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          onGo();
        }}
      >
        <input
          ref={input}
          aria-label={label}
          value={address}
          onChange={(event) => onAddress(event.target.value)}
          disabled={disabled}
        />
        <Button type="submit" disabled={disabled}>
          이동
        </Button>
      </form>
      <Button disabled={disabled} onClick={refresh}>
        {refreshLabel}
      </Button>
    </div>
  );
}
export function BrowserTools({
  search,
  onSearch,
  sort,
  onSort,
  sortOptions,
  descending,
  onDirection,
  view,
  onView,
  searchLabel = '파일명 검색',
  sortLabel = '정렬',
  disabled = false,
  extra,
}: {
  search: string;
  onSearch: (value: string) => void;
  sort: string;
  onSort: (value: string) => void;
  sortOptions: readonly { value: string; label: string }[];
  descending?: boolean;
  onDirection?: () => void;
  view?: 'grid' | 'list';
  onView?: (value: 'grid' | 'list') => void;
  searchLabel?: string;
  sortLabel?: string;
  disabled?: boolean;
  extra?: ReactNode;
}): ReactNode {
  return (
    <div className="file-browser-tools" data-browser-tools>
      <label className="file-browser-search">
        <span className="sr-only">{searchLabel}</span>
        <input
          type="search"
          aria-label={searchLabel}
          placeholder="파일 또는 폴더 이름 검색"
          value={search}
          disabled={disabled}
          onChange={(event) => onSearch(event.target.value)}
        />
      </label>
      {extra}
      <label>
        <span className="sr-only">{sortLabel}</span>
        <select
          aria-label={sortLabel}
          value={sort}
          disabled={disabled}
          onChange={(event) => onSort(event.target.value)}
        >
          {sortOptions.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
      {onDirection && (
        <Button aria-label="정렬 방향" disabled={disabled} onClick={onDirection}>
          {descending ? '내림차순' : '오름차순'}
        </Button>
      )}
      {onView && (
        <span role="group" aria-label="표시 방식">
          <Button
            aria-label="썸네일 보기"
            title="썸네일 보기"
            aria-pressed={view === 'grid'}
            variant={view === 'grid' ? 'secondary' : 'ghost'}
            onClick={() => onView('grid')}
          >
            <Icon name="library" size={16} />
          </Button>
          <Button
            aria-label="목록 보기"
            title="목록 보기"
            aria-pressed={view === 'list'}
            variant={view === 'list' ? 'secondary' : 'ghost'}
            onClick={() => onView('list')}
          >
            <Icon name="jobs" size={16} />
          </Button>
        </span>
      )}
    </div>
  );
}
