import type { ReadableStreamDefaultReader } from 'node:stream/web';
import { z } from 'zod';
import type { Db } from '../../database/Database';
import type { NasCredentialPort } from '../NasCredentials';
import { AppError } from '../AppError';
import {
  onlineSubtitleConfigSchema,
  type OnlineSubtitleConfig,
  type OnlineSubtitleSettings,
} from '../../../shared/onlineSubtitles';

const secretSchema = z
  .object({
    apiKey: z.string().min(5).max(512),
    username: z.string().max(200).default(''),
    password: z.string().max(1024).default(''),
  })
  .strict();
const apiHosts = new Set(['api.opensubtitles.com', 'vip-api.opensubtitles.com']);
const fileHosts = new Set(['www.opensubtitles.com', 'dl.opensubtitles.com', 'opensubtitles.com']);
export function allowedSubtitleUrl(input: string, kind: 'api' | 'file'): URL {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new AppError('INVALID_REQUEST', '허용되지 않은 자막 주소입니다.');
  }
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    url.hash ||
    !(kind === 'api' ? apiHosts : fileHosts).has(url.hostname) ||
    !url.pathname.startsWith(kind === 'api' ? '/api/v1/' : '/download/')
  )
    throw new AppError('INVALID_REQUEST', '허용되지 않은 자막 주소입니다.');
  return url;
}
export const providerSearchSchema = z.object({
  data: z
    .array(
      z.object({
        attributes: z.object({
          language: z.string().max(30),
          release: z.string().max(1000).catch(''),
          download_count: z.number().nonnegative().catch(0),
          hearing_impaired: z.boolean().catch(false),
          fps: z.number().positive().nullable().catch(null),
          feature_details: z
            .object({
              title: z.string().max(500).catch(''),
              movie_name: z.string().max(500).catch(''),
            })
            .catch({ title: '', movie_name: '' }),
          files: z
            .array(
              z.object({ file_id: z.number().int().positive(), file_name: z.string().max(1000) }),
            )
            .max(100),
        }),
      }),
    )
    .max(100),
});
export class OpenSubtitlesProvider {
  private generation = 0;
  private closed = false;
  private readonly requests = new Set<AbortController>();
  private session: { token: string; host: string; at: number } | null = null;
  private loginPending: Promise<void> | null = null;
  constructor(
    private readonly db: Db,
    private readonly secrets:
      Pick<NasCredentialPort, 'available' | 'encrypt' | 'decrypt'> | undefined,
    private readonly access: () => void,
    private readonly epoch: () => number,
    private readonly version: string,
    private readonly fetcher: typeof fetch = fetch,
  ) {}
  private raw(): string | null {
    return (
      (
        this.db
          .prepare("SELECT value_json FROM settings WHERE key='online-subtitles-secret'")
          .get() as { value_json: string } | undefined
      )?.value_json ?? null
    );
  }
  private enabled(): boolean {
    return (
      (
        this.db
          .prepare("SELECT value_json FROM settings WHERE key='online-subtitles-enabled'")
          .get() as { value_json: string } | undefined
      )?.value_json === 'true'
    );
  }
  private saveBesideVideo(): boolean {
    return (
      this.db.prepare("SELECT value_json FROM settings WHERE key='online-subtitles-sidecar'").get()
        ?.value_json !== 'false'
    );
  }
  private useAccount(): boolean {
    return (
      this.db
        .prepare("SELECT value_json FROM settings WHERE key='online-subtitles-use-account'")
        .get()?.value_json !== 'false'
    );
  }
  private lease(enabled = true): () => void {
    this.access();
    if (this.closed || (enabled && !this.enabled()))
      throw new AppError('INVALID_STATE', '자막 검색 설정에서 OpenSubtitles 조회를 허용하세요.');
    const generation = this.generation,
      epoch = this.epoch();
    return () => {
      this.access();
      if (this.closed || generation !== this.generation || epoch !== this.epoch())
        throw new AppError('AUTH_REQUIRED', '요청 중 설정이나 잠금 상태가 변경되었습니다.');
    };
  }
  async status(): Promise<OnlineSubtitleSettings> {
    const verify = this.lease(false);
    const raw = this.raw();
    let username = '';
    if (raw && this.secrets) {
      try {
        username = secretSchema.parse(
          JSON.parse(await this.secrets.decrypt(Buffer.from(raw, 'base64'))),
        ).username;
      } catch {
        verify();
        throw new AppError(
          'INVALID_STATE',
          '보관한 자막 계정을 읽을 수 없습니다. 조회를 끄고 다시 설정하세요.',
        );
      }
    }
    verify();
    return {
      enabled: this.enabled(),
      configured: !!raw,
      username,
      saveBesideVideo: this.saveBesideVideo(),
      useAccount: this.useAccount(),
    };
  }
  async configure(input: OnlineSubtitleConfig): Promise<OnlineSubtitleSettings> {
    this.access();
    const request = onlineSubtitleConfigSchema.parse(input);
    this.generation++;
    this.session = null;
    for (const request of this.requests) request.abort();
    const verify = this.lease(false);
    if (!request.enabled) {
      if (request.useAccount !== undefined)
        this.db
          .prepare(
            "INSERT INTO settings(key,value_json) VALUES('online-subtitles-use-account',?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json",
          )
          .run(String(request.useAccount));
      this.db
        .prepare(
          "DELETE FROM settings WHERE key IN ('online-subtitles-secret','online-subtitles-enabled')",
        )
        .run();
      if (request.saveBesideVideo !== undefined)
        this.db
          .prepare(
            "INSERT INTO settings(key,value_json) VALUES('online-subtitles-sidecar',?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json",
          )
          .run(String(request.saveBesideVideo));
      return {
        enabled: false,
        configured: false,
        username: '',
        saveBesideVideo: this.saveBesideVideo(),
        useAccount: this.useAccount(),
      };
    }
    if (!this.secrets || !(await this.secrets.available()))
      throw new AppError('INVALID_STATE', 'Windows 암호화 저장소를 사용할 수 없습니다.');
    verify();
    let previous: z.infer<typeof secretSchema> | undefined;
    const raw = this.raw();
    if (raw)
      previous = secretSchema.parse(
        JSON.parse(await this.secrets.decrypt(Buffer.from(raw, 'base64'))),
      );
    verify();
    const apiKey = request.apiKey ?? previous?.apiKey;
    const username = request.username ?? previous?.username ?? '';
    const password = request.password ?? previous?.password ?? '';
    if (!apiKey) throw new AppError('INVALID_REQUEST', 'OpenSubtitles API 키를 입력하세요.');
    if (
      !!username !== !!password ||
      (request.username && request.username !== previous?.username && !request.password)
    )
      throw new AppError(
        'INVALID_REQUEST',
        '계정을 사용하려면 아이디와 비밀번호를 함께 입력하세요.',
      );
    const cipher = await this.secrets.encrypt(
      JSON.stringify(secretSchema.parse({ apiKey, username, password })),
    );
    verify();
    this.db.exec('SAVEPOINT online_subtitle_config');
    try {
      this.db
        .prepare(
          "INSERT INTO settings(key,value_json) VALUES('online-subtitles-secret',?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json",
        )
        .run(cipher.toString('base64'));
      this.db
        .prepare(
          "INSERT INTO settings(key,value_json) VALUES('online-subtitles-enabled','true') ON CONFLICT(key) DO UPDATE SET value_json='true'",
        )
        .run();
      if (request.saveBesideVideo !== undefined)
        this.db
          .prepare(
            "INSERT INTO settings(key,value_json) VALUES('online-subtitles-sidecar',?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json",
          )
          .run(String(request.saveBesideVideo));
      if (request.useAccount !== undefined)
        this.db
          .prepare(
            "INSERT INTO settings(key,value_json) VALUES('online-subtitles-use-account',?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json",
          )
          .run(String(request.useAccount));
      this.db.exec('RELEASE online_subtitle_config');
    } catch (error) {
      this.db.exec('ROLLBACK TO online_subtitle_config; RELEASE online_subtitle_config');
      throw error;
    }
    return {
      enabled: true,
      configured: true,
      username,
      saveBesideVideo: this.saveBesideVideo(),
      useAccount: this.useAccount(),
    };
  }
  private async credentials(): Promise<z.infer<typeof secretSchema>> {
    const verify = this.lease();
    const raw = this.raw();
    if (!raw || !this.secrets)
      throw new AppError('INVALID_STATE', 'OpenSubtitles API 키를 설정하세요.');
    let result: z.infer<typeof secretSchema>;
    try {
      result = secretSchema.parse(
        JSON.parse(await this.secrets.decrypt(Buffer.from(raw, 'base64'))),
      );
    } catch {
      throw new AppError('INVALID_STATE', '보관한 자막 검색 설정을 읽을 수 없습니다.');
    }
    verify();
    return result;
  }
  private async bytes(
    input: string,
    kind: 'api' | 'file',
    method: 'GET' | 'POST',
    headers: Record<string, string>,
    body?: string,
  ): Promise<Buffer> {
    const verify = this.lease();
    if (this.requests.size >= 3)
      throw new AppError('INVALID_STATE', '다른 자막 요청을 기다리고 있습니다.');
    const controller = new AbortController();
    this.requests.add(controller);
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      let url = allowedSubtitleUrl(input, kind);
      for (let hop = 0; hop <= 3; hop++) {
        verify();
        const response = await this.fetcher(url.href, {
          method,
          headers,
          body,
          redirect: 'manual',
          signal: controller.signal,
        });
        if (response.status >= 300 && response.status < 400) {
          await response.body?.cancel();
          if (method !== 'GET' || hop === 3)
            throw new AppError(
              'INVALID_STATE',
              '자막 제공 사이트가 요청을 이동했습니다. 자동 재시도하지 않았습니다.',
            );
          const location = response.headers.get('location');
          if (!location) throw new AppError('INVALID_STATE');
          url = allowedSubtitleUrl(new URL(location, url).href, kind);
          continue;
        }
        if (!response.ok) {
          await response.body?.cancel();
          if (url.pathname === '/api/v1/login') {
            this.session = null;
            throw new AppError(
              'INVALID_STATE',
              `OpenSubtitles 계정 로그인 요청이 거부되었습니다(HTTP ${response.status}). 저장된 아이디·비밀번호는 변경하지 않았습니다. 설정의 '다운로드 시 계정 로그인 사용'을 끄면 보관 정보 삭제 없이 API 키만 사용할 수 있습니다.`,
            );
          }
          if (response.status === 401) {
            this.session = null;
            throw new AppError(
              'INVALID_STATE',
              url.pathname === '/api/v1/subtitles'
                ? 'OpenSubtitles 검색 인증이 거부되었습니다(HTTP 401). API 키를 확인하세요.'
                : 'OpenSubtitles 다운로드 인증이 거부되었습니다(HTTP 401). API 키와 계정 로그인 사용 설정을 확인하세요. 다운로드를 자동 재시도하지 않았습니다.',
            );
          }
          if ([406, 429].includes(response.status))
            throw new AppError(
              'INVALID_STATE',
              '자막 다운로드 한도 또는 요청 한도에 도달했습니다. 나중에 다시 시도하세요.',
            );
          throw new AppError(
            'INVALID_STATE',
            `OpenSubtitles ${kind === 'file' ? '자막 파일 수신' : url.pathname === '/api/v1/subtitles' ? '자막 검색' : '자막 다운로드'} 요청이 거부되었습니다(HTTP ${response.status}). 자동 재시도하지 않았습니다.`,
          );
        }
        if (!response.body) throw new AppError('INVALID_STATE', '빈 자막 응답입니다.');
        const limit = kind === 'file' ? 2 * 1024 * 1024 : 2 * 1024 * 1024;
        if (Number(response.headers.get('content-length')) > limit) {
          await response.body.cancel();
          throw new AppError('INVALID_STATE', '자막 응답이 너무 큽니다.');
        }
        const reader = response.body.getReader() as ReadableStreamDefaultReader<Uint8Array>;
        const chunks: Buffer[] = [];
        let size = 0;
        try {
          for (;;) {
            const next = await reader.read();
            if (next.done) break;
            size += next.value.length;
            if (size > limit) {
              await reader.cancel();
              throw new AppError('INVALID_STATE', '자막 응답이 너무 큽니다.');
            }
            chunks.push(Buffer.from(next.value));
          }
        } finally {
          reader.releaseLock();
        }
        verify();
        return Buffer.concat(chunks, size);
      }
      throw new AppError('INVALID_STATE');
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError(
        'INVALID_STATE',
        '자막 서버 연결에 실패했습니다. 다운로드 요청은 자동 재시도하지 않습니다.',
      );
    } finally {
      clearTimeout(timer);
      this.requests.delete(controller);
    }
  }
  private headers(apiKey: string, token?: string): Record<string, string> {
    return {
      'Api-Key': apiKey,
      'User-Agent': `VideoSlim Desktop v${this.version}`,
      Accept: 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    };
  }
  private decode(buffer: Buffer): unknown {
    try {
      return JSON.parse(buffer.toString('utf8')) as unknown;
    } catch {
      throw new AppError('INVALID_STATE', '자막 사이트의 응답 형식을 읽을 수 없습니다.');
    }
  }
  private async authenticated(): Promise<{ apiKey: string; token?: string; host: string }> {
    const verify = this.lease(),
      creds = await this.credentials();
    verify();
    if (!this.useAccount() || !creds.username)
      return { apiKey: creds.apiKey, host: 'api.opensubtitles.com' };
    if (!this.session || Date.now() - this.session.at > 50 * 60 * 1000) {
      if (!this.loginPending) {
        const run = async (): Promise<void> => {
          const result = z
            .object({
              token: z.string().min(1).max(8192),
              base_url: z.string().catch('api.opensubtitles.com'),
            })
            .parse(
              this.decode(
                await this.bytes(
                  'https://api.opensubtitles.com/api/v1/login',
                  'api',
                  'POST',
                  { ...this.headers(creds.apiKey), 'Content-Type': 'application/json' },
                  JSON.stringify({ username: creds.username, password: creds.password }),
                ),
              ),
            );
          verify();
          if (!apiHosts.has(result.base_url))
            throw new AppError('INVALID_STATE', '허용되지 않은 자막 로그인 서버입니다.');
          this.session = { token: result.token, host: result.base_url, at: Date.now() };
        };
        this.loginPending = run().finally(() => {
          this.loginPending = null;
        });
      }
      await this.loginPending;
    }
    verify();
    if (!this.session) throw new AppError('INVALID_STATE');
    return { apiKey: creds.apiKey, token: this.session.token, host: this.session.host };
  }
  async search(query: string, language: string): Promise<z.infer<typeof providerSearchSchema>> {
    const verify = this.lease();
    // Search needs only the API key; optional account authentication belongs to download.
    const { apiKey } = await this.credentials();
    verify();
    const params = new URLSearchParams({ languages: language, query });
    params.sort();
    const buffer = await this.bytes(
      `https://api.opensubtitles.com/api/v1/subtitles?${params.toString()}`,
      'api',
      'GET',
      this.headers(apiKey),
    );
    verify();
    return providerSearchSchema.parse(this.decode(buffer));
  }
  async download(
    fileId: number,
  ): Promise<{ buffer: Buffer; remaining: number | null; resetAt: string | null }> {
    const verify = this.lease();
    const auth = await this.authenticated();
    verify();
    const data = z
      .object({
        link: z.string().max(16000),
        remaining: z.number().nonnegative().nullable().catch(null),
        reset_time_utc: z.string().max(100).nullable().catch(null),
      })
      .parse(
        this.decode(
          await this.bytes(
            `https://${auth.host}/api/v1/download`,
            'api',
            'POST',
            { ...this.headers(auth.apiKey, auth.token), 'Content-Type': 'application/json' },
            JSON.stringify({ file_id: fileId, sub_format: 'srt' }),
          ),
        ),
      );
    verify();
    const buffer = await this.bytes(data.link, 'file', 'GET', {
      'User-Agent': `VideoSlim Desktop v${this.version}`,
    });
    verify();
    return { buffer, remaining: data.remaining, resetAt: data.reset_time_utc };
  }
  shutdown(): void {
    this.closed = true;
    this.generation++;
    this.session = null;
    for (const request of this.requests) request.abort();
  }
}
