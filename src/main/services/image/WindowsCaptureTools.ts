import { execFile } from 'node:child_process';
import path from 'node:path';
import { z } from 'zod';
import { AppError } from '../AppError';

const rectSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number().positive(),
  height: z.number().positive(),
});
const windowSchema = z.object({
  pid: z.number().int().positive(),
  rect: rectSchema,
  units: z.array(rectSchema).max(1000),
});
export type CaptureWindow = z.infer<typeof windowSchema>;
/** Only the explicitly selected HWND is queried or scrolled. No simulated global keystrokes. */
export async function windowsCaptureTool(
  sourceId: string,
  action: 'inspect' | 'scroll',
  signal: AbortSignal,
  expectedPid = 0,
  point = { x: 0.5, y: 0.5 },
): Promise<CaptureWindow> {
  const match = /^window:(\d+):\d+$/.exec(sourceId);
  if (process.platform !== 'win32' || !match)
    throw new AppError('CAPTURE_FAILED', '이 캡처 방식은 Windows 창을 선택해야 합니다.');
  const payload = Buffer.from(
    JSON.stringify({ handle: match[1], action, expectedPid, point }),
    'utf8',
  ).toString('base64');
  const script = SCRIPT.replace('__PAYLOAD__', payload);
  return new Promise((resolve, reject) =>
    execFile(
      path.join(
        process.env.SystemRoot ?? 'C:\\Windows',
        'System32',
        'WindowsPowerShell',
        'v1.0',
        'powershell.exe',
      ),
      [
        '-NoProfile',
        '-NonInteractive',
        '-EncodedCommand',
        Buffer.from(script, 'utf16le').toString('base64'),
      ],
      { windowsHide: true, signal, timeout: 15_000, maxBuffer: 1024 * 1024, encoding: 'utf8' },
      (error, out, stderr) => {
        if (signal.aborted) {
          reject(new AppError('CANCELLED'));
          return;
        }
        if (error) {
          reject(
            new AppError(
              'CAPTURE_FAILED',
              '창에 접근할 수 없습니다. 대상 창을 다른 창이 가리지 않도록 하고 같은 권한으로 실행하세요. [' +
                (stderr.includes('occluded')
                  ? 'OCCLUDED'
                  : stderr.includes('scroll timeout')
                    ? 'TIMEOUT'
                    : stderr.includes('changed process')
                      ? 'CHANGED'
                      : stderr.includes('not foreground')
                        ? 'FOREGROUND'
                        : 'HELPER') +
                ']',
            ),
          );
          return;
        }
        try {
          resolve(windowSchema.parse(JSON.parse(out.replace(/^\uFEFF/, '').trim())));
        } catch {
          reject(new AppError('CAPTURE_FAILED', '창 영역 정보를 읽을 수 없습니다.'));
        }
      },
    ),
  );
}
const SCRIPT = String.raw`
$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue';[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
Add-Type -TypeDefinition @'
using System;using System.Runtime.InteropServices;
public static class CaptureNative {
 [StructLayout(LayoutKind.Sequential)]public struct RECT{public int Left,Top,Right,Bottom;}
 [StructLayout(LayoutKind.Sequential)]public struct POINT{public int X,Y;}
 [DllImport("user32.dll")]public static extern bool IsWindow(IntPtr h);
 [DllImport("user32.dll")]public static extern bool GetWindowRect(IntPtr h,out RECT r);
 [DllImport("user32.dll")]public static extern uint GetWindowThreadProcessId(IntPtr h,out uint p);
 [DllImport("user32.dll")]public static extern IntPtr GetAncestor(IntPtr h,uint flags);
 [DllImport("user32.dll")]public static extern IntPtr ChildWindowFromPointEx(IntPtr h,POINT p,uint flags);
 [DllImport("user32.dll")]public static extern bool ScreenToClient(IntPtr h,ref POINT p);
 [DllImport("user32.dll")]public static extern bool SetForegroundWindow(IntPtr h);
 [DllImport("user32.dll")]public static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")]public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr v);
 [DllImport("user32.dll")]public static extern IntPtr SendMessageTimeout(IntPtr h,uint msg,IntPtr wp,IntPtr lp,uint flags,uint timeout,out IntPtr result);
}
'@
$null=[CaptureNative]::SetThreadDpiAwarenessContext([IntPtr](-4))
$request=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('__PAYLOAD__'))|ConvertFrom-Json
$handle=[IntPtr]([long]$request.handle)
if(-not [CaptureNative]::IsWindow($handle)){throw 'closed'}
$processId=[uint32]0;$null=[CaptureNative]::GetWindowThreadProcessId($handle,[ref]$processId)
if($request.expectedPid -ne 0 -and $processId -ne $request.expectedPid){throw 'changed process'}
$rect=[CaptureNative+RECT]::new();$null=[CaptureNative]::GetWindowRect($handle,[ref]$rect)
$width=$rect.Right-$rect.Left;$height=$rect.Bottom-$rect.Top
if($width -le 0 -or $height -le 0){throw 'empty'}
$units=@()
if($request.action -eq 'scroll'){


 $p=[CaptureNative+POINT]::new();$p.X=[int]($rect.Left+$width*$request.point.x);$p.Y=[int]($rect.Top+$height*$request.point.y)
 $didScroll=$false
 try{
  Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
  $root=[Windows.Automation.AutomationElement]::FromHandle($handle)
  $nodes=@($root)+@($root.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition))
  $candidates=@()
  foreach($node in ($nodes|Select-Object -First 1000)){
   try{$b=$node.Current.BoundingRectangle;$pattern=$null;if($b.Contains($p.X,$p.Y) -and $node.TryGetCurrentPattern([Windows.Automation.ScrollPattern]::Pattern,[ref]$pattern) -and $pattern.Current.VerticallyScrollable){$candidates+=@{pattern=$pattern;area=$b.Width*$b.Height}}}catch{}
  }
  $candidate=$candidates|Sort-Object area|Select-Object -First 1
  if($null -ne $candidate){$candidate.pattern.Scroll([Windows.Automation.ScrollAmount]::NoAmount,[Windows.Automation.ScrollAmount]::SmallIncrement);$didScroll=$true}
 }catch{}
 if(-not $didScroll){
 $child=$handle
 for($depth=0;$depth -lt 16;$depth++){
  $relative=[CaptureNative+POINT]::new();$relative.X=$p.X;$relative.Y=$p.Y
  $null=[CaptureNative]::ScreenToClient($child,[ref]$relative)
  $next=[CaptureNative]::ChildWindowFromPointEx($child,$relative,7)
  if($next -eq [IntPtr]::Zero -or $next -eq $child){break}
  $child=$next
 }
 if([CaptureNative]::GetAncestor($child,2) -ne [CaptureNative]::GetAncestor($handle,2)){throw 'occluded'}
 $result=[IntPtr]::Zero;$lp=([long]($p.Y -band 65535) -shl 16) -bor ($p.X -band 65535)
 $sent=[CaptureNative]::SendMessageTimeout($child,0x020A,[IntPtr](-360 -shl 16),[IntPtr]$lp,2,1000,[ref]$result)
 if($sent -eq [IntPtr]::Zero){throw 'scroll timeout'}
 }
}else{
 Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
 $element=[Windows.Automation.AutomationElement]::FromHandle($handle)
 $children=$element.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition)
 for($i=0;$i -lt [Math]::Min(1000,$children.Count);$i++){
  try{$b=$children[$i].Current.BoundingRectangle;if($b.Width -ge 4 -and $b.Height -ge 4 -and $b.Left -ge $rect.Left -and $b.Top -ge $rect.Top -and $b.Right -le $rect.Right -and $b.Bottom -le $rect.Bottom){$units+=@{x=($b.Left-$rect.Left)/$width;y=($b.Top-$rect.Top)/$height;width=$b.Width/$width;height=$b.Height/$height}}}catch{}
 }
}
@{pid=$processId;rect=@{x=$rect.Left;y=$rect.Top;width=$width;height=$height};units=@($units)}|ConvertTo-Json -Depth 6 -Compress
`;
