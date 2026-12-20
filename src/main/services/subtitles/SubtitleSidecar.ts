import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { AppError } from '../AppError';
import { finalizeFile, TEMP_MARKER } from '../FileFinalizeService';
import { readBoundedFile } from '../library/movieSidecar';

/** Only receives main-process resolved media and validated SRT; never a renderer destination. */
export async function writeSubtitleSidecar(
  media: string,
  text: string,
  language: string,
  cache: string,
  verifySource: () => Promise<void>,
): Promise<{ fileName: string }> {
  const base =
    path
      .basename(media, path.extname(media))
      .replace(/[<>:"/\\|?*]|\p{Cc}/gu, '_')
      .replace(/[. ]+$/, '') || 'video';
  const lang = /^[a-z]{2,3}(?:-[a-zA-Z]{2,4})?$/.test(language) ? language : 'und';
  const directory = path.dirname(media);
  await fs.mkdir(cache, { recursive: true });
  const temporary = path.join(cache, `${TEMP_MARKER}${randomUUID()}.srt`);
  let created = false;
  try {
    await verifySource();
    const handle = await fs.open(temporary, 'wx', 0o600);
    created = true;
    try {
      await handle.writeFile(text);
    } finally {
      await handle.close();
    }
    for (let index = 1; index <= 100; index++) {
      await verifySource();
      const suffix = `.${lang}${index === 1 ? '' : ` (${index})`}.srt`;
      const stem = Array.from(base);
      while (
        stem.length &&
        (Buffer.byteLength(stem.join('') + suffix) > 255 ||
          stem.join('').length + suffix.length > 255)
      )
        stem.pop();
      const fileName = stem.join('') + suffix;
      const target = path.join(directory, fileName);
      try {
        await finalizeFile(temporary, target);
        return { fileName };
      } catch (error) {
        if (!(error instanceof AppError) || error.code !== 'OUTPUT_PATH_CONFLICT') throw error;
        const existing = await fs.lstat(target).catch(() => null);
        if (existing?.isFile() && !existing.isSymbolicLink() && existing.size <= 2 * 1024 * 1024) {
          const contents = await readBoundedFile(target, 2 * 1024 * 1024).catch(() => null);
          await verifySource();
          if (contents?.equals(Buffer.from(text, 'utf8'))) return { fileName };
        }
      }
    }
    throw new AppError('OUTPUT_PATH_CONFLICT', '사용할 수 있는 자막 파일 이름이 없습니다.');
  } finally {
    if (created) await fs.unlink(temporary).catch(() => {});
  }
}
