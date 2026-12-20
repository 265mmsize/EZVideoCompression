export const ONLINE_SERVICES = [
  { name: 'YouTube', url: 'https://www.youtube.com/' },
  { name: 'Netflix', url: 'https://www.netflix.com/' },
  { name: 'Disney+', url: 'https://www.disneyplus.com/' },
  { name: 'Prime Video', url: 'https://www.primevideo.com/' },
  { name: 'TVING', url: 'https://www.tving.com/' },
  { name: 'Wavve', url: 'https://www.wavve.com/' },
  { name: 'Coupang Play', url: 'https://www.coupangplay.com/' },
] as const;

export function onlineUrl(input: string): string | null {
  try {
    const url = new URL(input.trim());
    const host = url.hostname.toLowerCase().replace(/\.$/, '');
    if (
      input.length > 4096 ||
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      (url.port && url.port !== '443') ||
      !host.includes('.') ||
      host.endsWith('.local') ||
      host.endsWith('.localhost') ||
      host.endsWith('.internal') ||
      host.endsWith('.lan') ||
      /^[\d.]+$/.test(host) ||
      host.includes(':')
    )
      return null;
    return url.href;
  } catch {
    return null;
  }
}

export interface OnlineBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}
export type OnlineBrowserCommand =
  | { action: 'open'; lease: string; url: string; bounds: OnlineBounds }
  | { action: 'bounds'; lease: string; bounds: OnlineBounds }
  | {
      action:
        | 'status'
        | 'back'
        | 'forward'
        | 'reload'
        | 'stop'
        | 'close'
        | 'clear'
        | 'external'
        | 'fullscreen';
      lease: string;
    };
export interface OnlineBrowserStatus {
  open: boolean;
  url: string;
  title: string;
  loading: boolean;
  canBack: boolean;
  canForward: boolean;
  error: string;
}
export const EMPTY_ONLINE_BROWSER: OnlineBrowserStatus = {
  open: false,
  url: '',
  title: '',
  loading: false,
  canBack: false,
  canForward: false,
  error: '',
};
