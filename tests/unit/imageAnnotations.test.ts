import { it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { annotationSchema, annotationsSchema } from '../../src/shared/imageAnnotations';
import { imageGeometry, inversePoint, transformPoint } from '../../src/shared/imageGeometry';
import { predictOutputSize, DEFAULT_OPS } from '../../src/main/services/image/ImageEditService';
it('validates bounded annotation data and rejects executable/unsupported fields', () => {
  const a = {
    id: randomUUID(),
    kind: 'rectangle',
    x: 0.1,
    y: 0.1,
    width: 0.3,
    height: 0.2,
    stroke: '#ff0000',
    fill: 'none',
    strokeWidth: 3,
    opacity: 1,
  };
  expect(annotationSchema.safeParse(a).success).toBe(true);
  expect(annotationSchema.safeParse({ ...a, script: 'alert(1)' }).success).toBe(false);
  expect(annotationSchema.safeParse({ ...a, x: NaN }).success).toBe(false);
  expect(annotationSchema.safeParse({ ...a, stroke: 'url(http://x)' }).success).toBe(false);
  expect(annotationsSchema.safeParse(Array.from({ length: 201 }, () => a)).success).toBe(false);
});
it('uses the same geometry dimensions as FFmpeg and maps pointer positions back to source', () => {
  for (const rotate of [0, 90, 180, 270] as const)
    for (const angle of [-20, 0, 25])
      for (const flipH of [true, false]) {
        const ops = {
          ...DEFAULT_OPS,
          crop: { x: 20, y: 10, width: 300, height: 200 },
          rotate,
          angle,
          flipH,
          resize: { width: 640, height: 480, filter: 'lanczos' as const },
        };
        const geometry = imageGeometry(400, 300, ops);
        expect({ width: geometry.width, height: geometry.height }).toEqual(
          predictOutputSize({ width: 400, height: 300 }, ops),
        );
        const forward = transformPoint(geometry.matrix, 123, 89),
          back = inversePoint(geometry.matrix, forward.x, forward.y);
        expect(back.x).toBeCloseTo(123, 8);
        expect(back.y).toBeCloseTo(89, 8);
      }
});
