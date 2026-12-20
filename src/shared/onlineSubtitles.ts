import { z } from 'zod';
export const subtitleLanguages = [
  'ko',
  'en',
  'ja',
  'zh-CN',
  'zh-TW',
  'fr',
  'de',
  'es',
  'th',
  'vi',
] as const;
export type SubtitleLanguage = (typeof subtitleLanguages)[number];
export interface OnlineSubtitleSettings {
  useAccount: boolean;
  saveBesideVideo: boolean;
  enabled: boolean;
  configured: boolean;
  username: string;
}
export const onlineSubtitleConfigSchema = z
  .object({
    enabled: z.boolean(),
    saveBesideVideo: z.boolean().optional(),
    useAccount: z.boolean().optional(),
    apiKey: z
      .string()
      .trim()
      .min(5)
      .max(512)
      .regex(/^[A-Za-z0-9._~+/=-]+$/)
      .optional(),
    username: z.string().trim().min(1).max(200).optional(),
    password: z.string().min(1).max(1024).optional(),
  })
  .strict();
export type OnlineSubtitleConfig = z.infer<typeof onlineSubtitleConfigSchema>;
export const onlineSubtitleSearchSchema = z
  .object({
    itemId: z.string().min(1).max(500),
    query: z.string().trim().min(1).max(200),
    language: z.enum(subtitleLanguages),
  })
  .strict();
export interface OnlineSubtitleCandidate {
  id: string;
  title: string;
  fileName: string;
  language: string;
  release: string;
  downloads: number;
  hearingImpaired: boolean;
  fps: number | null;
}
export interface OnlineSubtitleDocument {
  id: string;
  fileName: string;
  language: string;
  format: 'srt';
  text: string;
  provider: 'OpenSubtitles';
}
export interface OnlineSubtitleApplied {
  savedFileName?: string;
  saveError?: string;
  subtitle: OnlineSubtitleDocument;
  nativeApplied: boolean;
  applyError?: string;
  quota?: { remaining: number | null; resetAt: string | null };
}
