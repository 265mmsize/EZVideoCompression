import { spawn } from 'node:child_process';
import path from 'node:path';
import { AppError } from '../services/AppError';
export interface NasMove {
  source: string;
  destination: string;
}
export type NasMoveBatch = (moves: NasMove[]) => Promise<void>;
// MoveFileW fails if the target exists. fs.rename on Windows can replace existing files.
const script = `$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue'
[Console]::InputEncoding=[Text.UTF8Encoding]::new($false)
try {
$moves=ConvertFrom-Json ([Console]::In.ReadToEnd())
Add-Type -TypeDefinition @'
using System;using System.Runtime.InteropServices;
public static class NasMove {
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode,ExactSpelling=true,SetLastError=true)]
 [return:MarshalAs(UnmanagedType.Bool)] public static extern bool MoveFileW(string source,string target);
}
'@
foreach($move in $moves){
 if(![NasMove]::MoveFileW([string]$move.source,[string]$move.destination)){
 [Console]::Out.Write([string][Runtime.InteropServices.Marshal]::GetLastWin32Error());exit 1
 }
}
[Console]::Out.Write('0')
}catch{[Console]::Out.Write('99999');exit 1}`;
export const moveNasNoReplace: NasMoveBatch = (moves) => {
  if (moves.length === 0) return Promise.resolve();
  if (process.platform !== 'win32')
    return Promise.reject(new AppError('INVALID_STATE', 'NAS 파일 이동은 Windows에서 지원합니다.'));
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
        Buffer.from(script, 'utf16le').toString('base64'),
      ],
      { windowsHide: true, shell: false, stdio: ['pipe', 'pipe', 'ignore'] },
    );
    let output = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, 60000);
    child.stdout.on('data', (chunk: Buffer) => {
      if (output.length < 64) output += chunk.toString();
    });
    child.stdin.on('error', () => {});
    child.once('error', () => {
      clearTimeout(timer);
      reject(new AppError('INVALID_STATE', 'NAS 파일 작업을 시작하지 못했습니다.'));
    });
    child.once('close', (code) => {
      clearTimeout(timer);
      if (!timedOut && code === 0 && output.trim() === '0') resolve();
      else
        reject(
          new AppError(
            'INVALID_STATE',
            [80, 183].includes(Number(output.trim()))
              ? '같은 이름의 항목이 있어 중단했습니다. 덮어쓰지 않았습니다.'
              : 'NAS 파일 이동에 실패했습니다. 반영된 항목과 공유 폴더 권한·연결 상태를 확인하세요.',
          ),
        );
    });
    child.stdin.end(JSON.stringify(moves));
  });
};
