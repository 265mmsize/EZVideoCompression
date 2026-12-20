export function gridWindow(count: number, width: number, top: number, viewport: number) {
  const columns = Math.max(1, Math.floor((width + 20) / 175));
  const cardWidth = Math.max(0, (width - (columns - 1) * 20) / columns);
  const stride = cardWidth * 1.5 + 80;
  const rows = Math.ceil(count / columns);
  const first = Math.min(Math.max(0, rows - 1), Math.max(0, Math.floor(top / stride) - 2));
  const last = Math.min(rows, Math.max(first + 1, Math.ceil((top + viewport) / stride) + 3));
  return {
    columns,
    stride,
    first,
    last,
    start: first * columns,
    end: Math.min(count, last * columns),
    height: Math.max(0, rows * stride - 28),
  };
}
