import { z } from 'zod';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { BrowserWindow, clipboard, ClipboardItem, nativeImage } from 'electron';
import {
  captureSettingsSchema,
  type CaptureCommand,
  type CaptureEntry,
  type CaptureSettings,
  type CaptureWorkspace,
} from '../../../shared/capture';
import { imageEditOpsSchema } from '../../../shared/schemas/ipc.schemas';
import type { CaptureResult } from '../../../shared/types/domain';
import { AppError } from '../AppError';
import { DEFAULT_OPS, type ImageEditService } from './ImageEditService';
import { localImageOcr, localImageFaces } from './WindowsImageTools';

interface WorkspaceDeps {
  dir: string;
  images: ImageEditService;
  canAccess: () => boolean;
  epoch: () => number;
  pickFolder: () => Promise<string | null>;
  shortcut: (settings: CaptureSettings) => boolean;
}
type StoredEntry = Omit<CaptureEntry, 'thumbnailDataUrl'> & { thumbnailDataUrl?: string };
/** Own capture files only. User originals and exported copies are never pruned. */
export class CaptureWorkspaceService {
  private entries: StoredEntry[] = [];
  private settings: CaptureSettings = captureSettingsSchema.parse({});
  private controller: AbortController | null = null;
  private printWindow: BrowserWindow | null = null;
  constructor(private readonly deps: WorkspaceDeps) {
    fs.mkdirSync(this.rawDir, { recursive: true });
    try {
      if (fs.statSync(this.statePath).size > 8_000_000)
        throw new Error('capture metadata too large');
      const raw = JSON.parse(fs.readFileSync(this.statePath, 'utf8')) as {
        settings?: unknown;
        entries?: unknown[];
      };
      this.settings = captureSettingsSchema.parse(raw.settings);
      for (const row of (raw.entries ?? []).slice(0, 100)) {
        const e = row as StoredEntry;
        if (
          !/^[\da-f-]{36}$/i.test(e.id) ||
          !this.owns(e.path) ||
          !fs.existsSync(e.path) ||
          !Number.isFinite(e.width) ||
          !Number.isFinite(e.height) ||
          e.width < 1 ||
          e.height < 1 ||
          e.width * e.height > 32_000_000 ||
          !Number.isFinite(Date.parse(e.createdAt))
        )
          continue;
        this.entries.push({
          ...e,
          thumbnailDataUrl:
            typeof e.thumbnailDataUrl === 'string' &&
            e.thumbnailDataUrl.length < 100_000 &&
            e.thumbnailDataUrl.startsWith('data:image/png;base64,')
              ? e.thumbnailDataUrl
              : undefined,
          pinned: z.boolean().catch(false).parse(e.pinned),
          saved: z.boolean().catch(false).parse(e.saved),
          ops: e.ops ? imageEditOpsSchema.parse(e.ops) : undefined,
        });
      }
      let pins = 0;
      this.entries.forEach((e) => {
        if (e.pinned && ++pins > 5) e.pinned = false;
      });
    } catch {
      // Preserve damaged metadata and raw captures for recovery.
      if (fs.existsSync(this.statePath))
        fs.copyFileSync(
          this.statePath,
          path.join(this.deps.dir, `workspace-corrupt-${randomUUID()}.json`),
          fs.constants.COPYFILE_EXCL,
        );
    }
    this.prune();
    // Unknown raw captures are retained for manual recovery after a crash or damaged metadata.
    for (const name of fs.readdirSync(this.deps.dir))
      if (/^output-[\da-f-]{36}\.png$/i.test(name))
        fs.rmSync(path.join(this.deps.dir, name), { force: true });
  }
  get rawDir(): string {
    return path.join(this.deps.dir, 'raw');
  }
  get preferences(): CaptureSettings {
    return structuredClone(this.settings);
  }
  private get statePath(): string {
    return path.join(this.deps.dir, 'workspace.json');
  }
  private owns(file: string): boolean {
    return (
      path.dirname(path.resolve(file)) === path.resolve(this.rawDir) &&
      /^capture-[\da-f-]{36}\.png$/i.test(path.basename(file))
    );
  }
  cancel(): void {
    this.controller?.abort();
    if (this.printWindow && !this.printWindow.isDestroyed()) this.printWindow.destroy();
    this.printWindow = null;
  }
  private persist(): void {
    const tmp = path.join(this.deps.dir, 'workspace.tmp');
    fs.writeFileSync(
      tmp,
      JSON.stringify({ version: 1, settings: this.settings, entries: this.entries }),
    );
    fs.renameSync(tmp, this.statePath);
  }
  private prune(): void {
    const cutoff = Date.now() - this.settings.retentionDays * 86400_000;
    const pinned = this.entries.filter((e) => e.pinned && fs.existsSync(e.path));
    let bytes = pinned.reduce((n, e) => n + fs.statSync(e.path).size, 0),
      normal = 0;
    this.entries = this.entries.filter((e) => {
      const size = fs.existsSync(e.path) ? fs.statSync(e.path).size : 0;
      const keep =
        !!size &&
        (e.pinned ||
          (normal < Math.min(this.settings.limit, 50 - pinned.length) &&
            Date.parse(e.createdAt) > cutoff &&
            bytes + size < 1_073_741_824));
      if (keep && !e.pinned) {
        bytes += size;
        normal++;
      }
      if (!keep && this.owns(e.path)) fs.rmSync(e.path, { force: true });
      return keep;
    });
    this.persist();
  }
  async add(result: CaptureResult): Promise<void> {
    if (!this.deps.canAccess()) throw new AppError('AUTH_REQUIRED');
    const file = this.owns(result.path)
      ? result.path
      : path.join(this.rawDir, `capture-${randomUUID()}.png`);
    if (file !== result.path) fs.copyFileSync(result.path, file, fs.constants.COPYFILE_EXCL);
    result.path = file;
    this.entries.unshift({
      id: randomUUID(),
      ...result,
      thumbnailDataUrl: nativeImage
        .createFromPath(file)
        .resize({ width: 160, height: 100, quality: 'good' })
        .toDataURL(),
      createdAt: new Date().toISOString(),
      pinned: false,
      saved: false,
    });
    this.prune();
    if (this.settings.autoClipboard)
      await clipboard.write([
        new ClipboardItem({
          'image/png': new Blob([new Uint8Array(fs.readFileSync(file))], { type: 'image/png' }),
        }),
      ]);
    const latest = this.entries[0];
    if (this.settings.autoSave && this.settings.outputDir && latest)
      await this.command({ action: 'save', ids: [latest.id] });
  }
  private snapshot(extra: Partial<CaptureWorkspace> = {}): CaptureWorkspace {
    return {
      settings: this.preferences,
      entries: this.entries.map((e) => ({
        ...e,
        thumbnailDataUrl:
          e.thumbnailDataUrl ??
          (fs.existsSync(e.path)
            ? nativeImage
                .createFromPath(e.path)
                .resize({ width: 160, height: 100, quality: 'good' })
                .toDataURL()
            : ''),
      })),
      ...extra,
    };
  }
  async command(command: CaptureCommand): Promise<CaptureWorkspace> {
    if (!this.deps.canAccess()) throw new AppError('AUTH_REQUIRED');
    const epoch = this.deps.epoch();
    const check = () => {
      if (!this.deps.canAccess() || epoch !== this.deps.epoch())
        throw new AppError('AUTH_REQUIRED');
    };
    if (command.action === 'cancel') {
      this.cancel();
      return this.snapshot();
    }
    if (command.action === 'list') return this.snapshot();
    if (command.action === 'settings') {
      this.settings = captureSettingsSchema.parse(command.settings);
      this.prune();
      return this.snapshot({ shortcutActive: this.deps.shortcut(this.settings) });
    }
    if (command.action === 'pickFolder') {
      const dir = await this.deps.pickFolder();
      check();
      if (dir) {
        this.settings.outputDir = dir;
        this.persist();
      }
      return this.snapshot();
    }
    if (command.action === 'pin') {
      const row = this.entries.find((e) => e.id === command.id);
      if (!row) throw new AppError('INVALID_REQUEST');
      if (command.pinned && !row.pinned && this.entries.filter((e) => e.pinned).length >= 5)
        throw new AppError('INVALID_REQUEST', '고정은 최대 5개입니다.');
      row.pinned = command.pinned;
      this.persist();
      return this.snapshot();
    }
    if (command.action === 'edit') {
      const row = this.entries.find((e) => e.path === command.path);
      if (row) {
        row.ops = imageEditOpsSchema.parse(command.ops);
        row.saved = command.saved === true;
        this.persist();
      }
      return this.snapshot();
    }
    if (command.action === 'remove') {
      const ids = new Set(command.ids);
      this.entries = this.entries.filter((e) => {
        if (!ids.has(e.id)) return true;
        if (this.owns(e.path)) fs.rmSync(e.path, { force: true });
        return false;
      });
      this.persist();
      return this.snapshot();
    }
    if (this.controller)
      throw new AppError('INVALID_STATE', '진행 중인 이미지 작업을 완료하거나 취소하세요.');
    const controller = new AbortController();
    this.controller = controller;
    const outputs: string[] = [];
    const checkWork = () => {
      check();
      if (controller.signal.aborted) throw new AppError('CANCELLED');
    };
    const transient: string[] = [];
    try {
      if (command.action === 'save') {
        let dir = this.settings.outputDir;
        if (!dir) {
          dir = (await this.deps.pickFolder()) ?? '';
          checkWork();
        }
        if (!dir) return this.snapshot();
        for (const row of this.entries.filter((e) => command.ids.includes(e.id))) {
          checkWork();
          const operations = row.ops ?? DEFAULT_OPS,
            revision = JSON.stringify(operations);
          const result = await this.deps.images.exportImage(
            {
              path: row.path,
              ops: operations,
              format: this.settings.format,
              quality: this.settings.quality,
              target: {
                kind: 'path',
                path: path.join(
                  dir,
                  `${this.settings.namePrefix} ${row.createdAt.replace(/[:.]/g, '-')}.${this.settings.format === 'jpeg' ? 'jpg' : this.settings.format}`,
                ),
              },
            },
            { signal: controller.signal },
          );
          checkWork();
          outputs.push(result.outputPath);
          if (JSON.stringify(row.ops ?? DEFAULT_OPS) === revision) row.saved = true;
          this.persist();
        }
        return this.snapshot({ outputs });
      }
      const items =
        command.action === 'print'
          ? this.entries
              .filter((e) => command.ids.includes(e.id))
              .map((e) => ({ path: e.path, ops: e.ops ?? DEFAULT_OPS }))
          : [command];
      const pictures: string[] = [];
      let pixels = 0,
        encodedBytes = 0;
      for (const item of items) {
        checkWork();
        const rendered = await this.deps.images.exportImage(
          {
            path: item.path,
            ops: command.action === 'faces' ? DEFAULT_OPS : item.ops,
            format: 'png',
            quality: 100,
            target: { kind: 'path', path: path.join(this.deps.dir, `output-${randomUUID()}.png`) },
          },
          { signal: controller.signal, index: false },
        );
        transient.push(rendered.outputPath);
        pixels += rendered.width * rendered.height;
        encodedBytes += rendered.sizeBytes;
        if (pixels > 64_000_000 || encodedBytes > 64_000_000)
          throw new AppError(
            'INVALID_REQUEST',
            '한 번에 처리하는 이미지 용량이 큽니다. 선택 개수나 크기를 줄이세요.',
          );
        checkWork();
        pictures.push(rendered.outputPath);
      }
      const first = pictures[0];
      if (!first) return this.snapshot();
      if (command.action === 'copy') {
        await clipboard.write([
          new ClipboardItem({
            'image/png': new Blob([new Uint8Array(fs.readFileSync(first))], {
              type: 'image/png',
            }),
          }),
        ]);
        checkWork();
        return this.snapshot();
      }
      if (command.action === 'faces') {
        const faces = await localImageFaces(first, controller.signal);
        checkWork();
        return this.snapshot({ faces });
      }
      if (command.action === 'ocr') {
        const text = await localImageOcr(first, controller.signal);
        checkWork();
        return this.snapshot({ text });
      }
      if (pictures.length) await this.print(pictures, checkWork);
      return this.snapshot();
    } finally {
      for (const file of transient) fs.rmSync(file, { force: true });
      this.controller = null;
    }
  }
  private async print(files: string[], check: () => void): Promise<void> {
    const win = new BrowserWindow({
      show: false,
      width: 900,
      height: 700,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        partition: 'capture-print-local',
      },
    });
    this.printWindow = win;
    win.webContents.session.webRequest.onBeforeRequest((d, done) =>
      done({ cancel: !d.url.startsWith('data:') && d.url !== 'about:blank' }),
    );
    win.webContents.session.setPermissionRequestHandler((_w, _p, done) => done(false));
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    try {
      const html = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><title>캡처 인쇄</title><style>@page{margin:10mm}body{margin:0}img{display:block;max-width:100%;max-height:95vh;object-fit:contain;break-after:page;margin:auto}img:last-child{break-after:auto}</style><main></main>`;
      await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
      const data = files.map(
        (f) => 'data:image/png;base64,' + fs.readFileSync(f).toString('base64'),
      );
      await win.webContents.executeJavaScript(
        `Promise.all(${JSON.stringify(data)}.map(async src=>{const img=new Image();img.src=src;document.querySelector('main').append(img);await img.decode()}))`,
      );
      check();
      win.show();
      await new Promise<void>((resolve, reject) => {
        let settled = false;
        const finish = (error?: AppError) => {
          if (settled) return;
          settled = true;
          win.removeListener('closed', closed);
          if (error) reject(error);
          else resolve();
        };
        const closed = () => finish(new AppError('CANCELLED'));
        win.once('closed', closed);
        win.webContents.print({ silent: false, printBackground: true }, (success, reason) => {
          if (success || reason === 'cancelled') finish();
          else finish(new AppError('IMAGE_EDIT_FAILED', reason));
        });
      });
      check();
    } finally {
      if (!win.isDestroyed()) win.destroy();
      this.printWindow = null;
    }
  }
}
