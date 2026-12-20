param([string]$PublishRoot)
. "$PSScriptRoot/common.ps1"
$assetsPath = Join-Path $solutionRoot 'src/NextPlayer.Desktop/obj/project.assets.json'
$assets = Get-Content $assetsPath -Raw | ConvertFrom-Json
$cache = $assets.packageFolders.PSObject.Properties.Name | Select-Object -First 1
$packages = foreach ($entry in $assets.libraries.PSObject.Properties) {
    if ($entry.Value.type -ne 'package') { continue }
    $parts = $entry.Name.Split('/')
    $nuspec = Join-Path $cache "$($parts[0].ToLower())/$($parts[1])/$($parts[0].ToLower()).nuspec"
    [xml]$xml = Get-Content $nuspec -Raw
    $meta = $xml.package.metadata
    [ordered]@{
        id = $parts[0]; version = $parts[1]; license = $meta.license.InnerText
        licenseType = $meta.license.type; licenseUrl = [string]$meta.licenseUrl
        packageUrl = "https://www.nuget.org/packages/$($parts[0])/$($parts[1])"
        contentHash = $entry.Value.sha512
    }
}
$packages | ConvertTo-Json -Depth 4 | Set-Content (Join-Path $solutionRoot 'docs/DEPENDENCIES.json') -Encoding UTF8
if (!$PublishRoot) { $PublishRoot = Join-Path $solutionRoot 'artifacts/NextPlayer-0.2.2-win-x64' }
$notices = Join-Path $PublishRoot 'licenses'
if (Test-Path (Split-Path $notices -Parent)) {
    New-Item -ItemType Directory -Force $notices | Out-Null
    Copy-Item (Join-Path $solutionRoot 'docs/DEPENDENCIES.json') $notices -Force
    Copy-Item (Join-Path $solutionRoot 'docs/THIRD_PARTY_NOTICES.md') $notices -Force
    foreach ($entry in $assets.libraries.PSObject.Properties) {
        if ($entry.Value.type -ne 'package') { continue }
        $parts = $entry.Name.Split('/')
        $package = Join-Path $cache "$($parts[0].ToLower())/$($parts[1])"
        $target = Join-Path $notices ($entry.Name -replace '/', '-')
        New-Item -ItemType Directory -Force $target | Out-Null
        Get-ChildItem $package -File | Where-Object { $_.Name -match 'license|copying|notice|\.nuspec$' } | Copy-Item -Destination $target -Force
    }
}
