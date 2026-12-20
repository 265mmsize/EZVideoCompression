import { z } from 'zod';
import type { ImageEditOps } from './types/domain';

export const captureOptionsSchema = z
  .object({
    mode: z.enum(['source', 'rectangle', 'polygon', 'fixed', 'unit', 'scroll']).default('source'),
    width: z.number().int().min(16).max(16384).default(800),
    height: z.number().int().min(16).max(16384).default(600),
    guideColor: z
      .string()
      .regex(/^#[\da-f]{6}$/i)
      .default('#9b7cff'),
    border: z.boolean().default(false),
    includeCursor: z.boolean().default(false),
    scrollFrames: z.number().int().min(2).max(30).default(12),
  })
  .strict();
export type CaptureOptions = z.infer<typeof captureOptionsSchema>;
export const captureSettingsSchema = z
  .object({
    version: z.literal(1).default(1),
    format: z.enum(['png', 'jpeg', 'webp', 'bmp', 'gif']).default('png'),
    quality: z.number().int().min(1).max(100).default(92),
    limit: z.number().int().min(5).max(50).default(20),
    retentionDays: z.number().int().min(1).max(365).default(30),
    delaySec: z.number().int().min(0).max(30).default(0),
    hideApp: z.boolean().default(true),
    autoClipboard: z.boolean().default(false),
    autoSave: z.boolean().default(false),
    tray: z.boolean().default(false),
    closeToTray: z.boolean().default(false),
    startup: z.boolean().default(false),
    outputDir: z.string().max(4096).default(''),
    namePrefix: z
      .string()
      .min(1)
      .max(80)
      .regex(/^[^<>:"/\\|?*]+$/)
      .refine((v) => !/\p{Cc}/u.test(v))
      .default('캡처'),
    shortcut: z.enum(['off', 'CommandOrControl+Shift+1', 'PrintScreen']).default('off'),
    options: captureOptionsSchema.default(() => captureOptionsSchema.parse({})),
  })
  .strict();
export type CaptureSettings = z.infer<typeof captureSettingsSchema>;
export interface CaptureEntry {
  id: string;
  path: string;
  width: number;
  height: number;
  sizeBytes: number;
  createdAt: string;
  pinned: boolean;
  saved: boolean;
  ops?: ImageEditOps;
  thumbnailDataUrl: string;
}
export type CaptureCommand =
  | { action: 'list' }
  | { action: 'pickFolder' }
  | { action: 'cancel' }
  | { action: 'settings'; settings: CaptureSettings }
  | { action: 'pin'; id: string; pinned: boolean }
  | { action: 'remove'; ids: string[] }
  | { action: 'save'; ids: string[] }
  | { action: 'print'; ids: string[] }
  | { action: 'edit'; path: string; ops: ImageEditOps; saved?: boolean }
  | { action: 'copy'; path: string; ops: ImageEditOps }
  | { action: 'ocr'; path: string; ops: ImageEditOps }
  | { action: 'faces'; path: string; ops: ImageEditOps }
  | { action: 'printImage'; path: string; ops: ImageEditOps };
export interface CaptureWorkspace {
  entries: CaptureEntry[];
  settings: CaptureSettings;
  outputs?: string[];
  text?: string;
  faces?: { x: number; y: number; width: number; height: number }[];
  shortcutActive?: boolean;
}
