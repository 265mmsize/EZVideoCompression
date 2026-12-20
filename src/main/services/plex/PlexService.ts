import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import type { ReadableStreamDefaultReader } from 'node:stream/web';
import { z } from 'zod';
import type { Db } from '../../database/Database';
import type { NasCredentialPort } from '../NasCredentials';
import type { MediaTokenRegistry } from '../library/MediaTokenRegistry';
import type { PlayerStatus } from '../../../shared/types/domain';
import { AppError } from '../AppError';
import {
  normalizePlexServer,
  plexConfigSchema,
  type PlexConfig,
  type PlexStatus,
  type PlexListRequest,
  type PlexLibrary,
  type PlexItem,
  type PlexPage,
} from '../../../shared/plex';
import { mapPlexFile } from './plexPath';

const secretSchema = plexConfigSchema.extend({
  enabled: z.literal(true),
  token: z.string().min(1).max(16384),
  serverUrl: z.string(),
  mappings: z.array(z.object({ serverPrefix: z.string(), nasId: z.uuid() })).max(8),
});
type Secret = z.infer<typeof secretSchema>;
const number = z.coerce.number().min(0).max(1e12).catch(0);
const text = z.string().max(16000).catch('');
const metaSchema = z.object({
  ratingKey: z.coerce.string().regex(/^\d{1,20}$/),
  type: z.string().max(30),
  title: z.string().min(1).max(1000),
  summary: text,
  guid: text,
  thumb: text,
  parentThumb: text,
  grandparentThumb: text,
  parentTitle: text,
  grandparentTitle: text,
  year: number,
  duration: number,
  viewOffset: number,
  viewCount: number,
  Genre: z
    .array(z.object({ tag: z.string().max(100) }))
    .max(100)
    .optional(),
  Media: z
    .array(
      z.object({
        Part: z
          .array(z.object({ file: z.string().max(4096).optional() }))
          .max(100)
          .optional(),
      }),
    )
    .max(100)
    .optional(),
});
type Meta = z.infer<typeof metaSchema>;
interface Capability {
  meta: Pick<Meta, 'ratingKey' | 'type'>;
  id: string;
  identity: string;
  thumb: string;
}
function identity(meta: Meta): string {
  return createHash('sha256')
    .update(JSON.stringify([meta.type, meta.guid || meta.title]))
    .digest('hex');
}
interface Lease {
  verify: () => void;
  secret: Secret;
}
export interface PlexPlaybackPort {
  begin?: () => import('../PlaybackCoordinator').PlaybackTicket;
  play: (
    nasId: string,
    relative: string,
    positionMs: number,
    verify: () => void,
    ticket?: import('../PlaybackCoordinator').PlaybackTicket,
  ) => Promise<PlayerStatus>;
}

