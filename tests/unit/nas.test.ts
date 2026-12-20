import { afterEach, describe, expect, it, vi } from 'vitest';
import { openDatabase, type Db } from '../../src/main/database/Database';
import { NasService, isLanAddress, type NasIo } from '../../src/main/services/NasService';
import { nasKind, normalizeNasPath, validNasRelative } from '../../src/shared/nas';
import { invokeSchemas } from '../../src/shared/schemas/ipc.schemas';

let db: Db | undefined;
afterEach(() => {
  db?.close();
  db = undefined;
});
const root = '\\\\192.168.1.10\\video';
const io = (): NasIo => ({
  resolve: vi.fn(async () => ['192.168.1.10']),
  realpath: vi.fn(async (value: string) => value),
  directory: async function* () {
    yield { name: '강의', directory: true, file: false };
    yield { name: '여행.mkv', directory: false, file: true };
    yield { name: '여행.ko.srt', directory: false, file: true };
    yield { name: 'private.txt', directory: false, file: true };
    yield { name: 'link.mkv', directory: false, file: false };
  },
  isFile: vi.fn(async () => true),
});
function setup(port = io(), timeout = 1000): NasService {
  db = openDatabase(':memory:');
  return new NasService(db, port, timeout);
}

describe('LAN-only NAS connections', () => {
  it('accepts SMB shares and Korean subfolders, rejects URLs, devices, credentials and traversal', () => {
    expect(normalizeNasPath(` ${root}\\강의\\ `)).toBe(`${root}\\강의`);
    expect(normalizeNasPath('\\\\DiskStation\\video')).toBe('\\\\DiskStation\\video');
    for (const bad of [
      'C:\\video',
      'smb://nas/video',
      '\\\\?\\C:\\video',
      '\\\\.\\pipe\\name',
      '\\\\user:pass@nas\\video',
      '\\\\nas',
      '\\\\nas\\..',
      '\\\\nas\\video\\..\\secret',
      '\\\\nas\\video\\file:stream',
      '\\\\nas\\video\\NUL',
      '\\\\nas\\video\\folder.',
    ])
      expect(() => normalizeNasPath(bad)).toThrow();
    for (const bad of ['..', '..\\file.mkv', 'C:\\file', '\\file', 'a/b', 'folder\\\\x'])
      expect(validNasRelative(bad)).toBe(false);
    expect(validNasRelative('강의\\영상.mkv')).toBe(true);
    expect(nasKind('movie.MKV')).toBe('video');
    expect(nasKind('movie.SRT')).toBe('subtitle');
  });

  it('stores only name/path/id, updates duplicates and restores independently of app settings', () => {
    const nas = setup();
    const first = nas.save('거실 NAS', root);
    const updated = nas.save('영화', root.toUpperCase());
    expect(updated.id).toBe(first.id);
    expect(new NasService(db as Db).list()).toEqual([updated]);
    expect(Object.keys(updated).sort()).toEqual(['id', 'name', 'path']);
    expect(nas.remove(first.id)).toBe(true);
    expect(nas.list()).toEqual([]);
  });

  it('restricts connection targets to private/link-local/loopback IPs, including DNS results', async () => {
    for (const ip of [
      '10.1.1.1',
      '172.16.0.1',
      '172.31.255.255',
      '192.168.1.2',
      '169.254.1.1',
      '127.0.0.1',
      'fd00::1',
      'fe80::1',
    ])
      expect(isLanAddress(ip), ip).toBe(true);
    for (const ip of [
      '8.8.8.8',
      '172.15.1.1',
      '172.32.1.1',
      '192.169.1.1',
      '0.0.0.0',
      '2606:4700::1111',
      'hello',
    ])
      expect(isLanAddress(ip), ip).toBe(false);
    const port = io();
    port.resolve = vi.fn(async () => ['192.168.1.10', '8.8.8.8']);
    const nas = setup(port);
    const connection = nas.save('DNS', '\\\\diskstation\\video');
    await expect(nas.browse(connection.id, '', 0)).rejects.toMatchObject({
      code: 'INVALID_REQUEST',
    });
    expect(port.realpath).not.toHaveBeenCalled();
    const publicIp = nas.save('public', '\\\\8.8.8.8\\video');
    await expect(nas.explorerPath(publicIp.id)).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
  });

  it('lists media, subtitles and folders but excludes unrelated files and symlinks', async () => {
    const nas = setup();
    const connection = nas.save('NAS', root);
    const listing = await nas.browse(connection.id, '', 0);
    expect(listing.entries.map((v) => v.kind)).toEqual(['folder', 'video', 'subtitle']);
    expect(listing.nextOffset).toBeNull();
    expect(await nas.video(connection.id, '여행.mkv')).toBe(`${root}\\여행.mkv`);
    expect(await nas.folder(connection.id, '강의')).toBe(`${root}\\강의`);
    await expect(nas.video(connection.id, '여행.ko.srt')).rejects.toMatchObject({
      code: 'INVALID_REQUEST',
    });
    await expect(nas.video('unknown', 'movie.mkv')).rejects.toMatchObject({
      code: 'INVALID_REQUEST',
    });
  });

  it('rejects canonical targets escaping the registered root before opening them', async () => {
    const port = io();
    port.realpath = vi.fn(async (value) =>
      value === root ? root : '\\\\192.168.1.10\\private\\secret.mkv',
    );
    const nas = setup(port);
    const connection = nas.save('NAS', root);
    await expect(nas.video(connection.id, 'junction\\secret.mkv')).rejects.toMatchObject({
      code: 'INVALID_REQUEST',
    });
    expect(port.isFile).not.toHaveBeenCalled();
    await expect(nas.browse(connection.id, '..\\private', 0)).rejects.toMatchObject({
      code: 'INVALID_REQUEST',
    });
  });

  it('paginates raw server entries without silently hiding folders after unsupported files', async () => {
    const port = io();
    port.directory = async function* () {
      for (let i = 0; i < 501; i++) yield { name: `${i}.txt`, directory: false, file: true };
      yield { name: 'last.mkv', directory: false, file: true };
    };
    const nas = setup(port);
    const connection = nas.save('NAS', root);
    expect(await nas.browse(connection.id, '', 0)).toEqual({ entries: [], nextOffset: 500 });
    expect((await nas.browse(connection.id, '', 500)).entries[0]?.name).toBe('last.mkv');
  });

  it('returns useful offline errors without leaking raw OS details', async () => {
    const port = io();
    port.realpath = async () => {
      throw new Error('EACCES internal secret');
    };
    const nas = setup(port);
    const connection = nas.save('NAS', root);
    await expect(nas.browse(connection.id, '', 0)).rejects.toThrow('Windows 로그인 권한');
  });

  it('times out without accumulating more than four outstanding OS requests', async () => {
    const port = io();
    let release!: (value: string) => void;
    const stuck = new Promise<string>((resolve) => {
      release = resolve;
    });
    port.realpath = () => stuck;
    const nas = setup(port, 10);
    const connection = nas.save('NAS', root);
    for (let i = 0; i < 4; i++)
      await expect(nas.browse(connection.id, '', 0)).rejects.toThrow('시간이 초과');
    await expect(nas.browse(connection.id, '', 0)).rejects.toThrow('응답을 기다리고');
    release(root);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect((await nas.browse(connection.id, '', 0)).entries.length).toBe(3);
  });

  it('rejects renderer-supplied credentials, executable paths, invalid IDs and offsets', () => {
    const id = '12345678-1234-1234-1234-123456789abc';
    expect(invokeSchemas['nas:save'].safeParse({ name: 'NAS', path: root }).success).toBe(true);
    expect(
      invokeSchemas['nas:save'].safeParse({ name: 'NAS', path: root, password: 'secret' }).success,
    ).toBe(false);
    expect(
      invokeSchemas['nas:play'].safeParse({ id, relativePath: 'movie.mkv', path: 'C:\\evil.exe' })
        .success,
    ).toBe(false);
    expect(invokeSchemas['nas:play'].safeParse({ id, relativePath: '..\\movie.mkv' }).success).toBe(
      false,
    );
    expect(
      invokeSchemas['nas:browse'].safeParse({ id, relativePath: '', offset: -1 }).success,
    ).toBe(false);
    expect(invokeSchemas['nas:remove'].safeParse({ id: 'unknown' }).success).toBe(false);
  });
});

