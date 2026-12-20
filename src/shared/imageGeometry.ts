import type { ImageEditOps } from './types/domain';
export type Matrix = [number, number, number, number, number, number];
export function imageGeometry(
  width: number,
  height: number,
  ops: ImageEditOps,
): { matrix: Matrix; width: number; height: number } {
  let m: Matrix = [1, 0, 0, 1, 0, 0],
    w = width,
    h = height;
  const apply = (n: Matrix) => {
    const [a, b, c, d, e, f] = m,
      [A, B, C, D, E, F] = n;
    m = [
      A * a + C * b,
      B * a + D * b,
      A * c + C * d,
      B * c + D * d,
      A * e + C * f + E,
      B * e + D * f + F,
    ];
  };
  if (ops.crop) {
    const x = Math.min(w - 1, Math.max(0, Math.round(ops.crop.x))),
      y = Math.min(h - 1, Math.max(0, Math.round(ops.crop.y)));
    apply([1, 0, 0, 1, -x, -y]);
    w = Math.max(1, Math.min(Math.round(ops.crop.width), w - x));
    h = Math.max(1, Math.min(Math.round(ops.crop.height), h - y));
  }
  if (ops.rotate === 90) {
    apply([0, 1, -1, 0, h, 0]);
    [w, h] = [h, w];
  }
  if (ops.rotate === 180) apply([-1, 0, 0, -1, w, h]);
  if (ops.rotate === 270) {
    apply([0, -1, 1, 0, 0, w]);
    [w, h] = [h, w];
  }
  if (ops.flipH) apply([-1, 0, 0, 1, w, 0]);
  if (ops.flipV) apply([1, 0, 0, -1, 0, h]);
  if (ops.angle) {
    const a = (ops.angle * Math.PI) / 180,
      c = Math.cos(a),
      s = Math.sin(a),
      nw = Math.round(Math.abs(w * c) + Math.abs(h * s)),
      nh = Math.round(Math.abs(w * s) + Math.abs(h * c));
    apply([c, s, -s, c, nw / 2 - (c * w) / 2 + (s * h) / 2, nh / 2 - (s * w) / 2 - (c * h) / 2]);
    w = nw;
    h = nh;
  }
  if (ops.resize) {
    apply([ops.resize.width / w, 0, 0, ops.resize.height / h, 0, 0]);
    w = ops.resize.width;
    h = ops.resize.height;
  }
  return { matrix: m, width: w, height: h };
}
export function transformPoint(m: Matrix, x: number, y: number): { x: number; y: number } {
  return { x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] };
}
export function inversePoint(m: Matrix, x: number, y: number): { x: number; y: number } {
  const [a, b, c, d, e, f] = m,
    det = a * d - b * c;
  return { x: (d * (x - e) - c * (y - f)) / det, y: (a * (y - f) - b * (x - e)) / det };
}
