$ErrorActionPreference = 'Stop'
$solutionRoot = Split-Path $PSScriptRoot -Parent
$repositoryRoot = Split-Path $solutionRoot -Parent
$localSdk = Join-Path $repositoryRoot 'scratchpad/dotnet10/dotnet.exe'
if (Test-Path $localSdk) { $dotnet = $localSdk } else { $dotnet = (Get-Command dotnet.exe -ErrorAction Stop).Source }
$env:DOTNET_ROOT = Split-Path $dotnet -Parent
$env:Path = "$env:DOTNET_ROOT;$env:Path"
$env:DOTNET_CLI_TELEMETRY_OPTOUT = '1'
function Invoke-DotNet([string[]]$Arguments) {
    & $dotnet @Arguments
    if ($LASTEXITCODE -ne 0) { throw "dotnet failed ($LASTEXITCODE): $Arguments" }
}
