$ErrorActionPreference = 'Stop'
$repo = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$destination = Join-Path $repo 'scratchpad/dotnet10'
$zip = Join-Path $repo 'scratchpad/dotnet10-sdk.zip'
$expected = '330ddd2665b43cd2e428216a0d8ea1ac7bb19b5434fdc530e62010dc3b52823a620bf95489d628e1ed6f5122401793ee4887cca4a019122361a1231497f632ee'
if (Test-Path "$destination/dotnet.exe") { & "$destination/dotnet.exe" --version; exit $LASTEXITCODE }
New-Item -ItemType Directory -Force $destination | Out-Null
if (!(Test-Path $zip) -or (Get-FileHash $zip -Algorithm SHA512).Hash -ne $expected) {
    curl.exe -fL --retry 2 -o $zip 'https://builds.dotnet.microsoft.com/dotnet/Sdk/10.0.404/dotnet-sdk-10.0.404-win-x64.zip'
    if ($LASTEXITCODE -ne 0) { throw 'SDK download failed' }
}
if ((Get-FileHash $zip -Algorithm SHA512).Hash -ne $expected) { throw 'SDK SHA512 mismatch' }
tar.exe -xf $zip -C $destination
if ($LASTEXITCODE -ne 0) { throw 'SDK extraction failed' }
& "$destination/dotnet.exe" --version
