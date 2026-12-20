import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';
import { escapeFilterArg } from '../../src/main/services/edit/EditGraphBuilder';
import { findDefaultFont } from '../../src/main/services/edit/VideoEditService';

it('real FFmpeg reads text files with Windows drive, spaces, apostrophe and graph punctuation', () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'filter-escape-'));
  const directory = path.join(work, "한글 it's [x],semicolon;");
  fs.mkdirSync(directory);
  const text = path.join(directory, 'overlay.txt');
  fs.writeFileSync(text, 'VISIBLE TEXT');
  const font = findDefaultFont();
  const run = (filter?: string): string => {
    const result = spawnSync(
      process.env['FFMPEG_PATH'] ?? 'ffmpeg',
      [
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=black:s=320x180:d=0.1',
        ...(filter ? ['-vf', filter] : []),
        '-frames:v',
        '1',
        '-f',
        'md5',
        '-',
      ],
      { encoding: 'utf8' },
    );
    expect(result.status, result.stderr).toBe(0);
    return result.stdout;
  };
  try {
    const filter = `drawtext=textfile=${escapeFilterArg(text)}:${font ? `fontfile=${escapeFilterArg(font)}` : 'font=Sans'}:fontcolor=white:fontsize=24:x=10:y=10`;
    expect(run(filter)).not.toBe(run());
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});
