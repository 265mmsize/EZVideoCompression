param([switch]$Publish, [switch]$NoRestore, [string]$OutputName = 'HongsPlayer-0.2.11-win-x64')
. "$PSScriptRoot/common.ps1"
Push-Location $solutionRoot
try {
    if (!$NoRestore) { Invoke-DotNet @('restore', 'NextPlayer.sln', '--locked-mode') }
    Invoke-DotNet @('build', 'NextPlayer.sln', '-c', 'Release', '--no-restore')
    if ($Publish) {
        if ($OutputName -notmatch '^[A-Za-z0-9][A-Za-z0-9_.-]*$') { throw 'OutputName must be a simple directory name' }
        $publishRoot = Join-Path $solutionRoot "artifacts/$OutputName"
        $publishArguments = @('publish', 'src/NextPlayer.Desktop', '-c', 'Release', '-r', 'win-x64', '--self-contained', 'true', '-o', $publishRoot, '-p:PublishSingleFile=false')
        if ($NoRestore) { $publishArguments += '--no-restore' }
        Invoke-DotNet $publishArguments
        & "$PSScriptRoot/licenses.ps1" -PublishRoot $publishRoot
        Copy-Item "$solutionRoot/README.md" "$publishRoot/README.md" -Force
        New-Item -ItemType Directory -Force "$publishRoot/docs", "$publishRoot/tools/ffmpeg", "$publishRoot/licenses/ffmpeg" | Out-Null
        Copy-Item "$solutionRoot/docs/*" "$publishRoot/docs" -Recurse -Force
        foreach ($tool in @('ffmpeg.exe','ffprobe.exe')) { Copy-Item "$repositoryRoot/resources/binaries/win32-x64/$tool" "$publishRoot/tools/ffmpeg" -Force }
        Copy-Item "$repositoryRoot/resources/licenses/ffmpeg/*" "$publishRoot/licenses/ffmpeg" -Recurse -Force
        Copy-Item "$solutionRoot/docs/FFMPEG_NOTICES.md" "$publishRoot/licenses/ffmpeg/NOTICE.md" -Force
        foreach ($name in @('LICENSE.txt','ThirdPartyNotices.txt')) {
            if (Test-Path "$env:DOTNET_ROOT/$name") {
                Copy-Item "$env:DOTNET_ROOT/$name" "$publishRoot/licenses/dotnet-$name" -Force
            }
        }
    }
} finally { Pop-Location }
