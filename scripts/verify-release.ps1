param(
    [Parameter(Mandatory = $true)][string]$Directory,
    [switch]$RequireSignature
)
$ErrorActionPreference = 'Stop'
$releaseDirectory = (Resolve-Path -LiteralPath $Directory).Path
$packages = @(Get-ChildItem -LiteralPath $releaseDirectory -Filter '*.exe' -File)
if ($packages.Count -eq 0) { throw 'No release executables found.' }
$results = foreach ($package in $packages) {
    $sidecar = $package.FullName + '.sha256'
    if (-not (Test-Path -LiteralPath $sidecar -PathType Leaf)) { throw "Missing hash: $($package.Name)" }
    $line = (Get-Content -LiteralPath $sidecar -Raw).Trim()
    if ($line -notmatch '^([A-Fa-f0-9]{64})\s+(.+)$') { throw "Invalid hash file: $sidecar" }
    $expectedHash = $Matches[1]
    if ($Matches[2] -cne $package.Name) { throw "Hash filename mismatch: $sidecar" }
    $actualHash = (Get-FileHash -LiteralPath $package.FullName -Algorithm SHA256).Hash
    if ($actualHash -ne $expectedHash) { throw "Hash mismatch: $($package.Name)" }
    $signature = Get-AuthenticodeSignature -LiteralPath $package.FullName
    if ($RequireSignature -and $signature.Status -ne 'Valid') { throw "Release signature required: $($package.Name) ($($signature.Status))" }
    [pscustomobject]@{ File = $package.Name; SHA256 = $actualHash; Signature = [string]$signature.Status }
}
$results | ConvertTo-Json
