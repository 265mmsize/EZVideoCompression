export interface YouTubeTarget {
  videoId: string;
  startSec: number;
}
export const EMBED_ORIGIN = 'https://www.youtube-nocookie.com';
export const MAX_YOUTUBE_START_SEC = 604800;
const ID = /^[A-Za-z0-9_-]{11}$/;
const HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com']);
export function parseStart(value: string | null): number {
  if (!value || value.length > 40) return 0;
  let seconds: number;
  if (/^\d+$/.test(value)) seconds = Number(value);
  else {
    const parts = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(value);
    if (!parts || (!parts[1] && !parts[2] && !parts[3])) return 0;
    seconds = Number(parts[1] ?? 0) * 3600 + Number(parts[2] ?? 0) * 60 + Number(parts[3] ?? 0);
  }
  return Number.isSafeInteger(seconds) && seconds >= 0
    ? Math.min(seconds, MAX_YOUTUBE_START_SEC)
    : 0;
}
export function parseYouTubeUrl(input: string): YouTubeTarget | null {
  const raw = input.trim();
  if (!raw || raw.length > 4096) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
    const pathname = url.pathname.replace(/\/$/, '');
    let videoId: string | null = null;
    if (url.hostname === 'youtu.be') videoId = pathname.slice(1);
    else if (HOSTS.has(url.hostname))
      videoId =
        pathname === '/watch'
          ? url.searchParams.get('v')
          : (/^\/(?:embed|shorts|live)\/([^/]+)$/.exec(pathname)?.[1] ?? null);
    if (!videoId || !ID.test(videoId)) return null;
    return {
      videoId,
      startSec: parseStart(url.searchParams.get('t') ?? url.searchParams.get('start')),
    };
  } catch {
    return null;
  }
}
export function watchUrl(target: YouTubeTarget): string {
  if (
    !ID.test(target.videoId) ||
    !Number.isSafeInteger(target.startSec) ||
    target.startSec < 0 ||
    target.startSec > MAX_YOUTUBE_START_SEC
  )
    throw new Error('잘못된 유튜브 영상입니다.');
  return `https://www.youtube.com/watch?v=${target.videoId}${target.startSec ? `&t=${target.startSec}s` : ''}`;
}
export function embedUrl(target: YouTubeTarget): string {
  watchUrl(target);
  const params = new URLSearchParams({ enablejsapi: '1', rel: '0', playsinline: '1' });
  if (target.startSec) params.set('start', String(target.startSec));
  return `${EMBED_ORIGIN}/embed/${target.videoId}?${params.toString()}`;
}
