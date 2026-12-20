import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { expect, it } from 'vitest';
import { writeSubtitleSidecar } from '../../src/main/services/subtitles/SubtitleSidecar';

it('does not publish a subtitle after access or source verification changes during staging', async () => {
  const work = await fs.mkdtemp(path.join(os.tmpdir(), 'vslim-sidecar-'));
  try {
    let checks = 0;
    await expect(
      writeSubtitleSidecar(
        path.join(work, 'movie.mkv'),
        'SRT',
        'ko',
        path.join(work, 'cache'),
        async () => {
          if (++checks > 1) throw new Error('locked or changed');
        },
      ),
    ).rejects.toThrow('locked or changed');
    expect(await fs.readdir(work)).toEqual(['cache']);
    expect(await fs.readdir(path.join(work, 'cache'))).toEqual([]);
  } finally {
    await fs.rm(work, { recursive: true, force: true });
  }
});

it('does not use provider filenames or unsafe language text as an output path', async () => {
  const work = await fs.mkdtemp(path.join(os.tmpdir(), 'vslim-sidecar-'));
  try {
    const saved = await writeSubtitleSidecar(
      path.join(work, '내 영상.mkv'),
      'SRT',
      '../../escape',
      path.join(work, 'cache'),
      async () => {},
    );
    expect(saved.fileName).toBe('내 영상.und.srt');
    expect(await fs.readFile(path.join(work, saved.fileName), 'utf8')).toBe('SRT');
  } finally {
    await fs.rm(work, { recursive: true, force: true });
  }
});
