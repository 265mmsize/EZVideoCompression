import { useRef, type ReactNode, type PointerEvent } from 'react';
import { setDualSubtitleLayout } from './dualSubtitleLayout';
import './dualSubtitles.css';
export function DualSubtitleLayer({
  text,
  x,
  y,
  fontSize,
  adjust,
  kind,
}: {
  text: string;
  x: number;
  y: number;
  fontSize: number;
  adjust: boolean;
  kind: 'primary' | 'secondary';
}): ReactNode {
  const drag = useRef<{
    id: number;
    left: number;
    top: number;
    x: number;
    y: number;
    travelX: number;
    travelY: number;
  } | null>(null);
  const end = (event: PointerEvent<HTMLDivElement>): void => {
    if (drag.current?.id !== event.pointerId) return;
    drag.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
    setDualSubtitleLayout({});
  };
  if (!text) return null;
  return (
    <div
      className={`dual-subtitle-layer ${adjust ? 'is-adjustable' : ''}`}
      data-testid={kind === 'primary' ? 'subtitle-text' : 'translated-subtitle-text'}
      style={{ left: `${x}%`, top: `${y}%`, transform: `translate(-${x}%,-${y}%)`, fontSize }}
      onPointerDown={(event) => {
        if (!adjust) return;
        event.preventDefault();
        event.stopPropagation();
        const parent = event.currentTarget.parentElement;
        if (!parent) return;
        const viewport = parent.getBoundingClientRect(),
          box = event.currentTarget.getBoundingClientRect();
        drag.current = {
          id: event.pointerId,
          left: event.clientX,
          top: event.clientY,
          x,
          y,
          travelX: Math.max(1, viewport.width - box.width),
          travelY: Math.max(1, viewport.height - box.height),
        };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        const state = drag.current;
        if (!adjust || !state || state.id !== event.pointerId) return;
        event.preventDefault();
        event.stopPropagation();
        const values = {
          [kind === 'primary' ? 'primaryX' : 'secondaryX']:
            state.x + ((event.clientX - state.left) / state.travelX) * 100,
          [kind === 'primary' ? 'primaryY' : 'secondaryY']:
            state.y + ((event.clientY - state.top) / state.travelY) * 100,
        };
        setDualSubtitleLayout(values, false);
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onClick={(event) => {
        if (adjust) event.stopPropagation();
      }}
    >
      {text}
    </div>
  );
}