/** Fixed LAN origin and documented PMS endpoints. Renderer never receives authentication headers. */
export class PlexService {
  private closed = false;
  private revision = 0;
  private context = randomUUID();
  private lastEpoch: number;
  private machine = '';
  private readonly libraries = new Set<string>();
  private readonly items = new Map<string, Capability>();
  private readonly itemIds = new Map<string, string>();
  private readonly posters = new Map<string, { file: string; url: string }>();
  private readonly requests = new Set<AbortController>();
  private readonly clientId: string;
  private readonly prepared: Promise<void>;
  constructor(
    private readonly db: Db,
    private readonly secrets:
      Pick<NasCredentialPort, 'available' | 'encrypt' | 'decrypt'> | undefined,
    private readonly tokens: MediaTokenRegistry,
    private readonly directory: string,
    private readonly playback: PlexPlaybackPort,
    private readonly canAccess: () => boolean = () => true,
    private readonly epoch: () => number = () => 0,
    private readonly fetcher: typeof fetch = fetch,
  ) {
    this.lastEpoch = epoch();
    this.prepared = fs
      .mkdir(directory, { recursive: true })
      .then(async () => {
        const previous = await fs.readdir(directory);
        await Promise.all(
          previous
            .filter((name) => /^[a-f0-9-]{36}\.img$/.test(name))
            .map((name) => fs.unlink(path.join(directory, name)).catch(() => {})),
        );
      })
      .catch(() => {});
    const stored = db
      .prepare("SELECT value_json FROM settings WHERE key='plex-client-id'")
      .get() as { value_json: string } | undefined;
    this.clientId =
      stored && z.uuid().safeParse(stored.value_json).success ? stored.value_json : randomUUID();
    db.prepare(
      "INSERT INTO settings(key,value_json) VALUES('plex-client-id',?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json",
    ).run(this.clientId);
  }
  private reset(): void {
    this.revision++;
    this.context = randomUUID();
    this.machine = '';
    this.libraries.clear();
    this.items.clear();
    this.itemIds.clear();
    for (const request of this.requests) request.abort();
    this.tokens.revokePrefix('plex:');
    for (const poster of this.posters.values()) void fs.unlink(poster.file).catch(() => {});
    this.posters.clear();
  }
  private access(): void {
    if (this.closed) throw new AppError('INVALID_STATE');
    if (!this.canAccess()) throw new AppError('AUTH_REQUIRED');
    if (this.lastEpoch !== this.epoch()) {
      this.lastEpoch = this.epoch();
      this.reset();
    }
  }
  private raw(): string | null {
    return (
      (
        this.db.prepare("SELECT value_json FROM settings WHERE key='plex-secret'").get() as
          { value_json: string } | undefined
      )?.value_json ?? null
    );
  }
  private async secret(): Promise<Secret | null> {
    const raw = this.raw();
    if (!raw) return null;
    if (raw.length > 128 * 1024)
      throw new AppError('INVALID_STATE', '보관한 Plex 연결을 읽을 수 없습니다.');
    if (!this.secrets)
      throw new AppError('INVALID_STATE', 'Windows 암호화 저장소를 사용할 수 없습니다.');
    try {
      const value = secretSchema.parse(
        JSON.parse(await this.secrets.decrypt(Buffer.from(raw, 'base64'))),
      );
      value.serverUrl = normalizePlexServer(value.serverUrl);
      return value;
    } catch {
      throw new AppError('INVALID_STATE', '보관한 Plex 연결을 읽을 수 없습니다. 다시 설정하세요.');
    }
  }
  private guard(context?: string): () => void {
    this.access();
    const version = this.revision,
      epoch = this.epoch();
    if (context !== undefined && context !== this.context)
      throw new AppError('INVALID_STATE', 'Plex 연결이 바뀌었습니다. 다시 불러오세요.');
    return () => {
      this.access();
      if (version !== this.revision || epoch !== this.epoch())
        throw new AppError('AUTH_REQUIRED', 'Plex 요청 중 연결 또는 잠금 상태가 바뀌었습니다.');
    };
  }
  private async lease(context: string): Promise<Lease> {
    const verify = this.guard(context),
      secret = await this.secret();
    verify();
    if (!secret) throw new AppError('INVALID_STATE', 'Plex 연결 설정을 먼저 저장하세요.');
    return { verify, secret };
  }
  async status(): Promise<PlexStatus> {
    const verify = this.guard(),
      value = await this.secret();
    verify();
    return {
      enabled: !!value,
      configured: !!value,
      serverUrl: value?.serverUrl ?? '',
      context: this.context,
      mappings: value?.mappings ?? [],
    };
  }
  async configure(input: PlexConfig): Promise<PlexStatus> {
    this.access();
    const request = plexConfigSchema.parse(input);
    this.reset();
    const verify = this.guard();
    if (!request.enabled) {
      this.db.prepare("DELETE FROM settings WHERE key='plex-secret'").run();
      return this.status();
    }
    const previous = await this.secret();
    verify();
    if (!request.serverUrl && !previous?.serverUrl)
      throw new AppError('INVALID_REQUEST', 'Plex 서버 주소를 입력하세요.');
    const serverUrl = normalizePlexServer(request.serverUrl ?? previous?.serverUrl ?? '');
    if (previous && serverUrl !== previous.serverUrl && !request.token)
      throw new AppError(
        'INVALID_REQUEST',
        '다른 서버에 연결할 때는 해당 서버의 토큰을 입력하세요.',
      );
    if (!this.secrets || !(await this.secrets.available()))
      throw new AppError('INVALID_STATE', 'Windows 암호화 저장소를 사용할 수 없습니다.');
    verify();
    const value = secretSchema.safeParse({
      enabled: true,
      serverUrl,
      token: request.token ?? previous?.token,
      mappings: request.mappings ?? (previous?.serverUrl === serverUrl ? previous.mappings : []),
    });
    if (!value.success)
      throw new AppError('INVALID_REQUEST', 'Plex 서버의 X-Plex-Token을 입력하세요.');
    const encrypted = await this.secrets.encrypt(JSON.stringify(value.data));
    verify();
    this.db
      .prepare(
        "INSERT INTO settings(key,value_json) VALUES('plex-secret',?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json",
      )
      .run(encrypted.toString('base64'));
    return this.status();
  }
  private async bytes(
    lease: Lease,
    relative: string,
    limit: number,
    extra: Record<string, string> = {},
  ): Promise<Buffer> {
    lease.verify();
    if (this.requests.size >= 4)
      throw new AppError('INVALID_STATE', 'Plex 응답을 기다리고 있습니다.');
    const url = new URL(relative, lease.secret.serverUrl);
    if (url.origin !== lease.secret.serverUrl) throw new AppError('INVALID_REQUEST');
    const controller = new AbortController();
    this.requests.add(controller);
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await this.fetcher(url.href, {
        redirect: 'error',
        signal: controller.signal,
        headers: {
          Accept: 'application/json',
          'X-Plex-Token': lease.secret.token,
          'X-Plex-Client-Identifier': this.clientId,
          'X-Plex-Product': 'VideoSlim Desktop',
          'X-Plex-Pms-Api-Version': '1.0.0',
          ...extra,
        },
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new AppError(
          'INVALID_STATE',
          [401, 403].includes(response.status)
            ? 'Plex 토큰이 만료되었거나 라이브러리 권한이 없습니다.'
            : 'Plex 서버가 요청을 처리하지 못했습니다.',
        );
      }
      if (!response.body) {
        lease.verify();
        return Buffer.alloc(0);
      }
      const reader = response.body.getReader() as ReadableStreamDefaultReader<Uint8Array>;
      const chunks: Buffer[] = [];
      let length = 0;
      try {
        for (;;) {
          const chunk = await reader.read();
          if (chunk.done) break;
          lease.verify();
          length += chunk.value.length;
          if (length > limit) {
            await reader.cancel();
            throw new AppError('INVALID_STATE', 'Plex 응답이 너무 큽니다.');
          }
          chunks.push(Buffer.from(chunk.value));
        }
      } finally {
        reader.releaseLock();
      }
      lease.verify();
      return Buffer.concat(chunks, length);
    } catch (error) {
      lease.verify();
      if (error instanceof AppError) throw error;
      throw new AppError(
        'INVALID_STATE',
        'Plex 연결에 실패했습니다. 서버 주소·포트·인증서를 확인하세요.',
      );
    } finally {
      clearTimeout(timer);
      this.requests.delete(controller);
    }
  }
  private async json(
    lease: Lease,
    relative: string,
    headers?: Record<string, string>,
  ): Promise<unknown> {
    const bytes = await this.bytes(lease, relative, 4 * 1024 * 1024, headers);
    try {
      return JSON.parse(bytes.toString('utf8')) as unknown;
    } catch {
      throw new AppError('INVALID_STATE', 'Plex 서버의 JSON 응답을 읽을 수 없습니다.');
    }
  }
  private async identity(lease: Lease): Promise<void> {
    const value = z
      .object({
        MediaContainer: z.object({
          machineIdentifier: z.string().min(1).max(256),
          version: z.string().max(100),
        }),
      })
      .parse(await this.json(lease, '/identity')).MediaContainer;
    const version = /^(\d+)\.(\d+)\.(\d+)/.exec(value.version)?.slice(1).map(Number);
    const [major = 0, minor = 0, patch = 0] = version ?? [];
    if (!version || !(major > 1 || (major === 1 && (minor > 41 || (minor === 41 && patch >= 9)))))
      throw new AppError(
        'INVALID_STATE',
        '공식 API를 제공하는 Plex Media Server 1.41.9 이상이 필요합니다.',
      );
    if (this.machine && this.machine !== value.machineIdentifier) {
      this.reset();
      throw new AppError(
        'INVALID_STATE',
        'Plex 서버가 변경되었습니다. 연결 설정을 다시 저장하세요.',
      );
    }
    this.machine = value.machineIdentifier;
  }
  async sections(context: string): Promise<PlexLibrary[]> {
    const lease = await this.lease(context);
    await this.identity(lease);
    const result = z
      .object({
        MediaContainer: z.object({
          Directory: z
            .array(
              z.object({
                key: z.coerce.string().regex(/^\d{1,20}$/),
                title: z.string().max(500),
                type: z.string(),
                Location: z
                  .array(z.object({ path: z.string().max(4096) }))
                  .max(100)
                  .optional(),
              }),
            )
            .max(200)
            .default([]),
        }),
      })
      .parse(await this.json(lease, '/library/sections'));
    lease.verify();
    this.libraries.clear();
    return result.MediaContainer.Directory.filter(
      (v) => v.type === 'movie' || v.type === 'show',
    ).map((v) => {
      this.libraries.add(v.key);
      return {
        id: v.key,
        title: v.title,
        type: v.type as 'movie' | 'show',
        locations: v.Location?.map((l) => l.path) ?? [],
      };
    });
  }
  private capability(id: string): Capability {
    const value = this.items.get(id);
    if (!value) throw new AppError('INVALID_STATE', 'Plex 목록이 만료되었습니다. 다시 불러오세요.');
    this.items.delete(id);
    this.items.set(id, value);
    return value;
  }
  private remember(meta: Meta): PlexItem {
    const previousId = this.itemIds.get(meta.ratingKey);
    const previous = previousId ? this.items.get(previousId) : undefined;
    const fingerprint = identity(meta);
    const id = previous && previous.identity === fingerprint ? previous.id : randomUUID();
    const thumb =
      [meta.thumb, meta.parentThumb, meta.grandparentThumb].find((v) =>
        /^\/library\/metadata\/\d+\/thumb(?:\/\d+)?$/.test(v),
      ) ?? '';
    const item: PlexItem = {
      id,
      type: meta.type as PlexItem['type'],
      title: meta.title,
      summary: meta.summary,
      year: meta.year || null,
      durationMs: Math.floor(meta.duration),
      positionMs: Math.floor(meta.viewOffset),
      watched: meta.viewCount > 0,
      hasPoster: !!thumb,
      parentTitle: meta.grandparentTitle || meta.parentTitle,
      genres: meta.Genre?.map((g) => g.tag) ?? [],
    };
    this.items.delete(id);
    this.items.set(id, {
      meta: { ratingKey: meta.ratingKey, type: meta.type },
      id,
      identity: fingerprint,
      thumb,
    });
    this.itemIds.set(meta.ratingKey, id);
    while (this.items.size > 50000) {
      const first = this.items.keys().next().value;
      if (!first) break;
      const old = this.items.get(first);
      if (old && this.itemIds.get(old.meta.ratingKey) === first)
        this.itemIds.delete(old.meta.ratingKey);
      this.items.delete(first);
    }
    return item;
  }
  async list(request: PlexListRequest): Promise<PlexPage> {
    const lease = await this.lease(request.context);
    let endpoint: string;
    if (request.parentId) {
      const parent = this.capability(request.parentId);
      if (!['show', 'season'].includes(parent.meta.type)) throw new AppError('INVALID_REQUEST');
      endpoint = `/library/metadata/${parent.meta.ratingKey}/children`;
    } else {
      if (!request.libraryId || !this.libraries.has(request.libraryId))
        throw new AppError('INVALID_REQUEST', 'Plex 라이브러리를 먼저 선택하세요.');
      endpoint = `/library/sections/${request.libraryId}/all`;
    }
    const query = new URLSearchParams();
    if (request.search) query.set('title', request.search);
    const raw = z
      .object({
        MediaContainer: z.object({
          Metadata: z.array(metaSchema).max(500).default([]),
          totalSize: number.optional(),
          offset: number.optional(),
          size: number.optional(),
        }),
      })
      .parse(
        await this.json(lease, endpoint + (query.size ? '?' + query.toString() : ''), {
          'X-Plex-Container-Start': String(request.offset),
          'X-Plex-Container-Size': '24',
        }),
      ).MediaContainer;
    lease.verify();
    const offset = raw.offset ?? request.offset;
    if (offset !== request.offset)
      throw new AppError('INVALID_STATE', 'Plex 서버의 페이지 응답을 확인할 수 없습니다.');
    const total = raw.totalSize ?? offset + raw.Metadata.length;
    const items = raw.Metadata.filter((v) =>
      ['movie', 'show', 'season', 'episode', 'clip'].includes(v.type),
    ).map((v) => this.remember(v));
    return {
      items,
      total,
      offset,
      nextOffset:
        raw.Metadata.length && offset + raw.Metadata.length < total
          ? offset + raw.Metadata.length
          : null,
    };
  }
  async poster(context: string, itemId: string): Promise<string | null> {
    const lease = await this.lease(context),
      value = this.capability(itemId);
    if (!value.thumb) return null;
    const key = `plex:${context}:${value.thumb}`;
    const cached = this.posters.get(key);
    if (cached) return cached.url;
    const bytes = await this.bytes(lease, value.thumb, 3 * 1024 * 1024, {
      Accept: 'image/jpeg,image/png,image/webp',
    });
    let mime: string;
    if (bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))) mime = 'image/jpeg';
    else if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])))
      mime = 'image/png';
    else if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP')
      mime = 'image/webp';
    else throw new AppError('INVALID_STATE', 'Plex 포스터 이미지 형식을 확인할 수 없습니다.');
    const file = path.join(this.directory, `${randomUUID()}.img`);
    await this.prepared;
    lease.verify();
    await fs.mkdir(this.directory, { recursive: true });
    await fs.writeFile(file, bytes, { flag: 'wx' });
    try {
      lease.verify();
      const existing = this.posters.get(key);
      if (existing) {
        await fs.unlink(file);
        return existing.url;
      }
      const url = this.tokens.issue(key, file, mime);
      this.posters.set(key, { file, url });
      while (this.posters.size > 100) {
        const first = this.posters.keys().next().value;
        if (!first) break;
        const old = this.posters.get(first);
        this.posters.delete(first);
        this.tokens.revokeKey(first);
        if (old) void fs.unlink(old.file).catch(() => {});
      }
      return url;
    } catch (error) {
      await fs.unlink(file).catch(() => {});
      throw error;
    }
  }
  private async detail(lease: Lease, value: Capability): Promise<Meta> {
    const result = z
      .object({ MediaContainer: z.object({ Metadata: z.array(metaSchema).min(1).max(20) }) })
      .parse(await this.json(lease, `/library/metadata/${value.meta.ratingKey}`));
    const meta = result.MediaContainer.Metadata.find((v) => v.ratingKey === value.meta.ratingKey);
    if (!meta || meta.type !== value.meta.type || identity(meta) !== value.identity)
      throw new AppError('INVALID_STATE', 'Plex 작품이 변경되었습니다. 목록을 새로 불러오세요.');
    return meta;
  }
  async play(context: string, itemId: string, resume: boolean): Promise<PlayerStatus> {
    const ticket = this.playback.begin?.();
    {
      const lease = await this.lease(context),
        value = this.capability(itemId);
      if (!['movie', 'episode', 'clip'].includes(value.meta.type))
        throw new AppError('INVALID_REQUEST');
      await this.identity(lease);
      const meta = await this.detail(lease, value);
      lease.verify();
      const parts = meta.Media?.[0]?.Part;
      if (parts?.length !== 1 || !parts[0]?.file)
        throw new AppError('INVALID_STATE', '단일 파일 버전만 NAS에서 직접 재생할 수 있습니다.');
      const mapped = mapPlexFile(parts[0].file, lease.secret.mappings);
      if (!mapped)
        throw new AppError(
          'INVALID_STATE',
          'Plex 서버 폴더와 등록된 NAS의 경로 연결을 설정하세요.',
        );
      return await this.playback.play(
        mapped.nasId,
        mapped.relative,
        resume ? Math.floor(meta.viewOffset) : 0,
        () => {
          lease.verify();
          ticket?.verify();
        },
        ticket,
      );
    }
  }
  async watched(context: string, itemId: string, watched: boolean): Promise<void> {
    const lease = await this.lease(context),
      value = this.capability(itemId);
    if (!['movie', 'episode', 'clip'].includes(value.meta.type))
      throw new AppError('INVALID_REQUEST');
    await this.identity(lease);
    await this.detail(lease, value);
    lease.verify();
    const query = new URLSearchParams({
      key: value.meta.ratingKey,
      identifier: 'com.plexapp.plugins.library',
    });
    await this.bytes(
      lease,
      `/:/${watched ? 'scrobble' : 'unscrobble'}?${query.toString()}`,
      256 * 1024,
    );
  }
  async shutdown(): Promise<void> {
    this.reset();
    this.closed = true;
    await this.prepared;
  }
}
