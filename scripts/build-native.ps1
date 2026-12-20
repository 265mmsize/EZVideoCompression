param([switch]$Fetch)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$tools = Join-Path $root 'scratchpad/native-tools'
$lock = Get-Content (Join-Path $root 'native/potx/dependencies.lock.json') -Raw | ConvertFrom-Json
$compiler = Join-Path $tools $lock.compiler.directory
$sdk = Join-Path $tools "ffmpeg/$($lock.ffmpeg.directory)"

function Invoke-Checked([string]$Exe, [string[]]$Arguments) {
    & $Exe @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Exe failed with exit code $LASTEXITCODE" }
}
function Download-Checked($Pin, [string]$Destination) {
    if (!(Test-Path -LiteralPath $Destination) -or (Get-FileHash -LiteralPath $Destination -Algorithm SHA256).Hash -ne $Pin.sha256) {
        Invoke-Checked 'curl.exe' @('-fL', '--retry', '2', '-o', $Destination, $Pin.url)
    }
    if ((Get-FileHash -LiteralPath $Destination -Algorithm SHA256).Hash -ne $Pin.sha256) { throw "SHA256 mismatch: $Destination" }
}
if ($Fetch) {
    New-Item -ItemType Directory -Force $tools | Out-Null
    $sevenZip = Join-Path $root 'node_modules/electron-winstaller/vendor/7z.exe'
    if (!(Test-Path $sevenZip)) { $sevenZip = (Get-Command 7z.exe -ErrorAction Stop).Source }
    Download-Checked $lock.compiler (Join-Path $tools 'w64devkit.7z.exe')
    Download-Checked $lock.ffmpeg (Join-Path $tools 'ffmpeg.zip')
    if (!(Test-Path "$compiler/bin/g++.exe")) {
        Invoke-Checked $sevenZip @('x', '-y', "-o$tools", (Join-Path $tools 'w64devkit.7z.exe'))
    }
    if (!(Test-Path "$sdk/include/libavcodec/avcodec.h")) {
        Invoke-Checked $sevenZip @('x', '-y', "-o$tools/ffmpeg", (Join-Path $tools 'ffmpeg.zip'))
    }
}
$cxx = Join-Path $compiler 'bin/g++.exe'
if (!(Test-Path $cxx) -or !(Test-Path "$sdk/include/libavcodec/avcodec.h")) {
    throw 'Native SDK missing. Run scripts/build-native.ps1 -Fetch (requires 7z or npm ci first).'
}
$out = Join-Path $root 'out/native'
New-Item -ItemType Directory -Force $out | Out-Null
$env:Path = "$compiler/bin;$env:Path"
$common = @('-std=c++20', '-O2', '-g', '-Wall', '-Wextra', '-Wpedantic', '-DUNICODE', '-D_UNICODE',
    "-I$root/native/potx/include", "-I$sdk/include", "-L$sdk/lib", '-static-libgcc', '-static-libstdc++', '-municode')
$core = @("$root/native/potx/src/VideoDecoder.cpp", "$root/native/potx/src/PlaybackSession.cpp")
$libs = @('-lavformat', '-lavcodec', '-lavutil', '-lswscale')
Invoke-Checked $cxx ($common + $core + @("$root/native/potx/src/main.cpp", "$root/native/potx/src/D3D11Renderer.cpp") +
    @('-mwindows', '-o', "$out/PotXPlayer.exe") + $libs + @('-ld3d11', '-ldxgi', '-ld3dcompiler', '-lshell32', '-lcomdlg32'))
Invoke-Checked $cxx ($common + $core + @("$root/native/potx/tests/CoreTests.cpp", '-o', "$out/PotXTests.exe") + $libs)
Copy-Item "$sdk/bin/*.dll" $out -Force
$notices = Join-Path $out 'licenses'
New-Item -ItemType Directory -Force $notices | Out-Null
Copy-Item (Join-Path $root 'native/potx/dependencies.lock.json') $notices -Force
Copy-Item (Join-Path $root 'native/potx/README.md') $notices -Force
Get-ChildItem $sdk -File | Where-Object { $_.Name -match 'LICENSE|COPYING' } | Copy-Item -Destination $notices -Force
if (Test-Path "$sdk/doc") { Copy-Item "$sdk/doc" "$notices/ffmpeg" -Recurse -Force }
Write-Host "Built: $out/PotXPlayer.exe"
