export interface NasConnection {
  id: string;
  name: string;
  path: string;
}

export interface NasEntry {
  name: string;
  relativePath: string;
  kind: 'folder' | 'video' | 'subtitle';
}

export interface NasListing {
  entries: NasEntry[];
  nextOffset: number | null;
}

export interface NasFileEntry {
  name: string;
  relativePath: string;
  kind: 'folder' | 'video' | 'subtitle' | 'file';
  sizeBytes: number | null;
  modifiedMs: number | null;
}
export interface NasDirectory {
  entries: NasFileEntry[];
  nextOffset: number | null;
}
export type NasFileOperation =
  | { type: 'mkdir'; id: string; parent: string; name: string }
  | { type: 'rename'; id: string; path: string; name: string }
  | { type: 'copy' | 'move'; id: string; paths: string[]; destinationId: string; parent: string }
  | { type: 'trash'; id: string; paths: string[] }
  | { type: 'restore'; id: string; trashIds: string[] };
export interface NasFileTask {
  id: string;
  connectionIds: string[];
  type: NasFileOperation['type'] | 'upload' | 'download';
  status: 'queued' | 'running' | 'cancelling' | 'done' | 'failed' | 'cancelled';
  completed: number;
  total: number;
  bytes: number;
  totalBytes: number;
  current: string;
  error: string | null;
  createdAt: number;
}
export interface NasTrashItem {
  id: string;
  originalPath: string;
  deletedAt: number;
}
export function nasInternalName(name: string): boolean {
  return (
    name.toLowerCase() === '.videoslim-trash' ||
    name.toLowerCase().startsWith('.videoslim-transfer-')
  );
}
export function validNasManagedPath(value: string, allowRoot = true): boolean {
  return (
    (allowRoot || value !== '') &&
    validNasRelative(value) &&
    !value.split('\\').some(nasInternalName)
  );
}

/** Only ordinary Windows SMB UNC paths; never URLs, devices, traversal or credentials. */
export function normalizeNasPath(input: string): string {
  const value = input.trim();
  const parts = /^\\\\([^\\]+)\\(.+)$/.exec(value);
  const host = parts?.[1];
  const remainder = parts?.[2];
  if (!host || !remainder || !/^[a-zA-Z0-9][a-zA-Z0-9.-]{0,252}$/.test(host))
    throw new Error('NAS 경로는 \\\\NAS이름\\공유폴더 형식으로 입력하세요.');
  const segments = remainder.replace(/\\+$/, '').split('\\');
  if (segments.some((p) => !validNasSegment(p)))
    throw new Error('공유 폴더 경로에 사용할 수 없는 문자가 있습니다.');
  return `\\\\${host}\\${segments.join('\\')}`;
}

export function validNasSegment(segment: string): boolean {
  return (
    segment.length > 0 &&
    segment.length <= 255 &&
    !/[\\/:*?"<>|]/.test(segment) &&
    !Array.from(segment).some((character) => character.charCodeAt(0) < 32) &&
    !/[. ]$/.test(segment) &&
    !/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(segment)
  );
}

export function validNasRelative(value: string): boolean {
  return value === '' || (value.length <= 2048 && value.split('\\').every(validNasSegment));
}

export function nasKind(name: string): NasEntry['kind'] | null {
  if (/\.(mp4|mkv|avi|mov|wmv|webm|m4v|ts|mts|m2ts|mpg|mpeg|flv|ogv|vob)$/i.test(name))
    return 'video';
  return /\.(srt|smi|ass|ssa|vtt)$/i.test(name) ? 'subtitle' : null;
}
