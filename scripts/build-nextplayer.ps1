$ErrorActionPreference = 'Stop'
$repositoryRoot = Split-Path $PSScriptRoot -Parent
# Publish the source into the Electron resource staging folder; no copied prebuilt attachment.
& "$repositoryRoot/NextPlayer/scripts/build.ps1" -Publish -OutputName 'HongsPlayer-VideoSlim-win-x64'
$sourceRoot = Join-Path $repositoryRoot 'NextPlayer/artifacts/HongsPlayer-VideoSlim-win-x64'
$targetRoot = Join-Path $repositoryRoot 'out/nextplayer'
New-Item -ItemType Directory -Force $targetRoot | Out-Null
Copy-Item "$sourceRoot/*" $targetRoot -Recurse -Force
# Only obsolete generated entrypoint files; user data and internal library assemblies stay intact.
foreach ($legacyName in @('NextPlayer.exe','NextPlayer.dll','NextPlayer.deps.json','NextPlayer.runtimeconfig.json','NextPlayer.pdb')) {
    $legacyFile = Join-Path $targetRoot $legacyName
    if (Test-Path -LiteralPath $legacyFile) { Remove-Item -LiteralPath $legacyFile -Force }
}
foreach ($name in @('HongsPlayer.exe','HongsPlayer.dll','coreclr.dll','libvlc/win-x64/libvlc.dll','tools/ffmpeg/ffmpeg.exe','tools/ffmpeg/ffprobe.exe')) {
    if (!(Test-Path -LiteralPath (Join-Path $targetRoot $name))) { throw "HongsPlayer payload missing: $name" }
}
Write-Host "VideoSlim player staged at $targetRoot"
