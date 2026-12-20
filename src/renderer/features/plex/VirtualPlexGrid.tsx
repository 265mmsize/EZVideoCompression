import { useEffect, useRef, useState, type ReactNode } from 'react';
import { gridWindow } from './virtualGrid';

/** Fixed card text lines keep row geometry stable across poster loads and missing metadata. */
export function VirtualPlexGrid<T>({
  items,
  render,
  loading,
}: {
  items: T[];
  render: (item: T, index: number) => ReactNode;
  loading: boolean;
}): ReactNode {
  const host = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ width: 800, top: 0, height: 800 });
  useEffect(() => {
    const element = host.current;
    const scroller = element?.closest<HTMLElement>(
      '.library-workspace-content, .workspace-content',
    );
    if (!element || !scroller) return;
    let frame = 0;
    const measure = (): void => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const box = element.getBoundingClientRect();
        const parent = scroller.getBoundingClientRect();
        const next = {
          width: box.width,
          top: Math.max(0, parent.top - box.top),
          height: scroller.clientHeight,
        };
        setView((old) =>
          old.width === next.width && old.top === next.top && old.height === next.height
            ? old
            : next,
        );
      });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    observer.observe(scroller);
    scroller.addEventListener('scroll', measure, { passive: true });
    measure();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      scroller.removeEventListener('scroll', measure);
    };
  }, []);
  const window = gridWindow(items.length, view.width, view.top, view.height);
  const virtual = items.length > 120;
  return (
    <div
      ref={host}
      className="plex-virtual-grid"
      role="list"
      aria-label="Plex 작품 목록"
      aria-busy={loading}
      style={virtual ? { height: window.height, position: 'relative' } : undefined}
      onKeyDown={(event) => {
        const button = (event.target as HTMLElement).closest<HTMLElement>('[aria-posinset]');
        const current = Number(button?.getAttribute('aria-posinset')) - 1;
        if (!virtual || !Number.isInteger(current) || current < 0) return;
        const delta =
          event.key === 'ArrowRight'
            ? 1
            : event.key === 'ArrowLeft'
              ? -1
              : event.key === 'ArrowDown'
                ? window.columns
                : event.key === 'ArrowUp'
                  ? -window.columns
                  : event.key === 'Tab'
                    ? event.shiftKey
                      ? -1
                      : 1
                    : 0;
        const next = current + delta;
        if (!delta || next < 0 || next >= items.length) return;
        event.preventDefault();
        const row = Math.floor(next / window.columns);
        const scroller = host.current?.closest<HTMLElement>(
          '.library-workspace-content, .workspace-content',
        );
        if (!scroller || !host.current) return;
        const top =
          host.current.getBoundingClientRect().top -
          scroller.getBoundingClientRect().top +
          scroller.scrollTop;
        scroller.scrollTop = top + row * window.stride;
        setView((old) => ({ ...old, top: row * window.stride }));
        requestAnimationFrame(() =>
          host.current
            ?.querySelector<HTMLElement>(`[aria-posinset="${next + 1}"]`)
            ?.focus({ preventScroll: true }),
        );
      }}
    >
      <div
        className="cinema-grid"
        style={
          virtual
            ? {
                position: 'absolute',
                top: window.first * window.stride,
                width: '100%',
                gridTemplateColumns: `repeat(${window.columns},minmax(0,1fr))`,
              }
            : undefined
        }
      >
        {items
          .slice(virtual ? window.start : 0, virtual ? window.end : items.length)
          .map((item, index) => render(item, (virtual ? window.start : 0) + index))}
      </div>
    </div>
  );
}
