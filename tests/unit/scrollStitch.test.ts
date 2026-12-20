import { describe, it, expect } from 'vitest';
import { scrollOffset } from '../../src/shared/scrollStitch';
import { captureOptionsSchema, captureSettingsSchema } from '../../src/shared/capture';
describe('bounded local capture', () => {
  it('matches a known vertical translation and an unchanged end frame', () => {
    const width = 96,
      height = 160,
      offset = 37,
      full = new Uint8Array(width * (height + offset) * 4);
    let state = 23;
    for (let i = 0; i < full.length; i++) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      full[i] = state >>> 24;
    }
    const previous = full.slice(0, width * height * 4),
      current = full.slice(width * offset * 4);
    expect(scrollOffset(previous, current, width, height)).toBe(offset);
    expect(scrollOffset(previous, previous, width, height)).toBe(0);
    expect(scrollOffset(previous, new Uint8Array(previous.length), width, height)).toBeNull();
  });
  it('rejects unbounded options and unsafe filename prefixes', () => {
    expect(captureOptionsSchema.safeParse({ scrollFrames: 500 }).success).toBe(false);
    expect(captureSettingsSchema.safeParse({ namePrefix: '../source' }).success).toBe(false);
    expect(captureSettingsSchema.safeParse({ limit: 50000 }).success).toBe(false);
    expect(captureSettingsSchema.parse({}).shortcut).toBe('off');
    expect(captureSettingsSchema.parse({}).autoSave).toBe(false);
  });
});
