import { execFile } from 'node:child_process';
import path from 'node:path';
import { nativeImage, screen, type NativeImage } from 'electron';
import { z } from 'zod';
import { AppError } from '../AppError';

/** Captures the current cursor only, without moving it or sending input. */
export async function includeCaptureCursor(
  image: NativeImage,
  displayId: string,
  signal: AbortSignal,
): Promise<NativeImage> {
  if (process.platform !== 'win32')
    throw new AppError('CAPTURE_FAILED', '커서 포함은 Windows에서 지원합니다.');
  const raw = await new Promise<string>((resolve, reject) =>
    execFile(
      path.join(
        process.env.SystemRoot ?? 'C:\\Windows',
        'System32/WindowsPowerShell/v1.0/powershell.exe',
      ),
      [
        '-NoProfile',
        '-NonInteractive',
        '-EncodedCommand',
        Buffer.from(SCRIPT, 'utf16le').toString('base64'),
      ],
      { windowsHide: true, signal, timeout: 10_000, maxBuffer: 200_000, encoding: 'utf8' },
      (error, out) =>
        error
          ? reject(
              new AppError(
                signal.aborted ? 'CANCELLED' : 'CAPTURE_FAILED',
                '마우스 커서를 가져올 수 없습니다.',
              ),
            )
          : resolve(out),
    ),
  );
  const cursor = z
    .object({
      visible: z.boolean(),
      x: z.number(),
      y: z.number(),
      hotX: z.number(),
      hotY: z.number(),
      png: z.string().max(180_000),
    })
    .parse(JSON.parse(raw.replace(/^\uFEFF/, '').trim()));
  if (!cursor.visible) return image;
  const display = screen.getAllDisplays().find((d) => String(d.id) === displayId);
  if (!display) return image;
  const point = screen.screenToDipPoint({ x: cursor.x, y: cursor.y });
  const { width, height } = image.getSize();
  const sx = width / display.bounds.width,
    sy = height / display.bounds.height;
  const icon = nativeImage.createFromBuffer(Buffer.from(cursor.png, 'base64'));
  const target = icon.resize({
    width: Math.max(1, Math.round((icon.getSize().width * sx) / display.scaleFactor)),
    height: Math.max(1, Math.round((icon.getSize().height * sy) / display.scaleFactor)),
  });
  const left = Math.round(
      (point.x - display.bounds.x) * sx - (cursor.hotX * sx) / display.scaleFactor,
    ),
    top = Math.round((point.y - display.bounds.y) * sy - (cursor.hotY * sy) / display.scaleFactor);
  const bitmap = Buffer.from(image.toBitmap()),
    pixels = target.toBitmap(),
    size = target.getSize();
  for (let y = 0; y < size.height; y++)
    for (let x = 0; x < size.width; x++) {
      if (x + left < 0 || x + left >= width || y + top < 0 || y + top >= height) continue;
      const source = (y * size.width + x) * 4,
        dest = ((y + top) * width + x + left) * 4,
        a = (pixels[source + 3] ?? 0) / 255;
      for (let c = 0; c < 3; c++)
        bitmap[dest + c] = Math.min(
          255,
          Math.round((pixels[source + c] ?? 0) + (bitmap[dest + c] ?? 0) * (1 - a)),
        );
    }
  return nativeImage.createFromBitmap(bitmap, { width, height, scaleFactor: 1 });
}
const SCRIPT = String.raw`
$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue';[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @'
using System;using System.Runtime.InteropServices;
public static class CursorNative {
 [StructLayout(LayoutKind.Sequential)]public struct POINT{public int X,Y;}
 [StructLayout(LayoutKind.Sequential)]public struct CURSORINFO{public int Size,Flags;public IntPtr Handle;public POINT Position;}
 [StructLayout(LayoutKind.Sequential)]public struct ICONINFO{public bool IsIcon;public int HotX,HotY;public IntPtr Mask,Color;}
 [DllImport("user32.dll")]public static extern bool GetCursorInfo(ref CURSORINFO info);
 [DllImport("user32.dll")]public static extern bool GetIconInfo(IntPtr icon,out ICONINFO info);
 [DllImport("gdi32.dll")]public static extern bool DeleteObject(IntPtr h);
 [DllImport("user32.dll")]public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr v);
}
'@
$null=[CursorNative]::SetThreadDpiAwarenessContext([IntPtr](-4))
$cursor=[CursorNative+CURSORINFO]::new();$cursor.Size=[Runtime.InteropServices.Marshal]::SizeOf($cursor)
if(-not [CursorNative]::GetCursorInfo([ref]$cursor)){throw 'cursor'}
$info=[CursorNative+ICONINFO]::new();$png='';$visible=($cursor.Flags -band 1) -ne 0
if($visible){
 if(-not [CursorNative]::GetIconInfo($cursor.Handle,[ref]$info)){throw 'icon'}
 try{$bitmap=[Drawing.Icon]::FromHandle($cursor.Handle).ToBitmap();$stream=[IO.MemoryStream]::new();try{$bitmap.Save($stream,[Drawing.Imaging.ImageFormat]::Png);$png=[Convert]::ToBase64String($stream.ToArray())}finally{$bitmap.Dispose();$stream.Dispose()}}
 finally{if($info.Mask -ne [IntPtr]::Zero){$null=[CursorNative]::DeleteObject($info.Mask)};if($info.Color -ne [IntPtr]::Zero){$null=[CursorNative]::DeleteObject($info.Color)}}
}
@{visible=$visible;x=$cursor.Position.X;y=$cursor.Position.Y;hotX=$info.HotX;hotY=$info.HotY;png=$png}|ConvertTo-Json -Compress
`;
