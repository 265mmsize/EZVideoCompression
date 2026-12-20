import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { expect, it, vi } from 'vitest';
import { spawn } from 'node:child_process';
import { loginNas } from '../../src/main/platform/nasLogin';
vi.mock('node:child_process', () => ({ spawn: vi.fn() }));
it.skipIf(process.platform !== 'win32')(
  'keeps special-character credentials out of process arguments and strips subfolders from the SMB target',
  async () => {
    const child = new EventEmitter() as EventEmitter & {
      stdout: PassThrough;
      stdin: PassThrough;
      kill: () => void;
    };
    child.stdout = new PassThrough();
    child.stdin = new PassThrough();
    child.kill = vi.fn();
    let input = '';
    child.stdin.on('data', (data: Buffer) => {
      input += data.toString();
    });
    vi.mocked(spawn).mockReturnValue(child as unknown as ReturnType<typeof spawn>);
    const password = 'secret 漢字 $(`do-not-run`) & "quotes"';
    const result = loginNas('\\\\192.168.1.10\\video\\nested', 'NAS\\viewer', password);
    expect(spawn).toHaveBeenCalledOnce();
    const args = vi.mocked(spawn).mock.calls[0]!;
    expect(JSON.stringify(args)).not.toContain(password);
    expect(JSON.stringify(args)).not.toContain('NAS\\viewer');
    expect(JSON.parse(input) as unknown).toEqual({
      root: '\\\\192.168.1.10\\video',
      username: 'NAS\\viewer',
      password,
    });
    child.stdout.emit('data', Buffer.from('0'));
    child.emit('close', 0);
    await expect(result).resolves.toBeUndefined();
  },
);
