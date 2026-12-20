import fs from 'node:fs/promises';
import path from 'node:path';
import { movieInfoSchema, guessMovieInfo, type MovieInfo } from '../../../shared/cinema';
import { AppError } from '../AppError';

function unescape(value: string): string {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]*>/g, '')
    .replace(
      /&(?:amp|lt|gt|quot|apos);/g,
      (v) => ({ '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'" })[v] ?? v,
    )
    .trim();
}
/** Bounded, text-only NFO subset. No DTD, entity expansion, URLs, or executable markup. */
export function parseMovieNfo(xml: string, fallback: MovieInfo): MovieInfo {
  if (xml.length > 1024 * 1024 || /<!DOCTYPE|<!ENTITY/i.test(xml) || !/<movie(?:\s|>)/i.test(xml))
    throw new AppError('INVALID_REQUEST', '지원하는 movie NFO 파일이 아닙니다.');
  const all = (tag: string): string[] =>
    [...xml.matchAll(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'gi'))].map((m) =>
      unescape(m[1] ?? ''),
    );
  const one = (tag: string): string => all(tag)[0] ?? '';
  const year = Number(one('year'));
  const cast = [...xml.matchAll(/<actor(?:\s[^>]*)?>([\s\S]*?)<\/actor>/gi)]
    .map((m) => /<name>([\s\S]*?)<\/name>/i.exec(m[1] ?? '')?.[1])
    .filter((v): v is string => !!v)
    .map(unescape)
    .slice(0, 30);
  return movieInfoSchema.parse({
    ...fallback,
    title: one('title') || fallback.title,
    originalTitle: one('originaltitle'),
    year: year >= 1880 && year <= 2200 ? year : fallback.year,
    overview: one('plot'),
    tagline: one('tagline'),
    genres: all('genre').filter(Boolean).slice(0, 20),
    director: all('director').join(', '),
    cast,
    source: 'nfo',
    tmdbId: null,
  });
}
export async function readBoundedFile(file: string, limit: number): Promise<Buffer> {
  const handle = await fs.open(file, 'r');
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > limit)
      throw new AppError('INVALID_REQUEST', '파일 크기가 허용 범위를 넘습니다.');
    const buffer = Buffer.alloc(Math.min(stat.size + 1, limit + 1));
    let used = 0;
    while (used < buffer.length) {
      const { bytesRead } = await handle.read(buffer, used, buffer.length - used, null);
      if (!bytesRead) break;
      used += bytesRead;
    }
    if (used > limit || used !== stat.size)
      throw new AppError('INVALID_STATE', '읽는 중 파일이 변경되었습니다.');
    return buffer.subarray(0, used);
  } finally {
    await handle.close();
  }
}
export async function readMovieSidecar(
  file: string,
): Promise<{ info?: MovieInfo; poster: Buffer | null }> {
  const directory = await fs.realpath(path.dirname(file));
  const stem = path.basename(file, path.extname(file));
  const safeRead = async (name: string, max: number): Promise<Buffer | null> => {
    const candidate = path.join(directory, name);
    try {
      if ((await fs.lstat(candidate)).isSymbolicLink())
        throw new AppError('INVALID_REQUEST', '링크인 포스터/NFO는 읽을 수 없습니다.');
      const canonical = await fs.realpath(candidate);
      if (path.dirname(canonical).toLowerCase() !== directory.toLowerCase())
        throw new AppError('INVALID_REQUEST');
      return await readBoundedFile(canonical, max);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  };
  let xml = await safeRead(`${stem}.nfo`, 1024 * 1024);
  const iterator = await fs.opendir(directory);
  let videos = 0,
    count = 0;
  for await (const entry of iterator) {
    if (++count > 500) break;
    if (entry.isFile() && /\.(mkv|mp4|avi|mov|wmv|webm|m4v|ts)$/i.test(entry.name)) videos++;
  }
  const shared = count <= 500 && videos === 1;
  if (!xml && shared) xml = await safeRead('movie.nfo', 1024 * 1024);
  const fallback = guessMovieInfo(path.basename(file));
  const info = xml
    ? parseMovieNfo(xml.toString('utf8').replace(/^\uFEFF/, ''), fallback)
    : undefined;
  let poster: Buffer | null = null;
  const names = [`${stem}-poster`, stem, ...(shared ? ['poster', 'folder'] : [])];
  for (const name of names) {
    for (const ext of ['jpg', 'png', 'webp']) {
      poster = await safeRead(`${name}.${ext}`, 8 * 1024 * 1024);
      if (poster) break;
    }
    if (poster) break;
  }
  if (!xml && !poster)
    throw new AppError(
      'INVALID_STATE',
      '영상 옆의 같은 이름.nfo 또는 같은 이름-poster.jpg를 찾지 못했습니다.',
    );
  return { ...(info ? { info } : {}), poster };
}
