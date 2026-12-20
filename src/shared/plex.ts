import { z } from 'zod';

export function normalizePlexServer(value: string): string {
  const url = new URL(value.trim());
  const parts = url.hostname.split('.').map(Number);
  const lan =
    parts.length === 4 &&
    parts.every((n) => Number.isInteger(n) && n >= 0 && n <= 255) &&
    (parts[0] === 10 ||
      parts[0] === 127 ||
      (parts[0] === 192 && parts[1] === 168) ||
      (parts[0] === 172 && (parts[1] ?? 0) >= 16 && (parts[1] ?? 0) <= 31));
  if (
    !lan ||
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  )
    throw Error('Plex 서버의 내부 IPv4 주소를 입력하세요.');
  return url.origin;
}
export const plexMappingSchema = z
  .object({
    serverPrefix: z
      .string()
      .trim()
      .min(1)
      .max(1024)
      .refine(
        (v) =>
          !Array.from(v).some((c) => c.charCodeAt(0) < 32) &&
          (v.startsWith('/') || /^[A-Za-z]:[\\/]/.test(v)) &&
          !v
            .replace(/\\/g, '/')
            .split('/')
            .some((p) => p === '.' || p === '..'),
      ),
    nasId: z.uuid(),
  })
  .strict();
export const plexConfigSchema = z
  .object({
    enabled: z.boolean(),
    serverUrl: z
      .string()
      .max(2048)
      .refine((v) => {
        try {
          normalizePlexServer(v);
          return true;
        } catch {
          return false;
        }
      }, '내부망 Plex 서버 주소를 입력하세요.')
      .optional(),
    token: z
      .string()
      .trim()
      .min(1)
      .max(16384)
      .regex(/^[A-Za-z0-9._~+/=-]+$/)
      .optional(),
    mappings: z.array(plexMappingSchema).max(8).optional(),
  })
  .strict();
export type PlexConfig = z.infer<typeof plexConfigSchema>;
export type PlexMapping = z.infer<typeof plexMappingSchema>;
export interface PlexStatus {
  enabled: boolean;
  configured: boolean;
  serverUrl: string;
  context: string;
  mappings: PlexMapping[];
}
export interface PlexLibrary {
  id: string;
  title: string;
  type: 'movie' | 'show';
  locations: string[];
}
export interface PlexItem {
  id: string;
  type: 'movie' | 'show' | 'season' | 'episode' | 'clip';
  title: string;
  summary: string;
  year: number | null;
  durationMs: number;
  positionMs: number;
  watched: boolean;
  hasPoster: boolean;
  parentTitle: string;
  genres: string[];
}
export interface PlexPage {
  items: PlexItem[];
  total: number;
  offset: number;
  nextOffset: number | null;
}
export const plexContextSchema = z.object({ context: z.uuid() }).strict();
export const plexItemSchema = plexContextSchema.extend({ itemId: z.uuid() }).strict();
export const plexListSchema = plexContextSchema
  .extend({
    libraryId: z
      .string()
      .regex(/^\d{1,20}$/)
      .optional(),
    parentId: z.uuid().optional(),
    search: z.string().trim().max(200).default(''),
    offset: z.number().int().min(0).max(1000000).default(0),
  })
  .strict()
  .refine((v) => Number(!!v.libraryId) + Number(!!v.parentId) === 1);
export type PlexListRequest = z.infer<typeof plexListSchema>;
