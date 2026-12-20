import { z } from 'zod';
export const translationLanguages = [
  'ko',
  'en',
  'ja',
  'zh-Hans',
  'zh-Hant',
  'fr',
  'de',
  'es',
  'th',
  'vi',
] as const;
export const translatorConfigSchema = z
  .object({
    enabled: z.boolean(),
    apiKey: z
      .string()
      .trim()
      .min(10)
      .max(512)
      .regex(/^[A-Za-z0-9._~+/=-]+$/)
      .optional(),
    region: z
      .string()
      .trim()
      .max(64)
      .regex(/^[a-z0-9]*$/)
      .optional(),
  })
  .strict();
export type TranslatorConfig = z.infer<typeof translatorConfigSchema>;
export interface TranslatorStatus {
  enabled: boolean;
  configured: boolean;
  region: string;
}
export const translateCaptionSchema = z
  .object({
    itemId: z.string().min(1).max(500),
    texts: z.array(z.string().min(1).max(4000)).min(1).max(12),
    to: z.enum(translationLanguages),
    from: z.enum(['auto', ...translationLanguages]).optional(),
  })
  .strict()
  .refine((value) => value.texts.reduce((total, text) => total + text.length, 0) <= 20000);
export type TranslateCaptionRequest = z.infer<typeof translateCaptionSchema>;
export const dualCaptionSchema = z
  .object({
    mediaSession: z.string().min(1).max(128),
    itemId: z.string().min(1).max(500),
    primary: z.string().max(4000),
    secondary: z.string().max(4000),
    primaryX: z.number().min(0).max(100),
    primaryY: z.number().min(0).max(100),
    secondaryX: z.number().min(0).max(100),
    secondaryY: z.number().min(0).max(100),
    fontSize: z.number().min(12).max(60),
    enabled: z.boolean(),
  })
  .strict();
export type DualCaptionRequest = z.infer<typeof dualCaptionSchema>;
