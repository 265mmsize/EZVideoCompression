import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { openDatabase, type Db } from '../../src/main/database/Database';
import { CaptionTranslator } from '../../src/main/services/subtitles/CaptionTranslator';
import { translateCaptionSchema, dualCaptionSchema } from '../../src/shared/translation';
let db: Db,
  translator: CaptionTranslator,
  allowed: boolean,
  epoch: number,
  fetcher: ReturnType<typeof vi.fn<typeof fetch>>;
const itemId = randomUUID();
const port = {
  available: async () => true,
  encrypt: async (value: string): Promise<Buffer> => Buffer.from(value).reverse(),
  decrypt: async (value: Buffer) => Buffer.from(value).reverse().toString(),
};
function response(texts: string[], to = 'ko'): Response {
  return new Response(
    JSON.stringify({
      data: { translations: texts.map((text) => ({ translatedText: `${to}:${text}` })) },
    }),
  );
}
beforeEach(() => {
  db = openDatabase(':memory:');
  allowed = true;
  epoch = 1;
  fetcher = vi.fn<typeof fetch>().mockImplementation(async (_input, options) => {
    if (typeof options?.body !== 'string') throw Error('Expected JSON body');
    const body = JSON.parse(options.body) as { q: string[]; target: string };
    return response(body.q, body.target);
  });
  translator = new CaptionTranslator(
    db,
    port,
    (id) => {
      if (id !== itemId) throw Error('Wrong item');
    },
    () => allowed,
    () => epoch,
    fetcher,
  );
});
afterEach(() => {
  translator.shutdown();
  db.close();
  vi.restoreAllMocks();
});
it('is opt-in, encrypts the key and deletes configuration when disabled', async () => {
  expect(await translator.status()).toEqual({ enabled: false, configured: false, region: '' });
  await expect(translator.translate({ itemId, texts: ['Hello'], to: 'ko' })).rejects.toThrow();
  expect(fetcher).not.toHaveBeenCalled();
  await translator.configure({
    enabled: true,
    apiKey: 'private-translator-key',
    region: 'eastasia',
  });
  expect(JSON.stringify(db.prepare('SELECT value_json FROM settings').all())).not.toContain(
    'private-translator-key',
  );
  expect(await translator.status()).toEqual({
    enabled: true,
    configured: true,
    region: 'eastasia',
  });
  await translator.configure({ enabled: false });
  expect((await translator.status()).configured).toBe(false);
});
it('translates fixed-host text batches, caches repeats and separates target languages', async () => {
  await translator.configure({
    enabled: true,
    apiKey: 'private-translator-key',
    region: 'eastasia',
  });
  expect(await translator.translate({ itemId, texts: ['Hello', 'World'], to: 'ko' })).toEqual({
    texts: ['ko:Hello', 'ko:World'],
  });
  await translator.translate({ itemId, texts: ['World'], to: 'ko' });
  expect(fetcher).toHaveBeenCalledTimes(1);
  await translator.translate({ itemId, texts: ['World'], to: 'ja' });
  expect(fetcher).toHaveBeenCalledTimes(2);
  const request = fetcher.mock.calls[0];
  expect(request?.[0]).toBe('https://translation.googleapis.com/language/translate/v2');
  expect(request?.[1]?.redirect).toBe('error');
  expect(request?.[1]?.headers).toMatchObject({ 'X-Goog-Api-Key': 'private-translator-key' });
});
it('coalesces overlapping look-ahead batches without requesting the same sentence twice', async () => {
  await translator.configure({ enabled: true, apiKey: 'private-translator-key' });
  const finish: ((value: Response) => void)[] = [];
  fetcher.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish.push(resolve);
      }),
  );
  const first = translator.translate({ itemId, texts: ['A', 'B'], to: 'ko' });
  await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
  const second = translator.translate({ itemId, texts: ['B', 'C'], to: 'ko' });
  await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
  const body = fetcher.mock.calls[1]?.[1]?.body;
  if (typeof body !== 'string') throw Error('Expected JSON body');
  expect(JSON.parse(body)).toMatchObject({ q: ['C'], target: 'ko', format: 'text' });
  finish[1]?.(response(['C']));
  finish[0]?.(response(['A', 'B']));
  expect(await first).toEqual({ texts: ['ko:A', 'ko:B'] });
  expect(await second).toEqual({ texts: ['ko:B', 'ko:C'] });
});
it('rejects late results after disabling or locking and never serves another item', async () => {
  await translator.configure({ enabled: true, apiKey: 'private-translator-key' });
  let finish: (value: Response) => void = () => {};
  fetcher.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const pending = translator.translate({ itemId, texts: ['Hello'], to: 'ko' });
  await vi.waitFor(() => expect(fetcher).toHaveBeenCalled());
  await translator.configure({ enabled: false });
  finish(response(['Hello']));
  await expect(pending).rejects.toThrow();
  allowed = false;
  await expect(translator.status()).rejects.toThrow();
  allowed = true;
  await translator.configure({ enabled: true, apiKey: 'private-translator-key' });
  await expect(
    translator.translate({ itemId: 'wrong', texts: ['Hello'], to: 'ko' }),
  ).rejects.toThrow();
});
it('does not retry quota errors and validates caption positions and request sizes', async () => {
  await translator.configure({ enabled: true, apiKey: 'private-translator-key' });
  fetcher.mockResolvedValue(new Response('', { status: 429 }));
  await expect(translator.translate({ itemId, texts: ['Hello'], to: 'ko' })).rejects.toThrow();
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(
    translateCaptionSchema.safeParse({ itemId, texts: ['x'.repeat(4001)], to: 'ko' }).success,
  ).toBe(false);
  expect(
    dualCaptionSchema.safeParse({
      itemId,
      enabled: true,
      mediaSession: 'test-session',
      primary: 'A',
      secondary: 'B',
      primaryX: 50,
      primaryY: 90,
      secondaryX: 50,
      secondaryY: 10,
      fontSize: 28,
    }).success,
  ).toBe(true);
  expect(
    dualCaptionSchema.safeParse({
      itemId,
      enabled: true,
      primary: 'A',
      secondary: 'B',
      primaryX: NaN,
      primaryY: 90,
      secondaryX: 50,
      secondaryY: 10,
      fontSize: 28,
    }).success,
  ).toBe(false);
});
