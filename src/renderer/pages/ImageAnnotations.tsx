import { useEffect, useRef, useState } from 'react';
import {
  ANNOTATION_KINDS,
  paintAnnotations,
  type ImageAnnotation,
} from '../../shared/imageAnnotations';
import { imageGeometry, inversePoint } from '../../shared/imageGeometry';
import type { ImageEditOps, ImageInfo, ImagePreview } from '../../shared/types/domain';
import './ImageAnnotations.css';

const labels = {
  rectangle: '사각형',
  ellipse: '원',
  line: '선',
  arrow: '화살표',
  speech: '말풍선',
  pen: '펜',
  highlighter: '형광펜',
  text: '텍스트',
  mosaic: '모자이크',
  number: '번호',
};
export function ImageAnnotations({
  info,
  preview,
  ops,
  onChange,
}: {
  info: ImageInfo;
  preview: ImagePreview | null;
  ops: ImageEditOps;
  onChange: (value: ImageAnnotation[]) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null),
    view = useRef<HTMLDivElement>(null);
  const [tool, setTool] = useState<
    (typeof ANNOTATION_KINDS)[number] | 'select' | 'eraser' | 'picker'
  >('select');
  const [stroke, setStroke] = useState('#ff3434'),
    [fill, setFill] = useState('#ffffff'),
    [filled, setFilled] = useState(false),
    [size, setSize] = useState(3),
    [text, setText] = useState('텍스트'),
    [fontSize, setFontSize] = useState(28);
  const [bold, setBold] = useState(false),
    [italic, setItalic] = useState(false),
    [underline, setUnderline] = useState(false),
    [mosaicSize, setMosaicSize] = useState(16);
  const [image, setImage] = useState<HTMLImageElement>(),
    [draft, setDraft] = useState<ImageAnnotation>(),
    [pending, setPending] = useState<ImageAnnotation[]>([]),
    [selected, setSelected] = useState<string | null>(null);
  const [zoom, setZoom] = useState(0),
    [space, setSpace] = useState({ w: 800, h: 600 }),
    [color, setColor] = useState('');
  const gesture = useRef<
    | {
        start: { x: number; y: number };
        base?: ImageAnnotation;
        points: Array<{ x: number; y: number }>;
      }
    | undefined
  >(undefined);
  const annotations = ops.annotations ?? [],
    geometry = imageGeometry(info.width, info.height, ops),
    url = preview?.url ?? info.url;
  const active = annotations.find((a) => a.id === selected);

  useEffect(() => {
    const el = view.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setSpace({ w: el.clientWidth, h: el.clientHeight }));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const ctx = canvas.current?.getContext('2d', { willReadFrequently: true });
    if (!ctx || !image) return;
    const w = image.naturalWidth,
      h = image.naturalHeight;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(image, 0, 0, w, h);
    const [a, b, c, d, e, f] = geometry.matrix,
      sx = w / geometry.width,
      sy = h / geometry.height;
    ctx.setTransform(a * sx, b * sy, c * sx, d * sy, e * sx, f * sy);
    paintAnnotations(
      ctx,
      [...pending, ...(draft && draft.kind !== 'mosaic' ? [draft] : [])],
      info.width,
      info.height,
      info.width,
    );
    const focus = draft ?? active;
    if (focus) {
      ctx.strokeStyle = '#54a7ff';
      ctx.lineWidth = 1 / Math.max(0.01, sx);
      ctx.setLineDash([5 / Math.max(0.01, sx), 3 / Math.max(0.01, sx)]);
      ctx.strokeRect(
        focus.x * info.width,
        focus.y * info.height,
        Math.max(1, focus.width * info.width),
        Math.max(1, focus.height * info.height),
      );
      ctx.setLineDash([]);
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }, [image, draft, pending, active, geometry, info.width, info.height]);
  const point = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const box = event.currentTarget.getBoundingClientRect(),
      p = inversePoint(
        geometry.matrix,
        ((event.clientX - box.left) / box.width) * geometry.width,
        ((event.clientY - box.top) / box.height) * geometry.height,
      );
    return {
      x: Math.max(0, Math.min(1, p.x / info.width)),
      y: Math.max(0, Math.min(1, p.y / info.height)),
    };
  };
  const hit = (p: { x: number; y: number }) =>
    [...annotations]
      .reverse()
      .find(
        (a) =>
          p.x >= a.x - 0.01 &&
          p.x <= a.x + a.width + 0.01 &&
          p.y >= a.y - 0.01 &&
          p.y <= a.y + a.height + 0.01,
      );
  const changeStyle = (patch: Partial<ImageAnnotation>) => {
    if (active) onChange(annotations.map((a) => (a.id === active.id ? { ...a, ...patch } : a)));
  };
  const finish = () => {
    if (draft) {
      const value = draft;
      if (gesture.current?.base) onChange(annotations.map((a) => (a.id === value.id ? value : a)));
      else if (
        value.width > 0.001 ||
        value.height > 0.001 ||
        value.kind === 'text' ||
        value.kind === 'number'
      )
        onChange([...annotations, value]);
      setPending((old) => [...old, value]);
      setSelected(value.id);
    }
    gesture.current = undefined;
    setDraft(undefined);
  };
  const factor =
    zoom || Math.min((space.w - 24) / geometry.width, (space.h - 24) / geometry.height, 1);
  return (
    <div className="image-annotations">
      <div className="image-draw-tools" role="toolbar" aria-label="그리기 및 편집 도구">
        <select
          aria-label="그리기 도구"
          value={tool}
          onChange={(e) => setTool(e.target.value as typeof tool)}
        >
          <option value="select">선택·이동</option>
          {ANNOTATION_KINDS.map((k) => (
            <option key={k} value={k}>
              {labels[k]}
            </option>
          ))}
          <option value="eraser">지우개 · 주석 제거</option>
          <option value="picker">색상 추출</option>
        </select>
        <label>
          선 색
          <input
            aria-label="주석 선 색"
            type="color"
            value={stroke}
            onChange={(e) => {
              setStroke(e.target.value);
              changeStyle({ stroke: e.target.value });
            }}
          />
        </label>
        <label>
          <input
            type="checkbox"
            checked={filled}
            onChange={(e) => {
              setFilled(e.target.checked);
              changeStyle({ fill: e.target.checked ? fill : 'none' });
            }}
          />
          채우기
        </label>
        <input
          aria-label="주석 채우기 색"
          type="color"
          value={fill}
          onChange={(e) => {
            setFill(e.target.value);
            if (filled) changeStyle({ fill: e.target.value });
          }}
        />
        <select
          aria-label="선 굵기"
          value={size}
          onChange={(e) => {
            setSize(Number(e.target.value));
            changeStyle({ strokeWidth: Number(e.target.value) });
          }}
        >
          {[1, 3, 5, 8, 12].map((n) => (
            <option key={n} value={n}>
              {n}px
            </option>
          ))}
        </select>
        <select
          aria-label="이미지 확대"
          value={zoom}
          onChange={(e) => setZoom(Number(e.target.value))}
        >
          {[
            [0, '화면 맞춤'],
            [0.25, '25%'],
            [0.5, '50%'],
            [1, '100%'],
            [2, '200%'],
            [4, '400%'],
          ].map(([n, label]) => (
            <option key={n} value={n}>
              {label}
            </option>
          ))}
        </select>
        <button
          disabled={!selected}
          onClick={() => {
            onChange(annotations.filter((a) => a.id !== selected));
            setSelected(null);
          }}
        >
          선택 주석 삭제
        </button>
        <button
          disabled={!annotations.length}
          onClick={() => {
            onChange([]);
            setSelected(null);
          }}
        >
          주석 초기화
        </button>
      </div>
      {(tool === 'text' || active?.kind === 'text') && (
        <div className="image-draw-tools">
          <label>
            내용
            <textarea
              aria-label="주석 텍스트"
              maxLength={2000}
              value={active?.kind === 'text' ? (active.text ?? '') : text}
              onChange={(e) => {
                setText(e.target.value);
                if (active?.kind === 'text') changeStyle({ text: e.target.value });
              }}
            />
          </label>
          <label>
            크기
            <input
              aria-label="주석 글자 크기"
              type="number"
              min={8}
              max={256}
              value={fontSize}
              onChange={(e) => {
                const n = Math.max(8, Math.min(256, Number(e.target.value)));
                setFontSize(n);
                changeStyle({ fontSize: n });
              }}
            />
          </label>
          {(
            [
              ['굵게', bold, setBold, 'bold'],
              ['기울임', italic, setItalic, 'italic'],
              ['밑줄', underline, setUnderline, 'underline'],
            ] as const
          ).map(([label, value, setter, key]) => (
            <label key={key}>
              <input
                type="checkbox"
                checked={value}
                onChange={(e) => {
                  setter(e.target.checked);
                  changeStyle({ [key]: e.target.checked });
                }}
              />
              {label}
            </label>
          ))}
        </div>
      )}
      {tool === 'mosaic' && (
        <label className="image-mosaic-options">
          모자이크 강도
          <select
            aria-label="모자이크 강도"
            value={mosaicSize}
            onChange={(e) => {
              setMosaicSize(Number(e.target.value));
              changeStyle({ mosaicSize: Number(e.target.value) });
            }}
          >
            {[8, 16, 32, 64].map((n) => (
              <option key={n} value={n}>
                {n}px
              </option>
            ))}
          </select>
        </label>
      )}
      <div
        ref={view}
        className="image-annotation-view"
        onWheel={(e) => {
          if (e.ctrlKey) {
            e.preventDefault();
            setZoom((old) =>
              Math.max(0.1, Math.min(4, (old || factor) * (e.deltaY < 0 ? 1.1 : 0.9))),
            );
          }
        }}
      >
        <div
          className="image-canvas-stack"
          style={{
            width: Math.max(1, geometry.width * factor),
            height: Math.max(1, geometry.height * factor),
          }}
        >
          <img
            src={url}
            crossOrigin="anonymous"
            alt="편집 미리보기"
            data-testid="editor-preview"
            onLoad={(event) => {
              setImage(event.currentTarget);
              setPending([]);
            }}
          />
          <canvas
            ref={canvas}
            tabIndex={0}
            role="img"
            aria-label="이미지 주석 편집 캔버스"
            width={image?.naturalWidth ?? 1}
            height={image?.naturalHeight ?? 1}
            style={{
              width: Math.max(1, geometry.width * factor),
              height: Math.max(1, geometry.height * factor),
              cursor: tool === 'select' ? 'move' : 'crosshair',
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                setSelected(null);
                setDraft(undefined);
                gesture.current = undefined;
                return;
              }
              if (!active) return;
              if (event.key === 'Delete' || event.key === 'Backspace') {
                event.preventDefault();
                onChange(annotations.filter((a) => a.id !== active.id));
                setSelected(null);
                return;
              }
              if (!event.key.startsWith('Arrow')) return;
              event.preventDefault();
              const n = event.shiftKey ? 10 : 1;
              const dx = Math.max(
                -active.x,
                Math.min(
                  1 - active.x - active.width,
                  (event.key === 'ArrowLeft' ? -n : event.key === 'ArrowRight' ? n : 0) /
                    info.width,
                ),
              );
              const dy = Math.max(
                -active.y,
                Math.min(
                  1 - active.y - active.height,
                  (event.key === 'ArrowUp' ? -n : event.key === 'ArrowDown' ? n : 0) / info.height,
                ),
              );
              onChange(
                annotations.map((a) =>
                  a.id === active.id
                    ? {
                        ...a,
                        x: a.x + dx,
                        y: a.y + dy,
                        points: a.points?.map((p) => ({ x: p.x + dx, y: p.y + dy })),
                      }
                    : a,
                ),
              );
            }}
            onPointerDown={(event) => {
              event.currentTarget.focus();
              if (event.button !== 0) return;
              const p = point(event);
              event.currentTarget.setPointerCapture(event.pointerId);
              const a = hit(p);
              if (tool === 'picker') {
                const box = event.currentTarget.getBoundingClientRect(),
                  ctx = event.currentTarget.getContext('2d');
                const pixel = ctx?.getImageData(
                  Math.min(
                    event.currentTarget.width - 1,
                    Math.max(
                      0,
                      Math.floor(
                        ((event.clientX - box.left) / box.width) * event.currentTarget.width,
                      ),
                    ),
                  ),
                  Math.min(
                    event.currentTarget.height - 1,
                    Math.max(
                      0,
                      Math.floor(
                        ((event.clientY - box.top) / box.height) * event.currentTarget.height,
                      ),
                    ),
                  ),
                  1,
                  1,
                ).data;
                if (pixel) {
                  const hex =
                    '#' +
                    [pixel[0] ?? 0, pixel[1] ?? 0, pixel[2] ?? 0]
                      .map((n) => n.toString(16).padStart(2, '0'))
                      .join('');
                  setColor(hex);
                  setStroke(hex);
                }
                return;
              }
              if (tool === 'eraser') {
                if (a) onChange(annotations.filter((v) => v.id !== a.id));
                return;
              }
              if (tool === 'select') {
                setSelected(a?.id ?? null);
                if (a) gesture.current = { start: p, base: a, points: [] };
                return;
              }
              if (annotations.length >= 200) return;
              const aNew: ImageAnnotation = {
                id: crypto.randomUUID(),
                kind: tool,
                x: p.x,
                y: p.y,
                width:
                  tool === 'text' ? 0.35 : tool === 'number' ? Math.min(1, 40 / info.width) : 0,
                height:
                  tool === 'text'
                    ? Math.min(1, (fontSize * 2) / info.height)
                    : tool === 'number'
                      ? Math.min(1, 40 / info.height)
                      : 0,
                stroke,
                fill: tool === 'number' ? '#ffffff' : filled ? fill : 'none',
                strokeWidth: size,
                opacity: tool === 'highlighter' ? 0.3 : 1,
                points: [p],
                text:
                  tool === 'number'
                    ? String(annotations.filter((a) => a.kind === 'number').length + 1)
                    : text,
                fontSize,
                bold,
                italic,
                underline,
                mosaicSize,
              };
              if (tool === 'text' || tool === 'number') {
                onChange([...annotations, aNew]);
                setPending((old) => [...old, aNew]);
                setSelected(aNew.id);
                return;
              }
              gesture.current = { start: p, points: [p] };
              setDraft(aNew);
            }}
            onPointerMove={(event) => {
              const g = gesture.current;
              if (!g) return;
              const p = point(event);
              if (g.base) {
                const a = g.base,
                  dx = Math.max(-a.x, Math.min(1 - a.x - a.width, p.x - g.start.x)),
                  dy = Math.max(-a.y, Math.min(1 - a.y - a.height, p.y - g.start.y));
                setDraft({
                  ...a,
                  x: a.x + dx,
                  y: a.y + dy,
                  points: a.points?.map((q) => ({ x: q.x + dx, y: q.y + dy })),
                });
                return;
              }
              if (!draft) return;
              const points =
                tool === 'pen' || tool === 'highlighter'
                  ? [...g.points.slice(0, 4095), p]
                  : [g.start, p];
              g.points = points;
              const xs = points.map((p) => p.x),
                ys = points.map((p) => p.y);
              setDraft({
                ...draft,
                x: Math.min(...xs),
                y: Math.min(...ys),
                width: Math.max(...xs) - Math.min(...xs),
                height: Math.max(...ys) - Math.min(...ys),
                points,
              });
            }}
            onPointerUp={finish}
            onPointerCancel={() => {
              gesture.current = undefined;
              setDraft(undefined);
            }}
          />
        </div>
      </div>
      <footer>
        {annotations.length}/200개 주석 · 드래그로 그리기 · 선택 도구로 이동 · Ctrl+휠 확대{' '}
        {color && <span>추출 색상: {color}</span>}
      </footer>
    </div>
  );
}
