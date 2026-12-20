export interface MusicTrack {
  id: string;
  name: string;
  url: string;
  size: number;
  format: string;
}
export const RADIO_SERVICES = [
  { name: 'SomaFM Groove Salad', url: 'https://ice5.somafm.com/groovesalad-128-mp3' },
  { name: 'SomaFM 방송 목록', url: 'https://somafm.com/listen/' },
  { name: 'Radio Paradise', url: 'https://radioparadise.com/player' },
  { name: 'KBS 온에어', url: 'https://onair.kbs.co.kr/' },
] as const;

export function isMusicFile(name: string): boolean {
  return /\.(mp3|m4a|aac|wav|ogg|opus|flac|wma)$/i.test(name);
}

export const DSP_RADIO_STATIONS = [
  { name: 'Groove Salad', url: 'https://ice5.somafm.com/groovesalad-128-mp3' },
  { name: 'Drone Zone', url: 'https://ice5.somafm.com/dronezone-128-mp3' },
  { name: 'Secret Agent', url: 'https://ice5.somafm.com/secretagent-128-mp3' },
] as const;
export function isDspRadioStream(url: string): boolean {
  return DSP_RADIO_STATIONS.some((station) => station.url === url);
}
