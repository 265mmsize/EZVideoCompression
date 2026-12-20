import { execFile } from 'node:child_process';
import path from 'node:path';
import { z } from 'zod';
import { AppError } from '../AppError';

const facesSchema = z
  .array(
    z.object({
      x: z.number().min(0).max(1),
      y: z.number().min(0).max(1),
      width: z.number().positive().max(1),
      height: z.number().positive().max(1),
    }),
  )
  .max(200);
export type LocalFace = z.infer<typeof facesSchema>[number];
export async function localImageOcr(file: string, signal: AbortSignal): Promise<string> {
  return z
    .string()
    .max(200000)
    .parse(await runLocalImageTool(file, OCR_SCRIPT, signal));
}
export async function localImageFaces(file: string, signal: AbortSignal): Promise<LocalFace[]> {
  return facesSchema.parse(await runLocalImageTool(file, FACE_SCRIPT, signal));
}
/** Fixed local WinRT operations. The path is encoded data, never executable text. */
async function runLocalImageTool(
  file: string,
  template: string,
  signal: AbortSignal,
): Promise<unknown> {
  if (process.platform !== 'win32')
    throw new AppError('INVALID_STATE', '이 기능은 Windows 로컬 이미지 분석 API가 필요합니다.');
  const script = template.replace('__PATH_BASE64__', Buffer.from(file, 'utf8').toString('base64'));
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
      { windowsHide: true, signal, timeout: 60000, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8' },
      (error, out) => {
        if (signal.aborted) {
          reject(new AppError('CANCELLED'));
          return;
        }
        if (error) {
          reject(
            new AppError(
              'IMAGE_EDIT_FAILED',
              'Windows 로컬 이미지 분석을 사용할 수 없습니다. 텍스트 추출에는 OCR 언어 팩이 필요합니다.',
            ),
          );
          return;
        }
        try {
          resolve(JSON.parse(out.replace(/^\uFEFF/, '').trim()));
        } catch {
          reject(new AppError('IMAGE_EDIT_FAILED', '분석 결과를 읽을 수 없습니다.'));
        }
      },
    ),
  );
}

const OCR_SCRIPT = String.raw`
$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null=[Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime]
$null=[Windows.Storage.FileAccessMode,Windows.Storage,ContentType=WindowsRuntime]
$null=[Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
$null=[Windows.Graphics.Imaging.SoftwareBitmap,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
$null=[Windows.Graphics.Imaging.BitmapPixelFormat,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
$null=[Windows.Graphics.Imaging.BitmapAlphaMode,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
$null=[Windows.Graphics.Imaging.BitmapTransform,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
$null=[Windows.Graphics.Imaging.ExifOrientationMode,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
$null=[Windows.Graphics.Imaging.ColorManagementMode,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
$null=[Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]
$null=[Windows.Media.Ocr.OcrResult,Windows.Foundation,ContentType=WindowsRuntime]
$asTask=([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {$_.Name -eq 'AsTask' -and $_.IsGenericMethodDefinition -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation' + [char]96 + '1'})[0]
function AwaitOp($op,$type){$t=$asTask.MakeGenericMethod($type).Invoke($null,@($op));$t.GetAwaiter().GetResult()}
$filePath=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('__PATH_BASE64__'))
$file=AwaitOp ([Windows.Storage.StorageFile]::GetFileFromPathAsync($filePath)) ([Windows.Storage.StorageFile])
$stream=AwaitOp ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
try {
$decoder=AwaitOp ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$engine=[Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if($null -eq $engine){throw 'OCR language is not installed'}
$transform=[Windows.Graphics.Imaging.BitmapTransform]::new()
$scale=[Math]::Min(1,[Windows.Media.Ocr.OcrEngine]::MaxImageDimension/[Math]::Max($decoder.PixelWidth,$decoder.PixelHeight))
$transform.ScaledWidth=[uint32][Math]::Max(1,[Math]::Floor($decoder.PixelWidth*$scale))
$transform.ScaledHeight=[uint32][Math]::Max(1,[Math]::Floor($decoder.PixelHeight*$scale))
$bitmap=AwaitOp ($decoder.GetSoftwareBitmapAsync([Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8,[Windows.Graphics.Imaging.BitmapAlphaMode]::Premultiplied,$transform,[Windows.Graphics.Imaging.ExifOrientationMode]::IgnoreExifOrientation,[Windows.Graphics.Imaging.ColorManagementMode]::DoNotColorManage)) ([Windows.Graphics.Imaging.SoftwareBitmap])
try {$result=AwaitOp ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult]);$text=($result.Lines | ForEach-Object {$_.Text}) -join [Environment]::NewLine;ConvertTo-Json -InputObject ([string]$text) -Compress}finally{$bitmap.Dispose()}
}finally{$stream.Dispose()}
`;

const FACE_SCRIPT =
  OCR_SCRIPT.slice(0, OCR_SCRIPT.indexOf('$engine=')) +
  String.raw`
$null=[Windows.Media.FaceAnalysis.FaceDetector,Windows.Media.FaceAnalysis,ContentType=WindowsRuntime]
$null=[Windows.Media.FaceAnalysis.DetectedFace,Windows.Media.FaceAnalysis,ContentType=WindowsRuntime]
if(-not [Windows.Media.FaceAnalysis.FaceDetector]::IsSupported){throw 'Face detection is not supported'}
$detector=AwaitOp ([Windows.Media.FaceAnalysis.FaceDetector]::CreateAsync()) ([Windows.Media.FaceAnalysis.FaceDetector])
$transform=[Windows.Graphics.Imaging.BitmapTransform]::new()
$scale=[Math]::Min(1,2048/[Math]::Max($decoder.PixelWidth,$decoder.PixelHeight))
$transform.ScaledWidth=[uint32][Math]::Max(1,[Math]::Floor($decoder.PixelWidth*$scale))
$transform.ScaledHeight=[uint32][Math]::Max(1,[Math]::Floor($decoder.PixelHeight*$scale))
$decoded=AwaitOp ($decoder.GetSoftwareBitmapAsync([Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8,[Windows.Graphics.Imaging.BitmapAlphaMode]::Ignore,$transform,[Windows.Graphics.Imaging.ExifOrientationMode]::IgnoreExifOrientation,[Windows.Graphics.Imaging.ColorManagementMode]::DoNotColorManage)) ([Windows.Graphics.Imaging.SoftwareBitmap])
$bitmap=[Windows.Graphics.Imaging.SoftwareBitmap]::Convert($decoded,[Windows.Graphics.Imaging.BitmapPixelFormat]::Gray8)
$decoded.Dispose()
try {
$faces=AwaitOp ($detector.DetectFacesAsync($bitmap)) ([System.Collections.Generic.IList[Windows.Media.FaceAnalysis.DetectedFace]])
$result=@($faces|ForEach-Object {$b=$_.FaceBox;@{x=$b.X/$bitmap.PixelWidth;y=$b.Y/$bitmap.PixelHeight;width=$b.Width/$bitmap.PixelWidth;height=$b.Height/$bitmap.PixelHeight}})
ConvertTo-Json -InputObject $result -Depth 4 -Compress
}finally{$bitmap.Dispose()}
}finally{$stream.Dispose()}
`;
