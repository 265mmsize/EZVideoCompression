$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$exe = Join-Path $root 'out/native/PotXPlayer.exe'
$tests = Join-Path $root 'out/native/PotXTests.exe'
$ffmpeg = Join-Path $root 'resources/binaries/win32-x64/ffmpeg.exe'
$work = Join-Path $root ('scratchpad/native-test-' + [guid]::NewGuid().ToString('N'))
$media = Join-Path $work (-join ([char[]]@(0xD55C, 0xAE00, 0x20, 0xACBD, 0xB85C)))
New-Item -ItemType Directory -Force $media | Out-Null
function Encode([string[]]$Arguments) {
    & $ffmpeg -hide_banner -loglevel error -nostdin @Arguments
    if ($LASTEXITCODE -ne 0) { throw 'Fixture generation failed' }
}
function Check([bool]$Value, [string]$Message) { if (!$Value) { throw $Message } }
$normal = Join-Path $media 'B frames.mp4'
$offset = Join-Path $media 'offset.mp4'
$rgb = Join-Path $media 'red odd RGB24.avi'
$broken = Join-Path $media 'corrupt.mp4'
$hdr = Join-Path $media 'hdr.mp4'
$interlaced = Join-Path $media 'interlaced.mpg'
$rotated = Join-Path $media 'rotated.mp4'
$long = Join-Path $media 'controls.mp4'
Encode @('-f','lavfi','-i','testsrc2=size=320x180:rate=30:duration=2','-c:v','libx264','-bf','3','-g','30','-pix_fmt','yuv420p',$normal)
Encode @('-i',$normal,'-c','copy','-output_ts_offset','5',$offset)
Encode @('-f','lavfi','-i','color=c=red:size=322x182:rate=30:duration=1','-vf','scale=321:181,format=bgr24','-c:v','rawvideo','-pix_fmt','bgr24',$rgb)
[IO.File]::WriteAllBytes($broken, [byte[]]@(0,1,2,3,4))
Encode @('-i',$normal,'-c:v','libx264','-color_trc','smpte2084','-color_primaries','bt2020','-colorspace','bt2020nc',$hdr)
Encode @('-i',$normal,'-vf','setfield=tff','-c:v','mpeg2video','-flags','+ilme+ildct','-top','1',$interlaced)
Encode @('-i',$normal,'-c','copy','-metadata:s:v:0','rotate=90',$rotated)
Encode @('-stream_loop','5','-i',$normal,'-c','copy',$long)
$before = Get-ChildItem $media -File | Get-FileHash -Algorithm SHA256
& $tests $normal $offset $rgb $broken $hdr $interlaced $rotated
Check ($LASTEXITCODE -eq 0) 'Native core regression failed'

