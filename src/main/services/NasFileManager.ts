import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import type { Db } from '../database/Database';
import type { NasMoveBatch } from '../platform/nasMove';
import { AppError } from './AppError';
import {
  nasKind,
  nasInternalName,
  validNasManagedPath,
  validNasSegment,
  type NasDirectory,
  type NasFileOperation,
  type NasFileTask,
  type NasTrashItem,
} from '../../shared/nas';

type Access = { registered: string; canonical: string };
type TrashRecord = NasTrashItem & { root: string; stored: string };
type Queued = {
  state: NasFileTask;
  abort: AbortController;
  request: NasFileOperation;
  localSource?: string[];
  localDestination?: string;
};
type PlanEntry = {
  source: string;
  relative: string;
  directory: boolean;
  size: number;
  mtime: number;
  ino: number;
};
const trashKey = 'nas-file-trash-v1';
const MAX_NODES = 100000;
function inside(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}
function fail(message: string): never {
  throw new AppError('INVALID_STATE', message);
}
function check(signal: AbortSignal): void {
  signal.throwIfAborted();
}
function cancelled(signal: AbortSignal): boolean {
  return signal.aborted;
}
async function exists(file: string): Promise<boolean> {
  try {
    await fs.lstat(file);
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw e;
  }
}
function message(error: unknown): string {
  if (error instanceof AppError) return error.detail ?? 'NAS 파일 작업에 실패했습니다.';
  const code = (error as NodeJS.ErrnoException).code;
  return code === 'EEXIST'
    ? '같은 이름의 항목이 있습니다. 덮어쓰지 않았습니다.'
    : code === 'ENOSPC'
      ? '대상 저장 공간이 부족합니다.'
      : code === 'EACCES' || code === 'EPERM'
        ? '공유 폴더의 쓰기 권한 또는 사용 중인 파일을 확인하세요.'
        : 'NAS 파일 작업에 실패했습니다. 연결 상태와 반영된 항목을 확인하세요.';
}

