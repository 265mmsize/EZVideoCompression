import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { expect, it } from 'vitest';
import { NextPlayerService } from '../../src/main/services/NextPlayerService';
import { generateAll } from '../fixtures/generate';
import { sha256 } from './hash';

it.skipIf(process.platform !== 'win32')(
  'MKV H264/AAC and HEVC10/EAC3 with subtitles render through integrated player',
  async () => {
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'videoslim-mkv-'));
    const player = new NextPlayerService({
      directory: path.resolve('out/nextplayer'),
      dataDir: path.join(work, 'data'),
      changed: () => {},
    });
    const wait = async () => {
      const until = Date.now() + 20000;
      while (Date.now() < until) {
        const s = player.status();
        if (s.state === 'Error') throw new Error(s.error ?? JSON.stringify(s));
        if (s.state === 'Playing' && s.displayedPictures > 0 && s.playedAudioBuffers > 0) return;
        await new Promise((r) => setTimeout(r, 100));
      }
      throw new Error(JSON.stringify(player.status()));
    };
    try {
      const mkv = path.join(work, '한글 영상.mkv');
      execFileSync(process.env['FFMPEG_PATH'] ?? 'ffmpeg', [
        '-v',
        'error',
        '-i',
        generateAll()['h264_sdr.mp4'],
        '-c',
        'copy',
        mkv,
      ]);
      const originalMkvHash = sha256(mkv);
      await player.open('mkv', mkv);
      await wait();
      const subtitle = path.join(work, 'embedded.srt');
      fs.writeFileSync(subtitle, '1\n00:00:00,000 --> 00:00:02,000\nSubtitle sample\n');
      const tenBit = path.join(work, 'HEVC10 음성과 자막.mkv');
      execFileSync(process.env['FFMPEG_PATH'] ?? 'ffmpeg', [
        '-v',
        'error',
        '-i',
        generateAll()['hevc_10bit.mkv'],
        '-i',
        subtitle,
        '-map',
        '0:v:0',
        '-map',
        '0:a:0',
        '-map',
        '1:0',
        '-c:v',
        'copy',
        '-c:a',
        'eac3',
        '-c:s',
        'srt',
        tenBit,
      ]);
      const originalTenBitHash = sha256(tenBit);
      await player.open('ten-bit-mkv', tenBit);
      await wait();
      const userFile = process.env['VIDEOSLIM_MKV_REPRO_FILE'];
      if (userFile) {
        const before = fs.statSync(userFile);
        await player.open('user-mkv', userFile);
        await wait();
        const after = fs.statSync(userFile);
        expect(after.size).toBe(before.size);
        expect(after.mtimeMs).toBe(before.mtimeMs);
      }
      expect(player.status().fileName.toLowerCase()).toContain('.mkv');
      expect(sha256(mkv)).toBe(originalMkvHash);
      expect(sha256(tenBit)).toBe(originalTenBitHash);
    } finally {
      await player.shutdown();
      fs.rmSync(work, { recursive: true, force: true });
    }
  },
);
