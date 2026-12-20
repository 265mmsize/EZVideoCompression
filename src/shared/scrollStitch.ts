/** Match translated content, rejecting unrelated or ambiguous frames. BGRA/RGBA both work. */
export function scrollOffset(
  previous: Uint8Array,
  current: Uint8Array,
  width: number,
  height: number,
): number | null {
  if (
    previous.length !== width * height * 4 ||
    current.length !== previous.length ||
    width < 16 ||
    height < 32
  )
    return null;
  const error = (dy: number) => {
    let sum = 0,
      n = 0;
    const overlap = height - dy;
    for (let y = 2; y < overlap - 2; y += Math.max(1, Math.floor(overlap / 48)))
      for (
        let x = Math.floor(width * 0.1);
        x < width * 0.9;
        x += Math.max(1, Math.floor(width / 24))
      ) {
        const a = ((y + dy) * width + x) * 4,
          b = (y * width + x) * 4;
        for (let c = 0; c < 3; c++) {
          sum += Math.abs((previous[a + c] ?? 0) - (current[b + c] ?? 0));
          n++;
        }
      }
    return n ? sum / n : Infinity;
  };
  if (error(0) < 0.6) return 0;
  let best = Infinity,
    offset = 0,
    second = Infinity;
  for (let dy = 1; dy <= Math.floor(height * 0.85); dy++) {
    const e = error(dy);
    if (e < best) {
      if (Math.abs(dy - offset) > 3) second = best;
      best = e;
      offset = dy;
    } else if (Math.abs(dy - offset) > 3) second = Math.min(second, e);
  }
  if (best > 8 || second - best < 0.3) return null;
  return offset;
}
