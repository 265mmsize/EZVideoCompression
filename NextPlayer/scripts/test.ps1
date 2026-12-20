param([switch]$SkipUI)
. "$PSScriptRoot/common.ps1"
$ffmpeg = Join-Path $repositoryRoot 'resources/binaries/win32-x64/ffmpeg.exe'
if (!(Test-Path $ffmpeg)) { $ffmpeg = (Get-Command ffmpeg.exe -ErrorAction Stop).Source }
$media = Join-Path $solutionRoot 'artifacts/testmedia'
New-Item -ItemType Directory -Force $media | Out-Null
function Encode([string[]]$Arguments) {
    & $ffmpeg -hide_banner -loglevel error -nostdin -y @Arguments
    if ($LASTEXITCODE -ne 0) { throw 'Test media generation failed' }
}
Encode @('-f','lavfi','-i','testsrc2=size=320x180:rate=24:duration=30','-f','lavfi','-i','sine=frequency=440:sample_rate=48000:duration=30','-c:v','libx264','-preset','ultrafast','-bf','3','-pix_fmt','yuv420p','-c:a','aac','-shortest',"$media/sample.mp4")
Encode @('-i',"$media/sample.mp4",'-c','copy',"$media/sample.mkv")
Encode @('-i',"$media/sample.mp4",'-vf',"select='not(mod(n,2))+not(mod(n,5))'",'-fps_mode','vfr','-c:v','libx264','-preset','ultrafast','-bf','3','-c:a','copy',"$media/sample-vfr.mp4")
Encode @('-i',"$media/sample.mp4",'-t','1.5','-c','copy',"$media/short.mp4")
Encode @('-i',"$media/sample.mp4",'-vn','-c:a','pcm_s16le',"$media/sample.wav")
Encode @('-f','lavfi','-i',"nullsrc=s=64x64:r=10:d=0.6,geq=r='if(eq(mod(N,3),0),255,0)':g='if(eq(mod(N,3),1),255,0)':b='if(eq(mod(N,3),2),255,0)'",'-c:v','libx264','-pix_fmt','yuv444p','-bf','2','-g','3','-x264-params','b-adapt=0:scenecut=0',"$media/frames-cfr.mp4")
Encode @('-i',"$media/frames-cfr.mp4",'-vf','setpts=PTS+if(gte(N\,3)\,0.2/TB\,0)+5/TB','-fps_mode','vfr','-c:v','libx264','-pix_fmt','yuv444p','-bf','2','-g','3','-x264-params','b-adapt=0:scenecut=0',"$media/frames-vfr-offset.mp4")
[IO.File]::WriteAllText("$media/sample.srt", "1`n00:00:00,000 --> 00:00:20,000`nPhase 2 subtitle`n", [Text.UTF8Encoding]::new($false))
[IO.File]::WriteAllText("$media/chapters.txt", ";FFMETADATA1`n[CHAPTER]`nTIMEBASE=1/1000`nSTART=0`nEND=5000`ntitle=Start`n[CHAPTER]`nTIMEBASE=1/1000`nSTART=5000`nEND=30000`ntitle=Second`n", [Text.UTF8Encoding]::new($false))
Encode @('-i',"$media/sample.mp4",'-f','lavfi','-i','sine=frequency=880:sample_rate=48000:duration=30','-i',"$media/sample.srt",'-f','ffmetadata','-i',"$media/chapters.txt",'-map','0:v:0','-map','0:a:0','-map','1:a:0','-map','2:0','-map_chapters','3','-c:v','copy','-c:a','aac','-c:s','mov_text',"$media/multitrack.mp4")
[IO.File]::WriteAllText("$media/corrupt.mp4", 'not a valid media file')
$env:NEXTPLAYER_MEDIA_DIR = $media
$env:NEXTPLAYER_EXE = Join-Path $solutionRoot 'src/NextPlayer.Desktop/bin/Release/net10.0-windows/HongsPlayer.exe'
$hashes = Get-ChildItem $media -File | Get-FileHash -Algorithm SHA256
Push-Location $solutionRoot
try {
    Invoke-DotNet @('test', 'tests/NextPlayer.UnitTests', '-c', 'Release', '--logger', 'trx', '--results-directory', 'TestResults/Unit')
    Invoke-DotNet @('test', 'tests/NextPlayer.IntegrationTests', '-c', 'Release', '--logger', 'trx', '--results-directory', 'TestResults/Integration')
    if (!$SkipUI) {
        Invoke-DotNet @('build', 'src/NextPlayer.Desktop', '-c', 'Release')
        Invoke-DotNet @('test', 'tests/NextPlayer.UITests', '-c', 'Release', '--logger', 'trx', '--results-directory', 'TestResults/UI')
    }
    foreach ($hash in $hashes) { if ((Get-FileHash $hash.Path -Algorithm SHA256).Hash -ne $hash.Hash) { throw "Source modified: $($hash.Path)" } }
    Write-Host 'Source fixture hashes unchanged.'
} finally { Pop-Location }
