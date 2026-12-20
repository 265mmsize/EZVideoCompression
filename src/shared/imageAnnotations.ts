import { z } from 'zod';

export const ANNOTATION_KINDS = [
  'rectangle',
  'ellipse',
  'line',
  'arrow',
  'speech',
  'pen',
  'highlighter',
  'text',
  'mosaic',
  'number',
] as const;
const point = z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) }).strict();
export const annotationSchema = z
  .object({
    id: z.uuid(),
    kind: z.enum(ANNOTATION_KINDS),
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    width: z.number().min(0).max(1),
    height: z.number().min(0).max(1),
    stroke: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    fill: z.union([z.literal('none'), z.string().regex(/^#[0-9a-fA-F]{6}$/)]),
    strokeWidth: z.number().min(0.5).max(64),
    opacity: z.number().min(0.05).max(1),
    points: z.array(point).max(4096).optional(),
    text: z.string().max(2000).optional(),
    fontSize: z.number().min(8).max(256).optional(),
    bold: z.boolean().optional(),
    italic: z.boolean().optional(),
    underline: z.boolean().optional(),
    mosaicSize: z.number().int().min(4).max(128).optional(),
  })
  .strict();
export const annotationsSchema = z
  .array(annotationSchema)
  .max(200)
  .refine(
    (list) => list.reduce((n, a) => n + (a.points?.length ?? 0), 0) <= 50000,
    '그리기 점의 총 개수를 초과했습니다.',
  );
export type ImageAnnotation = z.infer<typeof annotationSchema>;

/** Deliberately structural: usable by browser Canvas2D and isolated Main-owned rendering. */
export interface AnnotationContext {
  save(): void;
  restore(): void;
  beginPath(): void;
  closePath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  rect(x: number, y: number, w: number, h: number): void;
  ellipse(
    x: number,
    y: number,
    rx: number,
    ry: number,
    rotation: number,
    start: number,
    end: number,
  ): void;
  fill(): void;
  stroke(): void;
  fillRect(x: number, y: number, w: number, h: number): void;
  fillText(text: string, x: number, y: number): void;
  measureText(text: string): { width: number };
  getImageData(x: number, y: number, w: number, h: number): { data: Uint8ClampedArray };
  strokeStyle: unknown;
  fillStyle: unknown;
  lineWidth: number;
  globalAlpha: number;
  lineCap: string;
  lineJoin: string;
  font: string;
  textBaseline: string;
}
/** Self contained so Main can execute this exact painter in its sandboxed, network-free renderer. */
export function paintAnnotations(
  ctx: AnnotationContext,
  annotations: ImageAnnotation[],
  width: number,
  height: number,
  referenceWidth = width,
): void {
  const scale = width / referenceWidth;
  for (const a of annotations) {
    ctx.save();
    ctx.globalAlpha = a.opacity;
    ctx.strokeStyle = a.stroke;
    ctx.fillStyle = a.fill === 'none' ? a.stroke : a.fill;
    ctx.lineWidth = a.strokeWidth * scale;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const x = a.x * width,
      y = a.y * height,
      w = a.width * width,
      h = a.height * height;
    if (a.kind === 'mosaic') {
      const left = Math.min(width - 1, Math.floor(x)),
        top = Math.min(height - 1, Math.floor(y));
      const rw = Math.min(width - left, Math.max(1, Math.ceil(w))),
        rh = Math.min(height - top, Math.max(1, Math.ceil(h)));
      const pixels = ctx.getImageData(left, top, rw, rh).data,
        block = Math.max(2, Math.round((a.mosaicSize ?? 16) * scale));
      for (let by = 0; by < rh; by += block)
        for (let bx = 0; bx < rw; bx += block) {
          let r = 0,
            g = 0,
            b = 0,
            alpha = 0,
            n = 0;
          for (let yy = by; yy < Math.min(rh, by + block); yy++)
            for (let xx = bx; xx < Math.min(rw, bx + block); xx++) {
              const i = (yy * rw + xx) * 4;
              r += pixels[i] ?? 0;
              g += pixels[i + 1] ?? 0;
              b += pixels[i + 2] ?? 0;
              alpha += pixels[i + 3] ?? 0;
              n++;
            }
          ctx.fillStyle = `rgba(${Math.round(r / n)},${Math.round(g / n)},${Math.round(b / n)},${alpha / n / 255})`;
          ctx.fillRect(left + bx, top + by, Math.min(block, rw - bx), Math.min(block, rh - by));
        }
    } else if (a.kind === 'text') {
      const size = (a.fontSize ?? 28) * scale;
      ctx.font = `${a.italic ? 'italic ' : ''}${a.bold ? '700' : '400'} ${size}px "Malgun Gothic", Arial, sans-serif`;
      ctx.textBaseline = 'top';
      ctx.fillStyle = a.stroke;
      let row = 0;
      for (const paragraph of (a.text ?? '').split('\n')) {
        let line = '';
        const lines: string[] = [];
        for (const char of paragraph) {
          if (line && ctx.measureText(line + char).width > Math.max(size, w)) {
            lines.push(line);
            line = char;
          } else line += char;
        }
        lines.push(line);
        for (const text of lines) {
          ctx.fillText(text, x, y + row * size * 1.3);
          if (a.underline)
            ctx.fillRect(
              x,
              y + row * size * 1.3 + size,
              ctx.measureText(text).width,
              Math.max(1, size / 18),
            );
          row++;
        }
      }
    } else {
      ctx.beginPath();
      if (a.kind === 'rectangle') ctx.rect(x, y, w, h);
      else if (a.kind === 'ellipse' || a.kind === 'number')
        ctx.ellipse(
          x + w / 2,
          y + h / 2,
          Math.max(0.1, w / 2),
          Math.max(0.1, h / 2),
          0,
          0,
          Math.PI * 2,
        );
      else if (a.kind === 'speech') {
        ctx.moveTo(x, y);
        ctx.lineTo(x + w, y);
        ctx.lineTo(x + w, y + h * 0.75);
        ctx.lineTo(x + w * 0.45, y + h * 0.75);
        ctx.lineTo(x + w * 0.25, y + h);
        ctx.lineTo(x + w * 0.25, y + h * 0.75);
        ctx.lineTo(x, y + h * 0.75);
        ctx.closePath();
      } else {
        const points = a.points ?? [
          { x: a.x, y: a.y },
          { x: a.x + a.width, y: a.y + a.height },
        ];
        points.forEach((p, i) => {
          if (i === 0) ctx.moveTo(p.x * width, p.y * height);
          else ctx.lineTo(p.x * width, p.y * height);
        });
      }
      if (a.kind === 'highlighter') {
        ctx.globalAlpha = Math.min(0.45, a.opacity);
        ctx.lineCap = 'square';
      }
      if (a.fill !== 'none' && ['rectangle', 'ellipse', 'speech', 'number'].includes(a.kind))
        ctx.fill();
      ctx.stroke();
      if (a.kind === 'arrow') {
        const points = a.points ?? [],
          first = points[0],
          last = points.at(-1);
        if (first && last) {
          const angle = Math.atan2((last.y - first.y) * height, (last.x - first.x) * width),
            size = Math.max(10 * scale, ctx.lineWidth * 4);
          ctx.beginPath();
          ctx.moveTo(
            last.x * width - size * Math.cos(angle - 0.45),
            last.y * height - size * Math.sin(angle - 0.45),
          );
          ctx.lineTo(last.x * width, last.y * height);
          ctx.lineTo(
            last.x * width - size * Math.cos(angle + 0.45),
            last.y * height - size * Math.sin(angle + 0.45),
          );
          ctx.stroke();
        }
      }
      if (a.kind === 'number') {
        const size = Math.max(10, Math.min(w, h) * 0.6);
        ctx.font = `700 ${size}px Arial`;
        ctx.textBaseline = 'middle';
        ctx.fillStyle = a.stroke;
        const text = a.text ?? '1';
        ctx.fillText(text, x + (w - ctx.measureText(text).width) / 2, y + h / 2);
      }
    }
    ctx.restore();
  }
}