function Smoke([string]$Name, [string]$InputFile, [string[]]$Extra) {
    $report = Join-Path $work "$Name.txt"
    $argv = @(('"' + $InputFile + '"'), '--exit-on-eof', '--report', ('"' + $report + '"')) + $Extra
    $elapsed = [Diagnostics.Stopwatch]::StartNew()
    $process = Start-Process -FilePath $exe -ArgumentList $argv -PassThru
    if (!$process.WaitForExit(20000)) {
        Stop-Process -Id $process.Id -ErrorAction SilentlyContinue
        throw "$Name player did not exit within 20 seconds"
    }
    Check ($process.ExitCode -eq 0) "$Name player failed"
    $content = Get-Content $report -Raw
    if ($Name -eq 'warp-eof') { Check ($elapsed.Elapsed.TotalSeconds -ge 1.8) 'PTS scheduler played a 2-second file too quickly' }
    Check ($content -match 'result=ok') "$Name report failed"
    Write-Host "PASS $Name $($content.Trim() -replace '\r?\n','; ')"
    return $content
}
$snapshot = Join-Path $work 'red.ppm'
$null = Smoke 'd3d-red' $rgb @('--frames','1','--snapshot',('"' + $snapshot + '"'))
$pixels = [IO.File]::ReadAllBytes($snapshot)
$head = [Text.Encoding]::ASCII.GetString($pixels, 0, [Math]::Min(100, $pixels.Length))
$match = [regex]::Match($head, '^P6\n(\d+) (\d+)\n255\n')
Check $match.Success 'Snapshot is not a PPM'
$width = [int]$match.Groups[1].Value; $height = [int]$match.Groups[2].Value
$center = $match.Length + (([int][Math]::Floor($height / 2) * $width + [int][Math]::Floor($width / 2)) * 3)
Check ($pixels[$center] -gt 240 -and $pixels[$center + 1] -lt 10 -and $pixels[$center + 2] -lt 10) 'D3D output RGB channels are incorrect or black'
Write-Host 'PASS rendered red center pixel / backbuffer readback'
$warp = Smoke 'warp-eof' $normal @('--warp')
Check ($warp -match 'warp=1') 'Forced WARP did not activate'
Check ($warp -match 'position=1\.9') 'EOF report lost final B-frame'

Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class PotXWindow {
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr h, int x, int y, int width, int height, bool repaint);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int command);
}
'@
function Wait-Title($Process, [string]$Pattern) {
    $until = [DateTime]::UtcNow.AddSeconds(8)
    do {
        $Process.Refresh()
        if ($Process.HasExited) { throw 'Control test player exited unexpectedly' }
        if ($Process.MainWindowTitle -match $Pattern) { return $Process.MainWindowTitle }
        Start-Sleep -Milliseconds 50
    } while ([DateTime]::UtcNow -lt $until)
    throw "Window title did not match $Pattern : $($Process.MainWindowTitle)"
}
function Send-Key($Process, [int]$Key) {
    $null = [PotXWindow]::PostMessage($Process.MainWindowHandle, 0x100, [IntPtr]$Key, [IntPtr]0)
}
$controlReport = Join-Path $work 'controls.txt'
$control = Start-Process -FilePath $exe -ArgumentList @(('"' + $long + '"'),'--report',('"' + $controlReport + '"')) -PassThru
try {
    $null = Wait-Title $control '\| playing \|'
    Send-Key $control 0x20
    $title = Wait-Title $control 'paused/end'
    $null = $title -match '\| ([0-9.]+) /'; $paused = [double]$Matches[1]
    Start-Sleep -Milliseconds 350
    $control.Refresh(); $null = $control.MainWindowTitle -match '\| ([0-9.]+) /'
    Check ([Math]::Abs([double]$Matches[1] - $paused) -lt 0.02) 'Pause clock drifted'
    Send-Key $control 0x27
    $title = Wait-Title $control 'paused/end \| [5-6]\.'
    Send-Key $control 0x24
    $null = Wait-Title $control 'paused/end \| 0\.00'
    Send-Key $control 0xBB
    $null = Wait-Title $control '1\.25x'
    $null = [PotXWindow]::MoveWindow($control.MainWindowHandle, 80, 80, 640, 480, $true)
    $null = [PotXWindow]::ShowWindow($control.MainWindowHandle, 6)
    Start-Sleep -Milliseconds 100
    $null = [PotXWindow]::ShowWindow($control.MainWindowHandle, 9)
    Send-Key $control 0x20
    $null = Wait-Title $control '\| playing \|'
    Send-Key $control 0x1B
    Check ($control.WaitForExit(10000)) 'Control test shutdown hung'
    Check ($control.ExitCode -eq 0) 'Control test failed'
    Write-Host 'PASS GUI pause/paused-seek/home/speed/resize/minimize/restore/resume/close'
} finally {
    $control.Refresh()
    if (!$control.HasExited) { Stop-Process -Id $control.Id }
}
$replayReport = Join-Path $work 'replay.txt'
$replay = Start-Process -FilePath $exe -ArgumentList @(('"' + $normal + '"'),'--report',('"' + $replayReport + '"')) -PassThru
try {
    $null = Wait-Title $replay 'paused/end \| 2\.00'
    Send-Key $replay 0x20
    $null = Wait-Title $replay '\| playing \| 0\.'
    Send-Key $replay 0x1B
    Check ($replay.WaitForExit(10000)) 'EOF replay shutdown hung'
    Check ($replay.ExitCode -eq 0) 'EOF replay failed'
    Write-Host 'PASS GUI restart after EOF'
} finally {
    $replay.Refresh()
    if (!$replay.HasExited) { Stop-Process -Id $replay.Id }
}

# Existing outputs (including source files) must not be overwritten by diagnostics.
$rejectReport = Join-Path $work 'hdr-error.txt'
$process = Start-Process -FilePath $exe -ArgumentList @(('"' + $hdr + '"'),'--exit-on-eof','--report',('"' + $rejectReport + '"')) -PassThru
if (!$process.WaitForExit(10000)) { Stop-Process -Id $process.Id; throw 'HDR rejection hung' }
Check ($process.ExitCode -eq 1) 'Unsupported HDR must fail'
Check ((Get-Content $rejectReport -Raw) -match 'HDR') 'Missing HDR error details'
$sourceProtectionReport = Join-Path $work 'source-protection.txt'
$process = Start-Process -FilePath $exe -ArgumentList @(('"' + $normal + '"'),'--frames','1','--snapshot',('"' + $normal + '"'),'--report',('"' + $sourceProtectionReport + '"')) -PassThru
if (!$process.WaitForExit(10000)) { Stop-Process -Id $process.Id; throw 'Source protection test hung' }
Check ($process.ExitCode -eq 1) 'Diagnostic output must reject existing source path'
Write-Host 'PASS diagnostic existing-path rejection'
foreach ($hash in $before) { Check ((Get-FileHash $hash.Path -Algorithm SHA256).Hash -eq $hash.Hash) "Source changed: $($hash.Path)" }
Write-Host "PASS source hashes unchanged; artifacts: $work"
