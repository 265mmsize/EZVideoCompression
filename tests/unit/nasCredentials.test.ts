import { afterEach, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { openDatabase, type Db } from '../../src/main/database/Database';
import { NasCredentials, type NasCredentialPort } from '../../src/main/services/NasCredentials';
import { NasService, type NasIo } from '../../src/main/services/NasService';
import { invokeSchemas } from '../../src/shared/schemas/ipc.schemas';
import { nasLoginError } from '../../src/main/platform/nasLogin';
let db: Db;
afterEach(() => db.close());
const root = '\\\\192.168.1.10\\video';
function setup() {
  db = openDatabase(':memory:');
  const vault = new Map<string, string>();
  const port: NasCredentialPort = {
    available: async () => true,
    encrypt: async (v) => {
      const token = randomUUID();
      vault.set(token, v);
      return Buffer.from(token);
    },
    decrypt: async (v) => {
      const value = vault.get(v.toString());
      if (!value) throw new Error('Corrupt');
      return value;
    },
    connect: vi.fn(async () => {}),
    canAccess: () => true,
  };
  const credentials = new NasCredentials(db, port);
  const io: NasIo = {
    resolve: async () => ['192.168.1.10'],
    realpath: async (v) => v,
    directory: async function* () {
      yield { name: 'movie.mkv', directory: false, file: true };
    },
    isFile: async () => true,
  };
  const nas = new NasService(db, io, 1000, credentials);
  const connection = nas.save('NAS', root);
  return { port, credentials, nas, connection, io };
}
it('persists only ciphertext, restores account status without passwords, and authenticates before browsing', async () => {
  const { nas, connection, port, credentials } = setup();
  const password = 'Secret 漢字 $(`never-execute`)';
  await nas.saveCredentials(connection.id, 'NAS\\viewer', password);
  expect(JSON.stringify(db.prepare('SELECT * FROM settings').all())).not.toContain(password);
  expect(JSON.stringify(db.prepare('SELECT * FROM settings').all())).not.toContain('viewer');
  expect(await new NasCredentials(db, port).status(connection.id, root)).toEqual({
    saved: true,
    username: 'NAS\\viewer',
  });
  expect(JSON.stringify(nas.list())).not.toContain(password);
  await nas.browse(connection.id, '', 0);
  expect(port.connect).toHaveBeenCalledWith(root, 'NAS\\viewer', password);
  nas.removeCredentials(connection.id);
  expect(await credentials.status(connection.id, root)).toEqual({ saved: false, username: '' });
});
it('deletes stored credentials with the connection and cancels an in-flight save when deleted', async () => {
  const { nas, connection, port } = setup();
  await nas.saveCredentials(connection.id, 'viewer', 'Password-one');
  nas.remove(connection.id);
  expect(db.prepare('SELECT * FROM settings WHERE key LIKE ?').all('nas-secret:%')).toEqual([]);
  const next = nas.save('next', root);
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  const encrypt = port.encrypt;
  port.encrypt = async (v) => {
    await wait;
    return encrypt(v);
  };
  const saving = nas.saveCredentials(next.id, 'viewer', 'Password-two');
  await vi.waitFor(() =>
    expect(db.prepare('SELECT * FROM settings WHERE key = ?').get('nas')).toBeTruthy(),
  );
  await new Promise((resolve) => setTimeout(resolve, 0));
  nas.remove(next.id);
  release();
  await expect(saving).rejects.toMatchObject({ code: 'INVALID_STATE' });
  expect(db.prepare('SELECT * FROM settings WHERE key LIKE ?').all('nas-secret:%')).toEqual([]);
});
it('refuses unavailable encryption, corrupt secrets, and private service access after lock', async () => {
  const { nas, connection, port, credentials } = setup();
  port.available = async () => false;
  await expect(nas.saveCredentials(connection.id, 'viewer', 'secret')).rejects.toMatchObject({
    code: 'INVALID_STATE',
  });
  expect(await credentials.status(connection.id, root)).toEqual({ saved: false, username: '' });
  port.available = async () => true;
  await nas.saveCredentials(connection.id, 'viewer', 'secret');
  port.canAccess = () => false;
  await expect(credentials.connect(connection.id, root)).rejects.toMatchObject({
    code: 'AUTH_REQUIRED',
  });
  expect(port.connect).not.toHaveBeenCalled();
  port.canAccess = () => true;
  port.decrypt = async () => {
    throw new Error('sensitive detail');
  };
  await expect(credentials.status(connection.id, root)).rejects.toMatchObject({
    code: 'INVALID_STATE',
  });
});
it('checks LAN restrictions before sending secrets and keeps Explorer usable without stored-login attempts', async () => {
  const { nas, connection, port } = setup();
  await nas.saveCredentials(connection.id, 'viewer', 'secret');
  await nas.explorerPath(connection.id);
  expect(port.connect).not.toHaveBeenCalled();
  const outside = nas.save('outside', '\\\\8.8.8.8\\video');
  await expect(nas.saveCredentials(outside.id, 'viewer', 'secret')).rejects.toMatchObject({
    code: 'INVALID_REQUEST',
  });
  await expect(nas.browse(outside.id, '', 0)).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
  expect(port.connect).not.toHaveBeenCalled();
});
it('does not resurrect credentials when the connection is removed during DNS resolution', async () => {
  const { nas, port, io } = setup();
  let resolve!: (addresses: string[]) => void;
  let began!: () => void;
  const started = new Promise<void>((r) => {
    began = r;
  });
  io.resolve = () => {
    began();
    return new Promise((r) => {
      resolve = r;
    });
  };
  const connection = nas.save('DNS', '\\\\diskstation\\video');
  const pending = nas.saveCredentials(connection.id, 'viewer', 'secret');
  await started;
  nas.remove(connection.id);
  resolve(['192.168.1.10']);
  await expect(pending).rejects.toMatchObject({ code: 'INVALID_STATE' });
  expect(db.prepare('SELECT * FROM settings WHERE key LIKE ?').all('nas-secret:%')).toEqual([]);
  expect(port.connect).not.toHaveBeenCalled();
});
it('does not persist an encryption result after the save request times out', async () => {
  const { port, io, credentials } = setup();
  const nas = new NasService(db, io, 10, credentials);
  const connection = nas.save('NAS', root);
  let release!: () => void;
  const wait = new Promise<void>((r) => {
    release = r;
  });
  const encrypt = port.encrypt;
  port.encrypt = async (value) => {
    await wait;
    return encrypt(value);
  };
  await expect(nas.saveCredentials(connection.id, 'viewer', 'secret')).rejects.toMatchObject({
    code: 'INVALID_STATE',
  });
  release();
  await new Promise((r) => setTimeout(r, 0));
  expect(db.prepare('SELECT * FROM settings WHERE key LIKE ?').all('nas-secret:%')).toEqual([]);
});
it('accepts credentials only through a dedicated strict channel and explains session conflicts safely', () => {
  setup();
  const id = randomUUID();
  expect(
    invokeSchemas['nas:credentials.save'].safeParse({ id, username: 'viewer', password: 'secret' })
      .success,
  ).toBe(true);
  for (const fields of [
    { username: '', password: 'secret' },
    { username: 'user\0suffix', password: 'secret' },
    { username: 'user', password: '\0' },
    { username: 'user', password: '' },
  ])
    expect(invokeSchemas['nas:credentials.save'].safeParse({ id, ...fields }).success).toBe(false);
  expect(nasLoginError(1219).detail).toContain('다른 계정');
  expect(nasLoginError(1326).detail).toContain('로그인에 실패');
});
