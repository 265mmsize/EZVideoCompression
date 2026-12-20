import { z } from 'zod';
import { onlineUrl } from './onlineBrowser';
const lease = z.uuid();
const bounds = z.object({
  x: z.number().min(0).max(20000),
  y: z.number().min(0).max(20000),
  width: z.number().min(0).max(20000),
  height: z.number().min(0).max(20000),
});
export const onlineBrowserCommandSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('open'),
    lease,
    url: z
      .string()
      .max(4096)
      .refine((value) => onlineUrl(value) !== null),
    bounds,
  }),
  z.object({ action: z.literal('bounds'), lease, bounds }),
  z.object({
    action: z.enum([
      'status',
      'back',
      'forward',
      'reload',
      'stop',
      'close',
      'clear',
      'external',
      'fullscreen',
    ]),
    lease,
  }),
]);
