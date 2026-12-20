import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import { openDatabase, type Db } from '../../src/main/database/Database';
import {
  OpenSubtitlesProvider,
  allowedSubtitleUrl,
} from '../../src/main/services/subtitles/OpenSubtitlesProvider';
import {
  OnlineSubtitleService,
  normalizeOnlineSrt,
  type SubtitleSource,
} from '../../src/main/services/subtitles/OnlineSubtitleService';
import { invokeSchemas } from '../../src/shared/schemas/ipc.schemas';
const srt = '1\n00:00:00,000 --> 00:00:03,000\n<i>안녕하세요</i> 😀\n';
let work: string,
  db: Db,
  service: OnlineSubtitleService,
  provider: OpenSubtitlesProvider,
  source: SubtitleSource,
  id: string,
  otherId: string,
  allowed: boolean,
  epoch: number,
  fetcher: ReturnType<typeof vi.fn<typeof fetch>>,
  native: ReturnType<
    typeof vi.fn<(id: string, file: string, expected: string) => Promise<unknown>>
  >;
const secrets = {
  available: async () => true,
  encrypt: async (text: string): Promise<Buffer> => Buffer.from(text).reverse(),
  decrypt: async (value: Buffer) => Buffer.from(value).reverse().toString(),
};
function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}
function requestUrl(input: Parameters<typeof fetch>[0]): string {
  return typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
}
beforeEach(async () => {
  work = await fs.mkdtemp(path.join(os.tmpdir(), 'vslim-online-subs-'));
  db = openDatabase(':memory:');
  id = randomUUID();
  otherId = randomUUID();
  allowed = true;
  epoch = 1;
  const file = path.join(work, 'movie.mp4');
  await fs.writeFile(file, 'original video');
  const stat = await fs.stat(file);
  source = { path: file, size: stat.size, mtime: stat.mtimeMs };
  fetcher = vi.fn<typeof fetch>().mockImplementation(async (input) => {
    const url = requestUrl(input);
    if (url.includes('/subtitles?'))
      return json({
        data: [
          {
            attributes: {
              language: 'ko',
              release: 'Movie.2024.BluRay',
              download_count: 100,
              hearing_impaired: false,
              fps: 23.976,
              feature_details: { title: '영화' },
              files: [{ file_id: 42, file_name: 'movie.ko.srt' }],
            },
          },
        ],
      });
    if (url.endsWith('/download'))
      return json({
        link: 'https://www.opensubtitles.com/download/token/subfile/movie.srt',
        remaining: 3,
        reset_time_utc: '2026-11-29T00:00:00Z',
      });
    if (url.includes('/download/token')) return new Response(srt);
    throw Error('Unexpected URL');
  });
  native = vi
    .fn<(id: string, file: string, expected: string) => Promise<unknown>>()
    .mockResolvedValue({});
  provider = new OpenSubtitlesProvider(
    db,
    secrets,
    () => {
      if (!allowed) throw Error('AUTH_REQUIRED');
    },
    () => epoch,
    '1.29.0',
    fetcher,
  );
  service = new OnlineSubtitleService(
    db,
    provider,
    path.join(work, 'cache'),
    async (requested) => {
      if (requested !== id && requested !== otherId) throw Error('Unknown item');
      return requested === id ? source : { ...source, path: path.join(work, 'other.mp4') };
    },
    native,
    () => allowed,
    () => epoch,
  );
  await fs.writeFile(path.join(work, 'other.mp4'), 'other video');
});
afterEach(async () => {
  await service.shutdown();
  db.close();
  vi.restoreAllMocks();
  const resolved = path.resolve(work);
  if (
    path.dirname(resolved) !== path.resolve(os.tmpdir()) ||
    !path.basename(resolved).startsWith('vslim-online-subs-')
  )
    throw Error('Unsafe cleanup');
  await fs.rm(resolved, { recursive: true, force: true });
});
async function configure(): Promise<void> {
  await provider.configure({ enabled: true, apiKey: 'private-api-key' });
}
it('searches with the API key without attempting saved account login or changing credentials', async () => {
  await configure();
  await provider.configure({ enabled: true, username: 'saved-user', password: 'saved-password' });
  const before = db
    .prepare("SELECT value_json FROM settings WHERE key='online-subtitles-secret'")
    .get()?.value_json;
  const search = await provider.search('Movie', 'ko');
  expect(search.data).toHaveLength(1);
  expect(fetcher.mock.calls.some((call) => requestUrl(call[0]).endsWith('/login'))).toBe(false);
  expect(
    db.prepare("SELECT value_json FROM settings WHERE key='online-subtitles-secret'").get()
      ?.value_json,
  ).toBe(before);
});
it('can download with the API key while retaining the saved account credentials', async () => {
  await configure();
  await provider.configure({ enabled: true, username: 'saved-user', password: 'saved-password' });
  const read = () =>
    db.prepare("SELECT value_json FROM settings WHERE key='online-subtitles-secret'").get()
      ?.value_json;
  const before = read();
  await provider.configure({ enabled: true, useAccount: false });
  expect(await provider.status()).toMatchObject({ username: 'saved-user', useAccount: false });
  const result = await provider.download(42);
  expect(result.buffer.toString('utf8')).toContain('안녕하세요');
  expect(fetcher.mock.calls.some((call) => requestUrl(call[0]).endsWith('/login'))).toBe(false);
  expect(read()).toBe(before);
  const calls = fetcher.mock.calls.filter((call) =>
    requestUrl(call[0]).endsWith('/api/v1/download'),
  );
  expect(calls).toHaveLength(1);
  expect(calls[0]?.[1]?.headers).not.toHaveProperty('Authorization');
});
it('identifies a rejected login separately without exposing the server error body or retrying download', async () => {
  await configure();
  await provider.configure({ enabled: true, username: 'saved-user', password: 'saved-password' });
  fetcher.mockResolvedValue(json({ message: 'invalid username/password PRIVATE_ECHO' }, 400));
  await expect(provider.download(42)).rejects.toThrow('계정 로그인');
  expect(fetcher).toHaveBeenCalledOnce();
  try {
    await provider.download(42);
  } catch (error) {
    expect(String(error)).not.toContain('PRIVATE_ECHO');
  }
});
it('remembers sidecar preferences independently and keeps encrypted credentials when only the preference changes', async () => {
  await configure();
  expect((await provider.status()).saveBesideVideo).toBe(true);
  await provider.configure({ enabled: true, saveBesideVideo: false });
  expect(await provider.status()).toMatchObject({ configured: true, saveBesideVideo: false });
  await provider.configure({ enabled: false, saveBesideVideo: false });
  expect(await provider.status()).toMatchObject({ configured: false, saveBesideVideo: false });
});
it('saves downloaded SRT beside the video without changing the original or another subtitle', async () => {
  await configure();
  const original = await fs.readFile(source.path);
  const existing = path.join(work, 'movie.ko.srt');
  await fs.writeFile(existing, 'keep existing subtitles');
  const [candidate] = await service.search(id, 'Movie', 'ko');
  const result = await service.download(id, candidate!.id, 'browser', true);
  expect(result.savedFileName).toBe('movie.ko (2).srt');
  expect(result.saveError).toBeUndefined();
  expect(await fs.readFile(path.join(work, result.savedFileName!), 'utf8')).toBe(
    result.subtitle.text,
  );
  expect(await fs.readFile(existing, 'utf8')).toBe('keep existing subtitles');
  expect(await fs.readFile(source.path)).toEqual(original);
  expect(await service.saveSidecar(id, result.subtitle.id)).toEqual({
    fileName: 'movie.ko (2).srt',
  });
  expect((await fs.readdir(work)).filter((name) => name.endsWith('.srt'))).toHaveLength(2);
  await fs.writeFile(path.join(work, result.savedFileName!), 'user edited sidecar');
  expect((await service.saved(id))[0]?.text).toBe(result.subtitle.text);
  expect(
    (await fs.readdir(path.join(work, 'cache'))).some((name) => name.includes('.vslim-tmp-')),
  ).toBe(false);
});
it('keeps the downloaded cache and native application when the media folder rejects writes, then retries locally', async () => {
  await configure();
  const [candidate] = await service.search(id, 'Movie', 'ko');
  const denied = vi
    .spyOn(fs, 'link')
    .mockRejectedValue(Object.assign(new Error('denied'), { code: 'EACCES' }));
  const result = await service.download(id, candidate!.id, 'native', true);
  expect(result.nativeApplied).toBe(true);
  expect(result.saveError).toContain('쓰기 권한');
  expect(result.savedFileName).toBeUndefined();
  expect(await service.saved(id)).toHaveLength(1);
  await expect(service.saveSidecar(id, result.subtitle.id)).rejects.toMatchObject({
    code: 'INVALID_STATE',
  });
  denied.mockRestore();
  expect(await service.saveSidecar(id, result.subtitle.id)).toEqual({ fileName: 'movie.ko.srt' });
  expect(
    fetcher.mock.calls.filter((call) => requestUrl(call[0]).endsWith('/api/v1/download')),
  ).toHaveLength(1);
});
it('cannot save a cached caption beside a different NAS file sharing the same player item ID', async () => {
  await configure();
  const [candidate] = await service.search(id, 'Movie', 'ko');
  const result = await service.download(id, candidate!.id, 'browser');
  const file = path.join(work, 'other.mp4');
  const stat = await fs.stat(file);
  source = { path: file, size: stat.size, mtime: stat.mtimeMs };
  await expect(service.saveSidecar(id, result.subtitle.id)).rejects.toMatchObject({
    code: 'INVALID_REQUEST',
  });
  expect((await fs.readdir(work)).some((name) => name.endsWith('.srt'))).toBe(false);
});
it('downloads and applies native NAS captions and writes the sidecar to the resolved share folder', async () => {
  id = `nas:${randomUUID()}`;
  await configure();
  const [candidate] = await service.search(id, 'NAS Movie', 'ko');
  const result = await service.download(id, candidate!.id, 'native', true);
  expect(result.nativeApplied).toBe(true);
  expect(native).toHaveBeenCalledWith(
    id,
    expect.stringMatching(/\.srt$/),
    await fs.realpath(source.path),
  );
  expect(await fs.readFile(path.join(work, result.savedFileName!), 'utf8')).toBe(
    result.subtitle.text,
  );
});
it('accepts NAS item IDs but rejects renderer-selected sidecar paths and forged subtitle IDs', () => {
  const request = { itemId: `nas:${randomUUID()}`, subtitleId: randomUUID() };
  expect(invokeSchemas['subtitles:online.saveSidecar'].safeParse(request).success).toBe(true);
  expect(
    invokeSchemas['subtitles:online.saveSidecar'].safeParse({ ...request, path: 'C:\\outside.srt' })
      .success,
  ).toBe(false);
  expect(
    invokeSchemas['subtitles:online.saveSidecar'].safeParse({
      ...request,
      subtitleId: '../../outside',
    }).success,
  ).toBe(false);
});
it('requires explicit opt-in, stores only encrypted credentials, and removes them when disabled', async () => {
  expect(await provider.status()).toEqual({
    enabled: false,
    configured: false,
    username: '',
    saveBesideVideo: true,
    useAccount: true,
  });
  await expect(service.search(id, 'Movie', 'ko')).rejects.toThrow();
  expect(fetcher).not.toHaveBeenCalled();
  await configure();
  expect(JSON.stringify(db.prepare('SELECT value_json FROM settings').all())).not.toContain(
    'private-api-key',
  );
  await provider.configure({ enabled: false });
  expect(await provider.status()).toEqual({
    enabled: false,
    configured: false,
    username: '',
    saveBesideVideo: true,
    useAccount: true,
  });
});
it('searches with canonical parameters then downloads normalized captions, preserving originals and cache reuse', async () => {
  await configure();
  const before = await fs.readFile(source.path);
  const [candidate] = await service.search(id, 'My Movie', 'ko');
  expect(candidate).toMatchObject({ language: 'ko', release: 'Movie.2024.BluRay', fps: 23.976 });
  expect(fetcher.mock.calls[0]?.[0]).toBe(
    'https://api.opensubtitles.com/api/v1/subtitles?languages=ko&query=My+Movie',
  );
  if (!candidate) throw Error('No candidate');
  const result = await service.download(id, candidate.id, 'browser');
  expect(result.subtitle.text).toContain('안녕하세요');
  expect(result.subtitle.text).not.toContain('<i>');
  expect(result.quota?.remaining).toBe(3);
  expect(await fs.readFile(source.path)).toEqual(before);
  const fileRequest = fetcher.mock.calls.find((call) =>
    requestUrl(call[0]).includes('/download/token'),
  );
  expect(fileRequest?.[1]?.headers).toEqual({ 'User-Agent': 'VideoSlim Desktop v1.29.0' });
  await service.download(id, candidate.id, 'native');
  expect(
    fetcher.mock.calls.filter((call) => requestUrl(call[0]).endsWith('/api/v1/download')),
  ).toHaveLength(1);
  expect(native).toHaveBeenCalledWith(
    id,
    expect.stringMatching(/\.srt$/),
    await fs.realpath(source.path),
  );
  await provider.configure({ enabled: false });
  expect((await service.saved(id))[0]?.text).toContain('안녕하세요');
});
it('rejects SSRF and unsafe redirects before sending secrets or downloading bytes', async () => {
  for (const value of [
    'http://dl.opensubtitles.com/download/a',
    'https://evil.example/download/a',
    'https://www.opensubtitles.com.evil.example/download/a',
    'https://user:secret@www.opensubtitles.com/download/a',
    'https://www.opensubtitles.com:444/download/a',
  ])
    expect(() => allowedSubtitleUrl(value, 'file')).toThrow();
  await configure();
  fetcher.mockResolvedValue(
    new Response('', {
      status: 302,
      headers: { Location: 'https://evil.example/api/v1/subtitles' },
    }),
  );
  await expect(service.search(id, 'movie', 'ko')).rejects.toThrow();
  expect(fetcher).toHaveBeenCalledTimes(1);
});
it('does not retry a quota-consuming download, and refuses stale or forged results', async () => {
  await configure();
  const [candidate] = await service.search(id, 'Movie', 'ko');
  if (!candidate) throw Error('No candidate');
  await expect(service.download(id, randomUUID(), 'browser')).rejects.toThrow();
  fetcher.mockImplementation(async () => json({ message: 'quota' }, 429));
  await expect(service.download(id, candidate.id, 'browser')).rejects.toThrow();
  await expect(service.download(id, candidate.id, 'browser')).rejects.toThrow();
  expect(
    fetcher.mock.calls.filter((call) => requestUrl(call[0]).endsWith('/api/v1/download')),
  ).toHaveLength(1);
});
it('rejects changed videos before network download and keeps cached subtitles bound to their video', async () => {
  await configure();
  const [candidate] = await service.search(id, 'Movie', 'ko');
  if (!candidate) throw Error('No candidate');
  const result = await service.download(id, candidate.id, 'browser');
  await expect(service.apply(otherId, result.subtitle.id, 'browser')).rejects.toThrow();
  await fs.appendFile(source.path, ' changed');
  await expect(service.apply(id, result.subtitle.id, 'native')).rejects.toThrow();
  expect(native).not.toHaveBeenCalled();
});
it('keeps a downloaded subtitle reusable when native application fails without charging again', async () => {
  await configure();
  native.mockRejectedValue(Error('Wrong current media'));
  const [candidate] = await service.search(id, 'Movie', 'ko');
  if (!candidate) throw Error('No candidate');
  const result = await service.download(id, candidate.id, 'native');
  expect(result.nativeApplied).toBe(false);
  expect(result.applyError).toBeTruthy();
  native.mockResolvedValue({});
  expect((await service.apply(id, result.subtitle.id, 'native')).nativeApplied).toBe(true);
  expect(
    fetcher.mock.calls.filter((call) => requestUrl(call[0]).endsWith('/api/v1/download')),
  ).toHaveLength(1);
});
it('normalizes UTF-16/UTF-8 SRT safely and rejects HTML, archives and invalid timing', () => {
  expect(
    normalizeOnlineSrt(Buffer.concat([Buffer.from([255, 254]), Buffer.from(srt, 'utf16le')])),
  ).toContain('안녕하세요');
  for (const data of [
    '<html>error page</html>',
    'PK\x03\x04fake',
    '1\n00:99:00,000 --> 00:00:03,000\nbad',
    '1\n00:00:03,000 --> 00:00:01,000\nbad',
  ])
    expect(() => normalizeOnlineSrt(Buffer.from(data))).toThrow();
  expect(
    invokeSchemas['subtitles:online.download'].safeParse({
      itemId: id,
      candidateId: randomUUID(),
      target: 'native',
      path: 'C:\\secret',
    }).success,
  ).toBe(false);
});
it('rejects results after locking and prevents delayed credential resurrection', async () => {
  let finish: (buffer: Buffer) => void = () => {};
  const encrypt = vi.fn<typeof secrets.encrypt>(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const delayed = new OpenSubtitlesProvider(
    db,
    { ...secrets, encrypt },
    () => {
      if (!allowed) throw Error('AUTH_REQUIRED');
    },
    () => epoch,
    '1.29.0',
    fetcher,
  );
  const pending = delayed.configure({ enabled: true, apiKey: 'private-api-key' });
  await vi.waitFor(() => expect(encrypt).toHaveBeenCalled());
  epoch++;
  finish(Buffer.from('cipher'));
  await expect(pending).rejects.toThrow();
  expect((await delayed.status()).configured).toBe(false);
  delayed.shutdown();
  allowed = false;
  await expect(service.saved(id)).rejects.toThrow();
});

it('does not persist or apply a download if the source changes while waiting for file bytes', async () => {
  await configure();
  const [candidate] = await service.search(id, 'Movie', 'ko');
  if (!candidate) throw Error('No candidate');
  const fallback = fetcher.getMockImplementation();
  let finish: (value: Response) => void = () => {};
  fetcher.mockImplementation((input, init) =>
    requestUrl(input).includes('/download/token')
      ? new Promise((resolve) => {
          finish = resolve;
        })
      : fallback
        ? fallback(input, init)
        : Promise.reject(Error('Missing fixture')),
  );
  const pending = service.download(id, candidate.id, 'native');
  await vi.waitFor(() =>
    expect(fetcher.mock.calls.some((call) => requestUrl(call[0]).includes('/download/token'))).toBe(
      true,
    ),
  );
  await fs.appendFile(source.path, 'changed');
  finish(new Response(srt));
  await expect(pending).rejects.toThrow();
  expect(native).not.toHaveBeenCalled();
  expect(db.prepare('SELECT id FROM online_subtitles').all()).toHaveLength(0);
});