it('resolves NAS audio only inside a registered LAN share', async () => {
  const port = io();
  const nas = setup(port);
  const connection = nas.save('Music', root);
  expect(await nas.audio(connection.id, '음악.flac')).toBe(root + '\\음악.flac');
  await expect(nas.audio(connection.id, 'movie.mkv')).rejects.toMatchObject({
    code: 'INVALID_REQUEST',
  });
  await expect(nas.audio(connection.id, '..\\음악.mp3')).rejects.toMatchObject({
    code: 'INVALID_REQUEST',
  });
  port.realpath = vi.fn(async (value) => (value === root ? root : root + '-private\\음악.mp3'));
  await expect(nas.audio(connection.id, '음악.mp3')).rejects.toMatchObject({
    code: 'INVALID_REQUEST',
  });
});
it('rejects missing audio and public NAS before reading music', async () => {
  const port = io();
  port.isFile = vi.fn(async () => false);
  const nas = setup(port);
  const connection = nas.save('Music', root);
  await expect(nas.audio(connection.id, 'empty.wav')).rejects.toMatchObject({
    code: 'INPUT_UNREADABLE',
  });
  const external = nas.save('Public', '\\\\8.8.8.8\\music');
  await expect(nas.audio(external.id, 'song.mp3')).rejects.toMatchObject({
    code: 'INVALID_REQUEST',
  });
  expect(
    invokeSchemas['music:nas'].safeParse({ id: connection.id, relativePath: '..\\song.mp3' })
      .success,
  ).toBe(false);
});
