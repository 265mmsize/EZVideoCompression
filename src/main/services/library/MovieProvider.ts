import { z } from 'zod';
import type { ReadableStreamDefaultReader } from 'node:stream/web';
import type { Db } from '../../database/Database';
import type { NasCredentialPort } from '../NasCredentials';
import { AppError } from '../AppError';
import {
  movieInfoSchema,
  type MovieCandidate,
  type MovieInfo,
  type MovieProviderStatus,
} from '../../../shared/cinema';

const text = z.string().catch('');
const movie = z.object({
  id: z.number().int().positive(),
  title: text,
  original_title: text,
  release_date: text,
  overview: text,
  tagline: text,
  poster_path: z.string().nullable().catch(null),
});
export class MovieProvider {
  private revision = 0;
  private closed = false;
  private requests = new Set<AbortController>();
  constructor(
    private readonly db: Db,
    private readonly secrets: NasCredentialPort | undefined,
    private readonly access: () => void,
    private readonly fetcher: typeof fetch = fetch,
    private readonly epoch: () => number = () => 0,
  ) {}
  status(): MovieProviderStatus {
    this.access();
    return { enabled: this.enabled(), configured: !!this.secret() };
  }
  private enabled(): boolean {
    return (
      (
        this.db
          .prepare("SELECT value_json FROM settings WHERE key='movie-provider-enabled'")
          .get() as { value_json: string } | undefined
      )?.value_json === 'true'
    );
  }
  private secret(): string | null {
    return (
      (
        this.db
          .prepare("SELECT value_json FROM settings WHERE key='movie-provider-secret'")
          .get() as { value_json: string } | undefined
      )?.value_json ?? null
    );
  }
  async configure(enabled: boolean, token?: string): Promise<MovieProviderStatus> {
    this.access();
    const epoch = this.epoch();
    const revision = ++this.revision;
    for (const request of this.requests) request.abort();
    let cipher: string | undefined;
    if (token) {
      if (!this.secrets || !(await this.secrets.available()))
        throw new AppError('INVALID_STATE', 'Windows 암호화 저장소를 사용할 수 없습니다.');
      cipher = (await this.secrets.encrypt(token)).toString('base64');
    }
    this.access();
    if (this.closed || revision !== this.revision || epoch !== this.epoch())
      throw new AppError('INVALID_STATE');
    if (enabled && !cipher && !this.secret())
      throw new AppError('INVALID_REQUEST', 'TMDB API Read Access Token을 입력하세요.');
    if (cipher)
      this.db
        .prepare(
          "INSERT INTO settings(key,value_json) VALUES('movie-provider-secret',?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json",
        )
        .run(cipher);
    this.db
      .prepare(
        "INSERT INTO settings(key,value_json) VALUES('movie-provider-enabled',?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json",
      )
      .run(String(enabled));
    if (!enabled) this.db.prepare("DELETE FROM settings WHERE key='movie-provider-secret'").run();
    return this.status();
  }
  private async bytes(
    url: string,
    headers: Record<string, string>,
    limit: number,
  ): Promise<Buffer> {
    this.access();
    if (this.closed || !this.enabled())
      throw new AppError('INVALID_STATE', '외부 영화 정보 조회를 먼저 허용하세요.');
    if (this.requests.size >= 3)
      throw new AppError('INVALID_STATE', '영화 정보 조회가 진행 중입니다.');
    const revision = this.revision;
    const controller = new AbortController();
    this.requests.add(controller);
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await this.fetcher(url, {
        headers,
        signal: controller.signal,
        redirect: 'error',
      });
      if (!response.ok || !response.body) throw new Error('Provider request failed');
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
            throw new Error('Too large');
          }
          chunks.push(Buffer.from(next.value));
        }
      } finally {
        reader.releaseLock();
      }
      this.access();
      if (revision !== this.revision || !this.enabled()) throw new Error('Cancelled');
      return Buffer.concat(chunks, size);
    } catch {
      throw new AppError(
        'INVALID_STATE',
        '영화 정보를 불러오지 못했습니다. 연결 상태와 TMDB 토큰을 확인하세요.',
      );
    } finally {
      clearTimeout(timer);
      this.requests.delete(controller);
    }
  }
  private async json(route: string): Promise<unknown> {
    this.access();
    if (!this.enabled() || !this.secrets)
      throw new AppError('INVALID_STATE', '외부 영화 정보 조회가 꺼져 있습니다.');
    const revision = this.revision,
      cipher = this.secret();
    if (!cipher) throw new AppError('INVALID_STATE');
    const token = await this.secrets.decrypt(Buffer.from(cipher, 'base64'));
    this.access();
    if (revision !== this.revision || this.closed) throw new AppError('INVALID_STATE');
    try {
      return JSON.parse(
        (
          await this.bytes(
            `https://api.themoviedb.org/3/${route}`,
            { Authorization: `Bearer ${token}`, Accept: 'application/json' },
            2 * 1024 * 1024,
          )
        ).toString('utf8'),
      ) as unknown;
    } catch {
      throw new AppError('INVALID_STATE', 'TMDB 응답을 읽지 못했습니다. 토큰과 연결을 확인하세요.');
    }
  }
  async search(query: string): Promise<MovieCandidate[]> {
    const data = z
      .object({ results: z.array(movie).max(100) })
      .parse(
        await this.json(
          `search/movie?language=ko-KR&include_adult=false&query=${encodeURIComponent(query)}`,
        ),
      );
    return data.results.slice(0, 20).map((v) => ({
      id: v.id,
      title: v.title,
      year: Number(v.release_date.slice(0, 4)) || null,
      overview: v.overview.slice(0, 1000),
    }));
  }
  async details(id: number): Promise<{ info: MovieInfo; poster: Buffer | null }> {
    const schema = movie.extend({
      genres: z.array(z.object({ name: z.string() })),
      credits: z.object({
        cast: z.array(z.object({ name: z.string() })),
        crew: z.array(z.object({ name: z.string(), job: z.string() })),
      }),
    });
    const data = schema.parse(
      await this.json(`movie/${id}?language=ko-KR&append_to_response=credits`),
    );
    const info = movieInfoSchema.parse({
      title: data.title,
      originalTitle: data.original_title,
      year: Number(data.release_date.slice(0, 4)) || null,
      overview: data.overview.slice(0, 12000),
      tagline: data.tagline.slice(0, 500),
      genres: data.genres.slice(0, 20).map((v) => v.name),
      director: data.credits.crew
        .filter((v) => v.job === 'Director')
        .map((v) => v.name)
        .join(', ')
        .slice(0, 300),
      cast: data.credits.cast.slice(0, 30).map((v) => v.name),
      source: 'tmdb',
      tmdbId: data.id,
    });
    let poster: Buffer | null = null;
    if (data.poster_path && /^\/[a-zA-Z0-9]+\.(?:jpg|png|webp)$/.test(data.poster_path))
      poster = await this.bytes(
        `https://image.tmdb.org/t/p/w500${data.poster_path}`,
        {},
        8 * 1024 * 1024,
      );
    return { info, poster };
  }
  shutdown(): void {
    this.closed = true;
    this.revision++;
    for (const request of this.requests) request.abort();
  }
}