/** The renderer supplies connection IDs and relative names, never absolute write targets. */
export class NasFileManager {
  private readonly jobs = new Map<string, Queued>();
  private readonly queue: Queued[] = [];
  private active: Promise<void> | null = null;
  private closing = false;
  private reads = 0;
  constructor(
    private readonly db: Db,
    private readonly authorize: (id: string) => Promise<string>,
    private readonly move: NasMoveBatch,
    private readonly changed: (task: NasFileTask) => void,
    private readonly canAccess: () => boolean = () => true,
  ) {}
  private access(): void {
    if (!this.canAccess()) throw new AppError('AUTH_REQUIRED');
    if (this.closing) throw new AppError('INVALID_STATE');
  }
  private async root(id: string): Promise<Access> {
    const registered = await this.authorize(id);
    return { registered, canonical: await fs.realpath(registered) };
  }
  private relative(value: string, allowRoot = true): void {
    if (!validNasManagedPath(value, allowRoot))
      throw new AppError('INVALID_REQUEST', '공유 폴더 내부의 올바른 경로를 선택하세요.');
  }
  private async target(root: Access, relative: string, internal = false): Promise<string> {
    if (!internal) this.relative(relative);
    const lexical = path.join(root.canonical, ...relative.split('\\'));
    if (!inside(root.canonical, lexical)) throw new AppError('INVALID_REQUEST');
    const info = await fs.lstat(lexical);
    if (info.isSymbolicLink())
      throw new AppError('INVALID_REQUEST', '링크·정션은 파일 작업에서 지원하지 않습니다.');
    const canonical = await fs.realpath(lexical);
    if (!inside(root.canonical, canonical))
      throw new AppError('INVALID_REQUEST', '등록한 공유 폴더 밖으로 이동할 수 없습니다.');
    return canonical;
  }
  private name(value: string): void {
    if (!validNasSegment(value) || nasInternalName(value))
      throw new AppError('INVALID_REQUEST', '사용할 수 없는 파일/폴더 이름입니다.');
  }
  private async destination(root: Access, parent: string, name: string): Promise<string> {
    this.relative(parent);
    this.name(name);
    const directory = await this.target(root, parent);
    if (!(await fs.lstat(directory)).isDirectory()) throw new AppError('INVALID_REQUEST');
    const target = path.join(directory, name);
    if (await exists(target)) fail('같은 이름의 항목이 있습니다. 덮어쓰지 않았습니다.');
    return target;
  }
  private async readBound<T>(run: () => Promise<T>): Promise<T> {
    this.access();
    if (this.reads >= 4) fail('NAS 응답을 기다리고 있습니다. 잠시 후 다시 시도하세요.');
    this.reads++;
    const operation = run().finally(() => {
      this.reads--;
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        operation,
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new AppError('INVALID_STATE', 'NAS 응답 시간이 초과되었습니다.')),
            15000,
          );
        }),
      ]);
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError('INVALID_STATE', message(error));
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  directory(
    id: string,
    relative: string,
    offset: number,
    foldersOnly = false,
  ): Promise<NasDirectory> {
    return this.readBound(async () => {
      this.relative(relative);
      if (!Number.isSafeInteger(offset) || offset < 0 || offset > 100000)
        throw new AppError('INVALID_REQUEST');
      const root = await this.root(id);
      const current = await this.target(root, relative);
      const directory = await fs.opendir(current);
      const entries: NasDirectory['entries'] = [];
      let visited = 0;
      let more = false;
      for await (const item of directory) {
        if (visited++ < offset) continue;
        if (visited > offset + 500) {
          more = true;
          break;
        }
        if (
          !validNasSegment(item.name) ||
          nasInternalName(item.name) ||
          item.isSymbolicLink() ||
          (!item.isDirectory() && !item.isFile()) ||
          (foldersOnly && !item.isDirectory())
        )
          continue;
        entries.push({
          name: item.name,
          relativePath: relative ? `${relative}\\${item.name}` : item.name,
          kind: item.isDirectory() ? 'folder' : (nasKind(item.name) ?? 'file'),
          sizeBytes: null,
          modifiedMs: null,
        });
      }
      // A bounded number of metadata reads, not one unbounded Promise per directory item.
      let cursor = 0;
      await Promise.all(
        Array.from({ length: Math.min(8, entries.length) }, async () => {
          while (cursor < entries.length) {
            const item = entries[cursor++];
            if (!item) break;
            try {
              const stat = await fs.lstat(path.join(current, item.name));
              if (stat.isSymbolicLink()) continue;
              item.sizeBytes = stat.isFile() ? stat.size : null;
              item.modifiedMs = stat.mtimeMs;
            } catch {
              /* Unavailable metadata must not hide the rest of a folder. */
            }
          }
        }),
      );
      return { entries, nextOffset: more ? offset + 500 : null };
    });
  }
  private snapshot(job: Queued): NasFileTask {
    return structuredClone(job.state);
  }
  externalTarget(id: string, relative: string): Promise<{ path: string; directory: boolean }> {
    return this.readBound(async () => {
      const root = await this.root(id);
      const target = await this.target(root, relative);
      return { path: target, directory: (await fs.stat(target)).isDirectory() };
    });
  }
  clipboardPaths(id: string, paths: string[]): Promise<string> {
    return this.readBound(async () => {
      if (!paths.length || paths.length > 200) throw new AppError('INVALID_REQUEST');
      const root = await this.root(id);
      for (const relative of paths) {
        this.relative(relative);
        await this.target(root, relative);
      }
      return paths
        .map((relative) => (relative ? `${root.registered}\\${relative}` : root.registered))
        .join('\r\n');
    });
  }
  private emit(job: Queued): void {
    this.changed(this.snapshot(job));
  }
  tasks(): NasFileTask[] {
    this.access();
    return [...this.jobs.values()].map((j) => this.snapshot(j));
  }
  start(request: NasFileOperation): NasFileTask {
    return this.enqueue(request);
  }
  upload(id: string, parent: string, files: string[]): NasFileTask {
    if (!files.length || files.length > 200) throw new AppError('INVALID_REQUEST');
    return this.enqueue({ type: 'copy', id, paths: [], destinationId: id, parent }, files);
  }
  download(id: string, paths: string[], directory: string): NasFileTask {
    return this.enqueue(
      { type: 'copy', id, paths, destinationId: id, parent: '' },
      undefined,
      directory,
    );
  }
  private enqueue(
    request: NasFileOperation,
    localSource?: string[],
    localDestination?: string,
  ): NasFileTask {
    this.access();
    if (this.queue.length >= 8) fail('대기 중인 NAS 파일 작업이 많습니다.');
    const job: Queued = {
      request: structuredClone(request),
      localSource,
      localDestination,
      abort: new AbortController(),
      state: {
        id: randomUUID(),
        connectionIds: [
          ...new Set([request.id, ...('destinationId' in request ? [request.destinationId] : [])]),
        ],
        type: localSource ? 'upload' : localDestination ? 'download' : request.type,
        status: 'queued',
        completed: 0,
        total: 0,
        bytes: 0,
        totalBytes: 0,
        current: '',
        error: null,
        createdAt: Date.now(),
      },
    };
    this.jobs.set(job.state.id, job);
    this.queue.push(job);
    for (const [id, value] of this.jobs) {
      if (this.jobs.size <= 24) break;
      if (['done', 'failed', 'cancelled'].includes(value.state.status)) this.jobs.delete(id);
    }
    this.emit(job);
    this.pump();
    return this.snapshot(job);
  }
  cancel(id: string): NasFileTask {
    this.access();
    const job = this.jobs.get(id);
    if (!job) throw new AppError('INVALID_REQUEST');
    if (['queued', 'running', 'cancelling'].includes(job.state.status)) {
      job.abort.abort();
      job.state.status = job.state.status === 'queued' ? 'cancelled' : 'cancelling';
      this.emit(job);
    }
    return this.snapshot(job);
  }
  private pump(): void {
    if (this.active || !this.queue.length) return;
    const job = this.queue.shift();
    if (!job) return;
    this.active = this.execute(job).finally(() => {
      this.active = null;
      this.pump();
    });
  }
  private async execute(job: Queued): Promise<void> {
    if (cancelled(job.abort.signal)) {
      job.state.status = 'cancelled';
      this.emit(job);
      return;
    }
    job.state.status = 'running';
    this.emit(job);
    try {
      await this.run(job);
      check(job.abort.signal);
      job.state.status = 'done';
    } catch (error) {
      job.state.status = job.abort.signal.aborted ? 'cancelled' : 'failed';
      job.state.error = job.abort.signal.aborted
        ? '취소되었습니다. 이미 반영된 항목은 유지됩니다.'
        : message(error);
    }
    this.emit(job);
  }
  private paths(values: string[]): string[] {
    if (!values.length || values.length > 200) throw new AppError('INVALID_REQUEST');
    for (const value of values) this.relative(value, false);
    const unique = [...new Set(values)].sort((a, b) => a.length - b.length);
    return unique.filter(
      (value, index) =>
        !unique
          .slice(0, index)
          .some((parent) => value.toLowerCase().startsWith(parent.toLowerCase() + '\\')),
    );
  }
  private records(): TrashRecord[] {
    const row = this.db.prepare('SELECT value_json FROM settings WHERE key=?').get(trashKey) as
      { value_json: string } | undefined;
    if (!row) return [];
    try {
      const values: unknown = JSON.parse(row.value_json);
      if (!Array.isArray(values)) return [];
      return values
        .filter((v: unknown): v is TrashRecord => {
          if (!v || typeof v !== 'object') return false;
          const r = v as Record<string, unknown>;
          return (
            typeof r.id === 'string' &&
            /^[a-f0-9-]{36}$/.test(r.id) &&
            typeof r.root === 'string' &&
            typeof r.originalPath === 'string' &&
            validNasManagedPath(r.originalPath, false) &&
            typeof r.stored === 'string' &&
            r.stored === `.videoslim-trash\\${r.id}\\${path.win32.basename(r.originalPath)}` &&
            typeof r.deletedAt === 'number'
          );
        })
        .slice(0, 2000);
    } catch {
      return [];
    }
  }
  private writeRecords(records: TrashRecord[]): void {
    this.db
      .prepare(
        'INSERT INTO settings(key,value_json) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json',
      )
      .run(trashKey, JSON.stringify(records));
  }
  trash(id: string): Promise<NasTrashItem[]> {
    return this.readBound(async () => {
      const root = await this.root(id);
      const records = this.records().filter(
        (r) => r.root.toLowerCase() === root.registered.toLowerCase(),
      );
      const result: NasTrashItem[] = [];
      for (const record of records) {
        try {
          await this.target(root, record.stored, true);
          result.push({
            id: record.id,
            originalPath: record.originalPath,
            deletedAt: record.deletedAt,
          });
        } catch {
          /* Pending failed moves do not become phantom deleted files. */
        }
      }
      return result.sort((a, b) => b.deletedAt - a.deletedAt);
    });
  }
  private async run(job: Queued): Promise<void> {
    const request = job.request;
    const signal = job.abort.signal;
    const root = await this.root(request.id);
    check(signal);
    if (request.type === 'mkdir') {
      const target = await this.destination(root, request.parent, request.name);
      check(signal);
      await fs.mkdir(target);
      job.state.total = job.state.completed = 1;
      return;
    }
    if (request.type === 'rename') {
      this.relative(request.path, false);
      const source = await this.target(root, request.path);
      const parent = path.win32.dirname(request.path);
      const target = await this.destination(root, parent === '.' ? '' : parent, request.name);
      check(signal);
      await this.move([{ source, destination: target }]);
      job.state.total = job.state.completed = 1;
      return;
    }
    if (request.type === 'restore') {
      if (!request.trashIds.length || request.trashIds.length > 200)
        throw new AppError('INVALID_REQUEST');
      const selected = this.records().filter(
        (r) =>
          request.trashIds.includes(r.id) && r.root.toLowerCase() === root.registered.toLowerCase(),
      );
      if (selected.length !== new Set(request.trashIds).size) throw new AppError('INVALID_REQUEST');
      job.state.total = selected.length;
      for (const record of selected) {
        check(signal);
        const source = await this.target(root, record.stored, true);
        const parent = path.win32.dirname(record.originalPath);
        const target = await this.destination(
          root,
          parent === '.' ? '' : parent,
          path.win32.basename(record.originalPath),
        );
        await this.move([{ source, destination: target }]);
        this.writeRecords(this.records().filter((r) => r.id !== record.id));
        job.state.completed++;
        job.state.current = record.originalPath;
        this.emit(job);
      }
      return;
    }
    const paths = job.localSource
      ? job.localSource.map((file) => path.basename(file))
      : this.paths(request.paths);
    if (request.type === 'trash') {
      if (this.records().length + paths.length > 2000)
        fail('복구함 기록이 많습니다. 항목을 복원한 뒤 다시 시도하세요.');
      const trash = path.join(root.canonical, '.videoslim-trash');
      await fs.mkdir(trash).catch(async (error: unknown) => {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        await this.target(root, '.videoslim-trash', true);
      });
      job.state.total = paths.length;
      for (const relative of paths) {
        check(signal);
        const source = await this.target(root, relative);
        const id = randomUUID();
        const record: TrashRecord = {
          id,
          root: root.registered,
          originalPath: relative,
          stored: `.videoslim-trash\\${id}\\${path.win32.basename(relative)}`,
          deletedAt: Date.now(),
        };
        await fs.mkdir(path.join(trash, id));
        this.writeRecords([...this.records(), record]);
        await this.move([
          { source, destination: path.join(trash, id, path.win32.basename(relative)) },
        ]);
        job.state.completed++;
        job.state.current = relative;
        this.emit(job);
      }
      return;
    }
    const destination = job.localDestination
      ? { registered: job.localDestination, canonical: await fs.realpath(job.localDestination) }
      : await this.root(request.destinationId);
    const parent = job.localDestination ? '' : request.parent;
    this.relative(parent);
    const destinationDirectory = await this.target(destination, parent);
    const sources = await Promise.all(
      paths.map(async (relative, index) => {
        const local = job.localSource?.[index];
        if (job.localSource && !local) throw new AppError('INVALID_REQUEST');
        const source = local ? await fs.realpath(local) : await this.target(root, relative);
        if (local) {
          if ((await fs.lstat(local)).isSymbolicLink() || !(await fs.stat(source)).isFile())
            fail('업로드할 일반 파일을 선택하세요.');
        }
        const target = await this.destination(destination, parent, path.basename(source));
        if (inside(source, target)) fail('자신의 하위 폴더로 복사하거나 이동할 수 없습니다.');
        return { source, target, name: path.basename(source) };
      }),
    );
    if (new Set(sources.map((v) => v.name.toLowerCase())).size !== sources.length)
      fail('선택한 파일 이름이 중복됩니다. 나누어 작업하세요.');
    job.state.total = sources.length;
    if (request.type === 'move') {
      if (
        root.registered.split('\\').slice(0, 4).join('\\').toLowerCase() !==
        destination.registered.split('\\').slice(0, 4).join('\\').toLowerCase()
      )
        fail('이동은 같은 NAS 공유 폴더 안에서 지원합니다. 다른 공유 폴더에는 복사하세요.');
      check(signal);
      await this.move(sources.map((v) => ({ source: v.source, destination: v.target })));
      job.state.completed = sources.length;
      return;
    }
    const stage = path.join(destinationDirectory, `.videoslim-transfer-${job.state.id}`);
    await fs.mkdir(stage);
    try {
      const plans: PlanEntry[][] = [];
      let nodes = 0;
      for (const selected of sources) {
        const plan: PlanEntry[] = [];
        const queue = [{ source: selected.source, relative: selected.name }];
        while (queue.length) {
          check(signal);
          if (++nodes > MAX_NODES)
            fail('한 작업은 최대 100,000개 항목까지 지원합니다. 나누어 복사하세요.');
          const entry = queue.pop();
          if (!entry) break;
          const stat = await fs.lstat(entry.source);
          if (stat.isSymbolicLink() || (!stat.isFile() && !stat.isDirectory()))
            fail('링크·정션·특수 파일이 포함되어 복사를 중단했습니다.');
          const canonical = await fs.realpath(entry.source);
          if (!inside(selected.source, canonical))
            fail('선택한 폴더 밖의 링크를 복사할 수 없습니다.');
          if (entry.relative.length > 2048) fail('폴더 경로가 너무 깁니다.');
          plan.push({
            ...entry,
            directory: stat.isDirectory(),
            size: stat.size,
            mtime: stat.mtimeMs,
            ino: stat.ino,
          });
          if (stat.isFile()) job.state.totalBytes += stat.size;
          else {
            const dir = await fs.opendir(entry.source);
            for await (const item of dir) {
              check(signal);
              if (nodes + queue.length >= MAX_NODES)
                fail('한 작업은 최대 100,000개 항목까지 지원합니다. 나누어 복사하세요.');
              this.name(item.name);
              queue.push({
                source: path.join(entry.source, item.name),
                relative: path.join(entry.relative, item.name),
              });
            }
          }
        }
        plans.push(plan);
      }
      this.emit(job);
      let emitted = 0;
      for (const plan of plans)
        for (const entry of plan) {
          check(signal);
          job.state.current = entry.relative;
          const target = path.join(stage, entry.relative);
          if (entry.directory) {
            await fs.mkdir(target);
            continue;
          }
          const input = await fs.open(entry.source, constants.O_RDONLY);
          try {
            const before = await input.stat();
            if (
              before.size !== entry.size ||
              before.mtimeMs !== entry.mtime ||
              before.ino !== entry.ino
            )
              fail('원본이 변경되어 복사를 중단했습니다.');
            let copied = 0;
            const meter = new Transform({
              transform: (chunk: Buffer, _encoding, callback) => {
                copied += chunk.length;
                job.state.bytes += chunk.length;
                if (Date.now() - emitted > 200) {
                  emitted = Date.now();
                  this.emit(job);
                }
                callback(null, chunk);
              },
            });
            await pipeline(
              input.createReadStream({ autoClose: false }),
              meter,
              (await fs.open(target, 'wx')).createWriteStream(),
              { signal },
            );
            const after = await input.stat();
            if (copied !== entry.size || after.size !== entry.size || after.mtimeMs !== entry.mtime)
              fail('복사 중 원본이 변경되어 중단했습니다.');
          } finally {
            await input.close();
          }
        }
      for (const selected of sources) {
        check(signal);
        // Publishing complete top-level items is atomic and cannot overwrite an existing target.
        await this.move([
          { source: path.join(stage, selected.name), destination: selected.target },
        ]);
        job.state.completed++;
        job.state.current = selected.name;
        this.emit(job);
      }
    } finally {
      // Only this job's newly created staging directory is removed. Never recursively delete originals.
      if (
        inside(destinationDirectory, stage) &&
        path.basename(stage) === `.videoslim-transfer-${job.state.id}`
      )
        await fs.rm(stage, { recursive: true, force: true }).catch(() => {});
    }
  }
  async shutdown(): Promise<void> {
    this.closing = true;
    for (const job of this.jobs.values()) job.abort.abort();
    while (this.active) await this.active;
  }
}
