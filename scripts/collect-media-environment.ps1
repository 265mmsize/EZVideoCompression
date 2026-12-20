param([string]$MediaFile)
$ErrorActionPreference = 'Stop'
$report = [ordered]@{
    CapturedAt = (Get-Date).ToUniversalTime().ToString('o')
    GPU = @(Get-CimInstance Win32_VideoController | Select-Object Name, DriverVersion, VideoProcessor)
    Audio = @(Get-CimInstance Win32_SoundDevice | Select-Object Name, Status)
    Streams = @()
    Limits = 'Device inventory and stream metadata do not prove GPU decoding, HDR output, channel mapping or speaker audibility.'
}
if ($MediaFile) {
    $inputFile = (Resolve-Path -LiteralPath $MediaFile).Path
    $probe = Join-Path $PSScriptRoot '../resources/binaries/win32-x64/ffprobe.exe'
    $probeJson = & $probe -v error -show_entries 'stream=index,codec_type,codec_name,profile,pix_fmt,bits_per_raw_sample,color_range,color_space,color_transfer,color_primaries,sample_rate,channels,channel_layout' -of json -i $inputFile
    if ($LASTEXITCODE -ne 0) { throw 'Media probe failed.' }
    $report.Streams = @((($probeJson -join "`n") | ConvertFrom-Json).streams)
}
$report | ConvertTo-Json -Depth 6
