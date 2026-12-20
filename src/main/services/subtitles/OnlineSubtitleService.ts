import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import type { Db } from '../../database/Database';
import { AppError } from '../AppError';
import { decodeSubtitle, sniffEncoding } from '../ExternalSubtitleService';
import { readBoundedFile } from '../library/movieSidecar';
import type {
  OnlineSubtitleDocument,
  OnlineSubtitleCandidate,
  OnlineSubtitleApplied,
} from '../../../shared/onlineSubtitles';
import type { OpenSubtitlesProvider } from './OpenSubtitlesProvider';
import { writeSubtitleSidecar } from './SubtitleSidecar';
export interface SubtitleSource {
  path: string;
  size: number;
  mtime: number;
}
interface Candidate {
  view: OnlineSubtitleCandidate;
  source: SubtitleSource;
  fileId: number;
  at: number;
  consumed: boolean;
}
interface Row {
  id: string;
  disk_name: string;
  file_name: string;
  language: string;
  source_size: number;
  source_mtime: number;
}
export function normalizeOnlineSrt(buffer: Buffer): string {
  if (!buffer.length || buffer.length > 2 * 1024 * 1024)
    throw new AppError('INVALID_STATE', '자막 파일이 비었거나 2MiB를 넘습니다.');
  const encoding = sniffEncoding(buffer);
  if (encoding === 'unknown')
    throw new AppError('INVALID_STATE', '자막 문자 인코딩을 읽을 수 없습니다.');
  const text = decodeSubtitle(buffer, encoding)
    .replace(/\r\n?/g, '\n')
    .replace(/^\uFEFF/, '');
  const result: string[] = [];
  for (const block of text.split(/\n{2,}/)) {
    const lines = block.split('\n');
    const index = lines.findIndex((line) => /^\s*\d+:\d{2}:\d{2}[,.]\d{3}\s*-->/.test(line));
    if (index < 0) continue;
    const match =
      /^\s*(\d{1,4}):(\d{2}):(\d{2})[,.](\d{3})\s*-->\s*(\d{1,4}):(\d{2}):(\d{2})[,.](\d{3})\s*$/.exec(
        lines[index] ?? '',
      );
    if (!match) continue;
    const numbers = match.slice(1).map(Number);
    const [h, m, s, ms, eh, em, es, ems] = numbers as [
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
    ];
    if (
      m >= 60 ||
      s >= 60 ||
      em >= 60 ||
      es >= 60 ||
      (eh * 3600 + em * 60 + es) * 1000 + ems <= (h * 3600 + m * 60 + s) * 1000 + ms
    )
      continue;
    const body = lines
      .slice(index + 1)
      .join('\n')
      .replace(/<[^>]*>/g, '')
      .replace(/\{\\[^}]*\}/g, '')
      .replace(/\p{Cc}/gu, (character) =>
        character === '\n' || character === '\t' ? character : '',
      )
      .trim();
    if (!body) continue;
    result.push(
      `${result.length + 1}\n${String(h).padStart(2, '0')}:${match[2]}:${match[3]},${match[4]} --> ${String(eh).padStart(2, '0')}:${match[6]}:${match[7]},${match[8]}\n${body}`,
    );
    if (result.length > 50000) throw new AppError('INVALID_STATE', '자막 항목이 너무 많습니다.');
  }
  if (!result.length)
    throw new AppError(
      'INVALID_STATE',
      '읽을 수 있는 SRT 자막이 아닙니다. HTML·압축 파일은 적용하지 않습니다.',
    );
  const output = result.join('\n\n') + '\n';
  if (Buffer.byteLength(output) > 2 * 1024 * 1024)
    throw new AppError('INVALID_STATE', '변환한 자막이 너무 큽니다.');
  return output;
}
export class OnlineSubtitleService {
  private closed = false;
  private active = 0;
  private downloading = false;
  private readonly candidates = new Map<string, Candidate>();
  private readonly pending = new Set<Promise<unknown>>();
  constructor(
    private readonly db: Db,
    readonly provider: OpenSubtitlesProvider,
    private readonly directory: string,
    private readonly resolve: (id: string) => Promise<SubtitleSource>,
    private readonly nativeApply: (
      id: string,
      file: string,
      expectedPath: string,
    ) => Promise<unknown>,
    private readonly canAccess: () => boolean = () => true,
    private readonly epoch: () => number = () => 0,
  ) {}
  private lease(): () => void {
    if (this.closed) throw new AppError('INVALID_STATE');
    if (!this.canAccess()) throw new AppError('AUTH_REQUIRED');
    const epoch = this.epoch();
    return () => {
      if (this.closed) throw new AppError('INVALID_STATE');
      if (!this.canAccess() || epoch !== this.epoch()) throw new AppError('AUTH_REQUIRED');
    };
  }
  private key(source: SubtitleSource): string {
    return createHash('sha256').update(path.resolve(source.path).toLowerCase()).digest('hex');
  }
  private equal(a: SubtitleSource, b: SubtitleSource): boolean {
    return (
      path.resolve(a.path).toLowerCase() === path.resolve(b.path).toLowerCase() &&
      a.size === b.size &&
      a.mtime === b.mtime
    );
  }
  private async bounded<T>(action: (verify: () => void) => Promise<T>): Promise<T> {
    const lease = this.lease();
    if (this.active >= 3) throw new AppError('INVALID_STATE', '다른 자막 요청을 처리 중입니다.');
    this.active++;
    let expired = false;
    const verify = (): void => {
      lease();
      if (expired) throw new AppError('INVALID_STATE', '자막 요청 시간이 초과되었습니다.');
    };
    const operation = action(verify).finally(() => {
      this.active--;
    });
    this.pending.add(operation);
    void operation.then(
      () => this.pending.delete(operation),
      () => this.pending.delete(operation),
    );
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        operation,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            expired = true;
            reject(
              new AppError(
                'INVALID_STATE',
                '자막 요청 시간이 초과되었습니다. 이미 요청한 다운로드 한도는 사용되었을 수 있습니다.',
              ),
            );
          }, 60000);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  private async source(id: string): Promise<SubtitleSource> {
    const source = await this.resolve(id);
    const canonical = await fs.realpath(source.path).catch(() => {
      throw new AppError('INPUT_MISSING', '영상 파일의 위치를 확인할 수 없습니다.');
    });
    const stat = await fs.stat(canonical).catch(() => {
      throw new AppError(
        'INPUT_MISSING',
        '영상 파일에 접근할 수 없습니다. NAS 연결과 파일 위치를 확인하세요.',
      );
    });
    if (!stat.isFile() || stat.size !== source.size || stat.mtimeMs !== source.mtime)
      throw new AppError('INPUT_CHANGED', '영상이 변경되었습니다. 다시 분석한 뒤 검색하세요.');
    return { ...source, path: canonical };
  }
  search(itemId: string, query: string, language: string): Promise<OnlineSubtitleCandidate[]> {
    return this.bounded(async (verify) => {
      const source = await this.source(itemId);
      verify();
      const data = await this.provider.search(query, language);
      verify();
      const views: OnlineSubtitleCandidate[] = [];
      for (const result of data.data) {
        for (const file of result.attributes.files) {
          const view: OnlineSubtitleCandidate = {
            id: randomUUID(),
            title: (
              result.attributes.feature_details.title ||
              result.attributes.feature_details.movie_name ||
              query
            ).slice(0, 300),
            fileName: path.win32.basename(path.posix.basename(file.file_name)).slice(0, 250),
            language: result.attributes.language,
            release: result.attributes.release.slice(0, 500),
            downloads: result.attributes.download_count,
            hearingImpaired: result.attributes.hearing_impaired,
            fps: result.attributes.fps,
          };
          this.candidates.set(view.id, {
            view,
            source,
            fileId: file.file_id,
            at: Date.now(),
            consumed: false,
          });
          views.push(view);
          if (views.length >= 40) break;
        }
        if (views.length >= 40) break;
      }
      for (const [id, candidate] of this.candidates) {
        if (this.candidates.size > 200 || Date.now() - candidate.at > 15 * 60 * 1000)
          this.candidates.delete(id);
      }
      return views;
    });
  }
  private async document(row: Row): Promise<OnlineSubtitleDocument> {
    if (!/^[a-f0-9-]{36}\.srt$/.test(row.disk_name)) throw new AppError('INVALID_STATE');
    const text = normalizeOnlineSrt(
      await readBoundedFile(path.join(this.directory, row.disk_name), 2 * 1024 * 1024),
    );
    return {
      id: row.id,
      fileName: row.file_name,
      language: row.language,
      format: 'srt',
      text,
      provider: 'OpenSubtitles',
    };
  }
  saved(itemId: string): Promise<OnlineSubtitleDocument[]> {
    return this.bounded(async (verify) => {
      const source = await this.source(itemId);
      verify();
      const rows = this.db
        .prepare(
          'SELECT * FROM online_subtitles WHERE media_key=? AND source_size=? AND source_mtime=? ORDER BY created_at DESC LIMIT 5',
        )
        .all(this.key(source), source.size, source.mtime) as unknown as Row[];
      const docs: OnlineSubtitleDocument[] = [];
      for (const row of rows) {
        try {
          docs.push(await this.document(row));
        } catch {
          /* Missing cache does not break local subtitles. */
        }
        verify();
      }
      return docs;
    });
  }
  apply(
    itemId: string,
    subtitleId: string,
    target: 'browser' | 'native',
  ): Promise<OnlineSubtitleApplied> {
    return this.bounded((verify) => this.applySaved(itemId, subtitleId, target, verify));
  }
  private async applySaved(
    itemId: string,
    subtitleId: string,
    target: 'browser' | 'native',
    verify: () => void,
  ): Promise<OnlineSubtitleApplied> {
    const source = await this.source(itemId);
    verify();
    const row = this.db
      .prepare(
        'SELECT * FROM online_subtitles WHERE id=? AND media_key=? AND source_size=? AND source_mtime=?',
      )
      .get(subtitleId, this.key(source), source.size, source.mtime) as Row | undefined;
    if (!row) throw new AppError('INVALID_REQUEST', '이 영상에 보관한 자막이 아닙니다.');
    const subtitle = await this.document(row);
    verify();
    if (target === 'browser') return { subtitle, nativeApplied: false };
    try {
      await this.nativeApply(itemId, path.join(this.directory, row.disk_name), source.path);
      verify();
      return { subtitle, nativeApplied: true };
    } catch {
      verify();
      return {
        subtitle,
        nativeApplied: false,
        applyError:
          '자막은 보관했지만 현재 재생 영상에 적용하지 못했습니다. 같은 영상을 연 뒤 보관 자막을 다시 적용하세요.',
      };
    }
  }
  download(
    itemId: string,
    candidateId: string,
    target: 'browser' | 'native',
    saveBesideVideo = false,
  ): Promise<OnlineSubtitleApplied> {
    if (this.downloading)
      return Promise.reject(
        new AppError('INVALID_STATE', '다운로드가 진행 중입니다. 중복 요청하지 않았습니다.'),
      );
    this.downloading = true;
    return this.bounded(async (verify) => {
      const candidate = this.candidates.get(candidateId);
      if (!candidate || Date.now() - candidate.at > 15 * 60 * 1000)
        throw new AppError('INVALID_REQUEST', '검색 결과가 만료되었습니다. 다시 검색하세요.');
      const source = await this.source(itemId);
      verify();
      if (!this.equal(source, candidate.source))
        throw new AppError('INVALID_REQUEST', '검색한 영상과 현재 영상이 다릅니다.');
      const cached = this.db
        .prepare(
          'SELECT id FROM online_subtitles WHERE media_key=? AND provider_file_id=? AND source_size=? AND source_mtime=? ORDER BY created_at DESC LIMIT 1',
        )
        .get(this.key(source), candidate.fileId, source.size, source.mtime) as
        { id: string } | undefined;
      if (cached)
        return this.withSidecar(
          itemId,
          await this.applySaved(itemId, cached.id, target, verify),
          saveBesideVideo,
          verify,
        );
      if (candidate.consumed)
        throw new AppError(
          'INVALID_STATE',
          '이미 다운로드 요청한 결과입니다. 한도 중복 사용을 막기 위해 자동 재시도하지 않습니다.',
        );
      candidate.consumed = true;
      const response = await this.provider.download(candidate.fileId);
      verify();
      const current = await this.source(itemId);
      verify();
      if (!this.equal(source, current)) throw new AppError('INPUT_CHANGED');
      const text = normalizeOnlineSrt(response.buffer),
        id = randomUUID(),
        diskName = `${id}.srt`;
      await fs.mkdir(this.directory, { recursive: true });
      await fs.writeFile(path.join(this.directory, diskName), text, { flag: 'wx' });
      verify();
      this.db
        .prepare(
          'INSERT INTO online_subtitles(id,media_key,provider_file_id,source_size,source_mtime,disk_name,file_name,language,created_at) VALUES(?,?,?,?,?,?,?,?,?)',
        )
        .run(
          id,
          this.key(source),
          candidate.fileId,
          source.size,
          source.mtime,
          diskName,
          candidate.view.fileName.replace(/\.[^.]+$/, '') + '.srt',
          candidate.view.language,
          new Date().toISOString(),
        );
      const applied = await this.applySaved(itemId, id, target, verify);
      return this.withSidecar(
        itemId,
        { ...applied, quota: { remaining: response.remaining, resetAt: response.resetAt } },
        saveBesideVideo,
        verify,
      );
    }).finally(() => {
      this.downloading = false;
    });
  }
  saveSidecar(itemId: string, subtitleId: string): Promise<{ fileName: string }> {
    return this.bounded(async (verify) => {
      try {
        return await this.saveSidecarInternal(itemId, subtitleId, verify);
      } catch (error) {
        verify();
        if (error instanceof AppError) throw error;
        throw new AppError(
          'INVALID_STATE',
          '영상 폴더에 자막을 저장하지 못했습니다. 영상 위치·NAS 연결·쓰기 권한을 확인하세요. 보관 자막은 유지됩니다.',
          { cause: error },
        );
      }
    });
  }
  private async saveSidecarInternal(
    itemId: string,
    subtitleId: string,
    verify: () => void,
  ): Promise<{ fileName: string }> {
    const source = await this.source(itemId);
    verify();
    const row = this.db
      .prepare(
        'SELECT * FROM online_subtitles WHERE id=? AND media_key=? AND source_size=? AND source_mtime=?',
      )
      .get(subtitleId, this.key(source), source.size, source.mtime) as Row | undefined;
    if (!row) throw new AppError('INVALID_REQUEST', '이 영상에 보관한 자막이 아닙니다.');
    const document = await this.document(row);
    verify();
    return writeSubtitleSidecar(
      source.path,
      document.text,
      document.language,
      this.directory,
      async () => {
        verify();
        const current = await this.source(itemId);
        verify();
        if (!this.equal(source, current)) throw new AppError('INPUT_CHANGED');
      },
    );
  }
  private async withSidecar(
    itemId: string,
    result: OnlineSubtitleApplied,
    save: boolean,
    verify: () => void,
  ): Promise<OnlineSubtitleApplied> {
    if (!save) return result;
    try {
      const saved = await this.saveSidecarInternal(itemId, result.subtitle.id, verify);
      verify();
      return { ...result, savedFileName: saved.fileName };
    } catch {
      verify();
      return {
        ...result,
        saveError:
          '영상 폴더에 자막을 저장하지 못했습니다. NAS 연결과 쓰기 권한을 확인하세요. 자막은 앱에 보관되어 다시 저장할 수 있습니다.',
      };
    }
  }
  async shutdown(): Promise<void> {
    this.closed = true;
    this.provider.shutdown();
    this.candidates.clear();
    await Promise.allSettled([...this.pending]);
  }
}
