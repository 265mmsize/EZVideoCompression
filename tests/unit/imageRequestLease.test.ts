import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import {
  DEFAULT_OPS,
  ImageEditService,
  type ImageEditDeps,
} from '../../src/main/services/image/ImageEditService';
import type { ImageInfo } from '../../src/shared/types/domain';

it.each(['preview', 'export'] as const)(
  'rejects a %s request revoked while source inspection is pending',
  async (mode) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'image-lease-')),
      input = path.join(root, 'source.png');
    fs.writeFileSync(input, 'fixture');
    let epoch = 1;
    const run = vi.fn(async () => ({ exitCode: 1, stderrTail: [] }));
    const service = new ImageEditService({
      previewDir: path.join(root, 'previews'),
      canAccess: () => true,
      accessVersion: () => epoch,
      proc: { run },
      tools: () => ({ ffmpeg: 'not-executed' }),
    } as unknown as ImageEditDeps);
    let release: (info: ImageInfo) => void = () => {
      throw Error('not ready');
    };
    vi.spyOn(service, 'open').mockImplementation(
      () =>
        new Promise<ImageInfo>((resolve) => {
          release = resolve;
        }),
    );
    try {
      const request =
        mode === 'preview'
          ? service.preview(input, DEFAULT_OPS, 100)
          : service.exportImage({
              path: input,
              ops: DEFAULT_OPS,
              format: 'png',
              quality: 90,
              target: { kind: 'suffix', suffix: '-edit' },
            });
      const finished = request.catch((error: unknown) => error);
      epoch++;
      service.cancel();
      const stat = fs.statSync(input);
      release({
        path: input,
        fileName: 'source.png',
        width: 20,
        height: 20,
        sizeBytes: stat.size,
        mtimeMs: stat.mtimeMs,
        codec: 'png',
        pixFmt: 'rgb24',
        hasAlpha: false,
        url: 'unused',
        converted: false,
      });
      expect(await finished).toMatchObject({ code: 'CANCELLED' });
      expect(run).not.toHaveBeenCalled();
      expect(fs.existsSync(path.join(root, 'source-edit.png'))).toBe(false);
    } finally {
      service.cancel();
      fs.rmSync(root, { recursive: true, force: true });
    }
  },
);
