import { z } from 'zod';
import type { LibraryItem } from './types/domain';
export const movieInfoSchema = z
  .object({
    title: z.string().trim().min(1).max(300),
    originalTitle: z.string().max(300).default(''),
    year: z.number().int().min(1880).max(2200).nullable().default(null),
    overview: z.string().max(12000).default(''),
    tagline: z.string().max(500).default(''),
    genres: z.array(z.string().trim().min(1).max(80)).max(20).default([]),
    director: z.string().max(300).default(''),
    cast: z.array(z.string().max(150)).max(30).default([]),
    source: z.enum(['filename', 'manual', 'nfo', 'tmdb']).default('manual'),
    tmdbId: z.number().int().positive().nullable().default(null),
  })
  .strict();
export type MovieInfo = z.infer<typeof movieInfoSchema>;
export const cinemaQuerySchema = z
  .object({
    rootId: z.uuid().nullable().default(null),
    search: z.string().max(200).default(''),
    genre: z.string().max(80).default(''),
    shelf: z.enum(['all', 'continue', 'watchlist', 'watched', 'unwatched']).default('all'),
    sort: z.enum(['recent', 'title', 'year']).default('recent'),
    offset: z.number().int().min(0).max(1000000).default(0),
    limit: z.number().int().min(1).max(60).default(36),
  })
  .strict();
export type CinemaQuery = z.infer<typeof cinemaQuerySchema>;
export interface CinemaMovie {
  item: LibraryItem;
  info: MovieInfo;
  posterUrl: string | null;
  watchlist: boolean;
  watched: boolean;
  positionMs: number;
  lastPlayedAt: string | null;
}
export interface CinemaCatalog {
  movies: CinemaMovie[];
  total: number;
  genres: string[];
}
export interface MovieCandidate {
  id: number;
  title: string;
  year: number | null;
  overview: string;
}
export interface MovieProviderStatus {
  enabled: boolean;
  configured: boolean;
}
export interface CinemaImportState {
  running: boolean;
  cancelled: boolean;
  completed: number;
  total: number;
  imported: number;
  skipped: number;
  current: string;
}
export function guessMovieInfo(fileName: string): MovieInfo {
  const stem = fileName.replace(/\.[^.]+$/, '');
  const year = /(?:^|[. _([])((?:19|20)\d{2})(?:[. _)\]]|$)/.exec(stem);
  const cut =
    year?.index ??
    stem.search(/\b(?:2160p|1080p|720p|bluray|web-?dl|webrip|hdtv|x26[45]|h26[45]|hevc)\b/i);
  const title = (cut > 0 ? stem.slice(0, cut) : stem)
    .replace(/[._]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[([ -]+$/, '')
    .trim();
  return movieInfoSchema.parse({
    title: title || stem || fileName,
    year: year ? Number(year[1]) : null,
    source: 'filename',
  });
}
