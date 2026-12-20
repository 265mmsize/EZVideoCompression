/** Reuses the supplied band array. No random signal or synthetic beat generation. */
export function readVisualBands(
  frequencies: Uint8Array,
  bands: Float32Array,
  sampleRate: number,
): number {
  let strongest = 0;
  for (let i = 1; i < frequencies.length; i++)
    if ((frequencies[i] ?? 0) > (frequencies[strongest] ?? 0)) strongest = i;
  for (let i = 0; i < bands.length; i++) {
    const low = 40 * Math.pow(Math.min(20000, sampleRate / 2) / 40, i / bands.length);
    const high = 40 * Math.pow(Math.min(20000, sampleRate / 2) / 40, (i + 1) / bands.length);
    const first = Math.max(1, Math.floor((low * frequencies.length * 2) / sampleRate));
    const last = Math.min(
      frequencies.length - 1,
      Math.max(first, Math.ceil((high * frequencies.length * 2) / sampleRate)),
    );
    let peak = 0;
    for (let bin = first; bin <= last; bin++) peak = Math.max(peak, (frequencies[bin] ?? 0) / 255);
    bands[i] = (bands[i] ?? 0) + (peak - (bands[i] ?? 0)) * (peak > (bands[i] ?? 0) ? 0.48 : 0.13);
  }
  return (frequencies[strongest] ?? 0) > 4
    ? (strongest * sampleRate) / (frequencies.length * 2)
    : 0;
}
