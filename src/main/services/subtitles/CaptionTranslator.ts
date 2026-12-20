import { createHash } from 'node:crypto';
import type { ReadableStreamDefaultReader } from 'node:stream/web';
import { z } from 'zod';
import type { Db } from '../../database/Database';
import type { NasCredentialPort } from '../NasCredentials';
import { AppError } from '../AppError';
import {
  translatorConfigSchema,
  translateCaptionSchema,
  type TranslatorConfig,
  type TranslatorStatus,
  type TranslateCaptionRequest,
} from '../../../shared/translation';

const secretSchema = z
  .object({ apiKey: z.string().min(10).max(512), region: z.string().max(64) })
  .strict();
export class CaptionTranslator {
  private revision = 0;
  private closed = false;
  private readonly requests = new Set<AbortController>();
  private readonly cache = new Map<string, string>();
  private readonly inFlight = new Map<string, Promise<string>>();
  private lastAccessEpoch: number;
  constructor(
    private readonly db: Db,
    private readonly secrets:
      Pick<NasCredentialPort, 'available' | 'encrypt' | 'decrypt'> | undefined,
    private readonly checkItem: (id: string) => void,
    private readonly canAccess: () => boolean = () => true,
    private readonly epoch: () => number = () => 0,
    private readonly fetcher: typeof fetch = fetch,
  ) {
    this.lastAccessEpoch = epoch();
  }
  private access(): void {
    if (this.closed) throw new AppError('INVALID_STATE');
    if (!this.canAccess()) throw new AppError('AUTH_REQUIRED');
    if (this.lastAccessEpoch !== this.epoch()) {
      this.lastAccessEpoch = this.epoch();
      this.cache.clear();
      this.inFlight.clear();
      for (const request of this.requests) request.abort();
    }
  }
  private enabled(): boolean {
    return (
      (
        this.db
          .prepare("SELECT value_json FROM settings WHERE key='caption-google-enabled'")
          .get() as { value_json: string } | undefined
      )?.value_json === 'true'
    );
  }
  private raw(): string | null {
    return (
      (
        this.db
          .prepare("SELECT value_json FROM settings WHERE key='caption-google-secret'")
          .get() as { value_json: string } | undefined
      )?.value_json ?? null
    );
  }
  private lease(enabled = true): () => void {
    this.access();
    if (enabled && !this.enabled())
      throw new AppError('INVALID_STATE', '번역 설정에서 Google Cloud 자막 번역을 허용하세요.');
    const epoch = this.epoch(),
      revision = this.revision;
    return () => {
      this.access();
      if (epoch !== this.epoch() || revision !== this.revision)
        throw new AppError('AUTH_REQUIRED', '번역 중 설정 또는 잠금 상태가 변경되었습니다.');
    };
  }
  async status(): Promise<TranslatorStatus> {
    const verify = this.lease(false),
      raw = this.raw();
    let region = '';
    if (raw && this.secrets) {
      try {
        region = secretSchema.parse(
          JSON.parse(await this.secrets.decrypt(Buffer.from(raw, 'base64'))),
        ).region;
      } catch {
        verify();
        throw new AppError('INVALID_STATE', '보관한 번역 설정을 읽을 수 없습니다.');
      }
    }
    verify();
    return { enabled: this.enabled(), configured: !!raw, region };
  }
  async configure(input: TranslatorConfig): Promise<TranslatorStatus> {
    this.access();
    const request = translatorConfigSchema.parse(input);
    this.revision++;
    this.cache.clear();
    this.inFlight.clear();
    for (const pending of this.requests) pending.abort();
    const verify = this.lease(false);
    if (!request.enabled) {
      this.db
        .prepare(
          "DELETE FROM settings WHERE key IN ('caption-google-enabled','caption-google-secret')",
        )
        .run();
      return { enabled: false, configured: false, region: '' };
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
    const value = secretSchema.parse({
      apiKey: request.apiKey ?? previous?.apiKey,
      region: request.region ?? previous?.region ?? '',
    });
    const encrypted = await this.secrets.encrypt(JSON.stringify(value));
    verify();
    this.db.exec('SAVEPOINT caption_translation_config');
    try {
      this.db
        .prepare(
          "INSERT INTO settings(key,value_json) VALUES('caption-google-secret',?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json",
        )
        .run(encrypted.toString('base64'));
      this.db
        .prepare(
          "INSERT INTO settings(key,value_json) VALUES('caption-google-enabled','true') ON CONFLICT(key) DO UPDATE SET value_json='true'",
        )
        .run();
      this.db.exec('RELEASE caption_translation_config');
    } catch (error) {
      this.db.exec('ROLLBACK TO caption_translation_config;RELEASE caption_translation_config');
      throw error;
    }
    return { enabled: true, configured: true, region: value.region };
  }
  private key(text: string, to: string, from: string): string {
    return createHash('sha256').update(`${from}\0${to}\0${text}`).digest('hex');
  }
  async translate(input: TranslateCaptionRequest): Promise<{ texts: string[] }> {
    const verify = this.lease();
    const request = translateCaptionSchema.parse(input);
    this.checkItem(request.itemId);
    const from = request.from ?? 'auto';
    if (from === request.to) return { texts: [...request.texts] };
    const pending = request.texts.filter(
      (text) => !this.cache.has(this.key(text, request.to, from)),
    );
    const missing = [...new Set(pending)];
    if (missing.length) {
      const fresh = missing.filter((text) => !this.inFlight.has(this.key(text, request.to, from)));
      if (fresh.length) {
        const operation = this.fetchTranslations(fresh, request.to, from, verify);
        fresh.forEach((text, index) => {
          const key = this.key(text, request.to, from);
          const piece = operation.then((values) => {
            const value = values[index];
            if (value === undefined) throw new AppError('INVALID_STATE');
            return value;
          });
          this.inFlight.set(key, piece);
          void piece
            .finally(() => {
              if (this.inFlight.get(key) === piece) this.inFlight.delete(key);
            })
            .catch(() => {});
        });
      }
      await Promise.all(
        missing.map((text) => {
          const pending = this.inFlight.get(this.key(text, request.to, from));
          if (!pending) throw new AppError('INVALID_STATE');
          return pending;
        }),
      );
      verify();
    }
    verify();
    this.checkItem(request.itemId);
    return {
      texts: request.texts.map((text) => {
        const translated = this.cache.get(this.key(text, request.to, from));
        if (translated === undefined)
          throw new AppError('INVALID_STATE', '번역 설정이 변경되었습니다.');
        return translated;
      }),
    };
  }
  private async fetchTranslations(
    texts: string[],
    to: string,
    from: string,
    verify: () => void,
  ): Promise<string[]> {
    if (this.requests.size >= 2)
      throw new AppError('INVALID_STATE', '다른 문장의 번역을 기다리고 있습니다.');
    const controller = new AbortController();
    this.requests.add(controller);
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      const raw = this.raw();
      if (!raw || !this.secrets)
        throw new AppError('INVALID_STATE', 'Google Cloud Translation API 키를 설정하세요.');
      const credentials = secretSchema.parse(
        JSON.parse(await this.secrets.decrypt(Buffer.from(raw, 'base64'))),
      );
      verify();
      const url = new URL('https://translation.googleapis.com/language/translate/v2');
      const language = (value: string): string =>
        value === 'zh-Hans' ? 'zh-CN' : value === 'zh-Hant' ? 'zh-TW' : value;
      const response = await this.fetcher(url.href, {
        method: 'POST',
        redirect: 'error',
        signal: controller.signal,
        headers: {
          'X-Goog-Api-Key': credentials.apiKey,
          'Content-Type': 'application/json; charset=UTF-8',
        },
        body: JSON.stringify({
          q: texts,
          target: language(to),
          format: 'text',
          ...(from !== 'auto' ? { source: language(from) } : {}),
        }),
      });
      if (!response.ok || !response.body) {
        await response.body?.cancel();
        throw new AppError(
          'INVALID_STATE',
          [401, 403].includes(response.status)
            ? 'Google Cloud 키·지역 또는 번역 사용 한도를 확인하세요.'
            : '번역 서버가 요청을 처리하지 못했습니다. 자동 재시도하지 않습니다.',
        );
      }
      const reader = response.body.getReader() as ReadableStreamDefaultReader<Uint8Array>;
      let size = 0;
      const chunks: Buffer[] = [];
      try {
        for (;;) {
          const next = await reader.read();
          if (next.done) break;
          size += next.value.length;
          if (size > 256 * 1024) {
            await reader.cancel();
            throw new AppError('INVALID_STATE', '번역 응답이 너무 큽니다.');
          }
          chunks.push(Buffer.from(next.value));
        }
      } finally {
        reader.releaseLock();
      }
      verify();
      const data = z
        .object({
          data: z.object({
            translations: z.array(z.object({ translatedText: z.string().max(12000) })).max(12),
          }),
        })
        .parse(JSON.parse(Buffer.concat(chunks, size).toString('utf8')));
      if (data.data.translations.length !== texts.length)
        throw new AppError('INVALID_STATE', '번역 응답의 문장 수가 다릅니다.');
      const output = data.data.translations.map((value) => value.translatedText.slice(0, 4000));
      verify();
      for (let index = 0; index < texts.length; index++) {
        const original = texts[index],
          translated = output[index];
        if (original !== undefined && translated !== undefined)
          this.cache.set(this.key(original, to, from), translated);
      }
      while (this.cache.size > 1000) {
        const first = this.cache.keys().next().value;
        if (first !== undefined) this.cache.delete(first);
      }
      return output;
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError(
        'INVALID_STATE',
        '실시간 자막 번역에 실패했습니다. 원문 자막은 계속 표시합니다.',
      );
    } finally {
      clearTimeout(timer);
      this.requests.delete(controller);
    }
  }
  shutdown(): void {
    this.closed = true;
    this.revision++;
    this.cache.clear();
    this.inFlight.clear();
    for (const request of this.requests) request.abort();
  }
}
