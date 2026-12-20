/**
 * 작은 우클릭 메뉴. 바깥을 누르거나 Esc 를 누르면 닫힌다. 항목을 고르면 먼저 닫고 동작을 실행한다.
 */
import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';

export type MenuEntry =
  | { sep: true }
  | { label: string; hint?: string; disabled?: boolean; danger?: boolean; onSelect: () => void };

const menuIcons: Record<string, string> = {
  복제: 'M8 8h11v12H8z M5 16H3V3h11v2 M11 14h5 M13.5 11.5v5',
  복사: 'M8 8h12v12H8z M5 16H3V3h13v2',
  붙여넣기: 'M8 5H5v16h14V5h-3 M8 3h8v4H8z',
  삭제: 'M4 6h16 M9 3h6 M6 6l1 15h10l1-15 M10 10v7 M14 10v7',
  분할: 'M8 8l12 12 M8 16L20 4 M7 5a3 3 0 1 0 0 .1 M7 16a3 3 0 1 0 0 .1',
  '프레임 고정': 'M3 4h18v16H3z M3 15l6-6 6 7 3-3 3 3 M7 4v4 M17 4v4',
  '기간 편집': 'M12 3a9 9 0 1 0 .1 0 M12 7v6h5',
  '이름 바꾸기': 'M4 8V4h16v4 M12 4v16 M8 20h8',
  '기타 옵션': 'M5 11v2 M12 11v2 M19 11v2',
};

export function ContextMenu({
  x,
  y,
  entries,
  onClose,
}: {
  x: number;
  y: number;
  entries: MenuEntry[];
  onClose: () => void;
}): ReactNode {
  const menu = useRef<HTMLDivElement>(null);
  const restoreFocus = useRef(true);
  useLayoutEffect(() => {
    const element = menu.current;
    if (!element) return;
    const trigger = document.activeElement;
    restoreFocus.current = true;
    const rect = element.getBoundingClientRect();
    element.style.left = `${Math.max(8, Math.min(x, window.innerWidth - rect.width - 8))}px`;
    element.style.top = `${Math.max(8, Math.min(y, window.innerHeight - rect.height - 8))}px`;
    element.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
    return () => {
      if (restoreFocus.current && trigger instanceof HTMLElement && trigger.isConnected)
        trigger.focus({ preventScroll: true });
    };
  }, [x, y]);
  useEffect(() => {
    const close = (): void => {
      restoreFocus.current = false;
      onClose();
    };
    const esc = (e: KeyboardEvent): void => {
      const buttons = [
        ...(menu.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? []),
      ];
      if (e.key === 'Escape' || e.key === 'Tab') {
        e.stopPropagation();
        if (e.key === 'Escape') e.preventDefault();
        onClose();
        return;
      }
      if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
        e.preventDefault();
        e.stopPropagation();
        const index = buttons.findIndex((button) => button === document.activeElement);
        const next =
          e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? buttons.length - 1
              : (index + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
        buttons[next]?.focus();
      } else e.stopPropagation();
    };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', esc, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', esc, true);
      window.removeEventListener('resize', close);
    };
  }, [onClose]);
  return (
    <div
      role="menu"
      ref={menu}
      aria-label="클립 메뉴"
      className="editor-context-menu fixed z-50 min-w-52 rounded border border-[var(--c-border)] bg-[var(--c-surface)] py-1 text-xs shadow-lg"
      style={{ left: x, top: y, maxHeight: 'calc(100vh - 16px)', overflowY: 'auto' }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {entries.map((en, i) =>
        'sep' in en ? (
          <div
            role="separator"
            key={`sep-${String(i)}`}
            className="my-1 border-t border-[var(--c-border)]"
          />
        ) : (
          <button
            key={en.label}
            type="button"
            role="menuitem"
            disabled={en.disabled}
            className={`flex w-full items-center justify-between gap-6 px-3 py-1 text-left hover:bg-[var(--c-surface-2)] disabled:opacity-40 ${en.danger ? 'text-[var(--c-danger)]' : ''}`}
            onClick={() => {
              onClose();
              en.onSelect();
            }}
          >
            {menuIcons[en.label] && (
              <svg
                aria-hidden="true"
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d={menuIcons[en.label]} />
              </svg>
            )}
            <span className="flex-1">{en.label}</span>
            {en.hint && <kbd className="text-[var(--c-muted)]">{en.hint}</kbd>}
          </button>
        ),
      )}
    </div>
  );
}
