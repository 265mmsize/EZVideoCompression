import { spawn } from 'node:child_process';
import path from 'node:path';
import { AppError } from '../services/AppError';
import { normalizeNasPath } from '../../shared/nas';

// Credentials travel only over stdin. Never interpolate them into script/arguments or log output.
const SCRIPT = `$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
[Console]::InputEncoding=[Text.UTF8Encoding]::new($false)
try {
  $data=[Console]::In.ReadToEnd() | ConvertFrom-Json
  Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class VideoSlimSmb {
 [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
 public struct Resource { public int Scope,Type,DisplayType,Usage; public string Local,Remote,Comment,Provider; }
 [DllImport("mpr.dll",CharSet=CharSet.Unicode,ExactSpelling=true,EntryPoint="WNetAddConnection2W")]
 public static extern int Connect(ref Resource resource,string password,string username,int flags);
}
'@
  $resource=[VideoSlimSmb+Resource]::new()
  $resource.Type=1
  $resource.Remote=$data.root
  $code=[VideoSlimSmb]::Connect([ref]$resource,[string]$data.password,[string]$data.username,4)
  [Console]::Out.Write([string]$code)
} catch { [Console]::Out.Write('99999') }
`;
export function nasLoginError(code: number): AppError {
  return new AppError(
    'INVALID_STATE',
    code === 1219
      ? '이 NAS에 다른 계정의 Windows 연결이 있습니다(1219). 사용 중인 연결을 확인한 뒤 다시 연결하세요.'
      : [5, 86, 1326, 1909].includes(code)
        ? 'NAS 로그인에 실패했습니다. 아이디·비밀번호·공유 폴더 권한을 확인하세요.'
        : 'NAS에 로그인하지 못했습니다. 내부망 주소·SMB 서비스·연결 상태를 확인하세요.',
  );
}
export function loginNas(root: string, username: string, password: string): Promise<void> {
  if (process.platform !== 'win32')
    return Promise.reject(
      new AppError('INVALID_STATE', 'NAS 계정 로그인은 Windows에서 지원합니다.'),
    );
  const share = normalizeNasPath(root).split('\\').slice(0, 4).join('\\');
  return new Promise((resolve, reject) => {
    const child = spawn(
      path.join(
        process.env.SystemRoot ?? 'C:/Windows',
        'System32/WindowsPowerShell/v1.0/powershell.exe',
      ),
      [
        '-NoProfile',
        '-NonInteractive',
        '-EncodedCommand',
        Buffer.from(SCRIPT, 'utf16le').toString('base64'),
      ],
      { shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] },
    );
    let output = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, 10000);
    child.stdout.on('data', (chunk: Buffer) => {
      if (output.length < 64) output += chunk.toString('utf8');
    });
    child.stdin.on('error', () => {});
    child.once('error', () => {
      clearTimeout(timer);
      reject(nasLoginError(-1));
    });
    child.once('close', (code) => {
      clearTimeout(timer);
      const result = /^\d+$/.test(output.trim()) ? Number(output.trim()) : -1;
      if (!timedOut && code === 0 && result === 0) resolve();
      else reject(nasLoginError(result));
    });
    child.stdin.end(JSON.stringify({ root: share, username, password }));
  });
}
