$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $projectRoot
$configurationPath = Join-Path $projectRoot '.deploy.psd1'
if (!(Test-Path -LiteralPath $configurationPath)) { throw 'Copy .deploy.example.psd1 to .deploy.psd1 and configure your host.' }
$deployment = Import-PowerShellDataFile -LiteralPath $configurationPath
foreach ($field in @('HostName', 'UserName', 'IdentityFile', 'RemoteRoot', 'ActivatePath', 'HealthUrl')) {
    if ([string]::IsNullOrWhiteSpace($deployment[$field])) { throw "Missing deployment field: $field" }
}
$sshOptions = @('-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes', '-o', 'ConnectTimeout=15', '-o', 'IdentitiesOnly=yes', '-i', $deployment.IdentityFile)
$server = "$($deployment.UserName)@$($deployment.HostName)"
$remoteRoot = $deployment.RemoteRoot.TrimEnd('/')
$sshPort = [int]$deployment.Port
if ($sshPort -lt 1 -or $sshPort -gt 65535 -or $remoteRoot -notmatch '^/[a-zA-Z0-9_./-]+$' -or $deployment.ActivatePath -notmatch '^/[a-zA-Z0-9_./-]+$') { throw 'Invalid deployment port or path.' }
& npm run build:activity
if ($LASTEXITCODE -ne 0) { throw 'Activity build failed.' }
& npm test
if ($LASTEXITCODE -ne 0) { throw 'Tests failed. No deployment files were uploaded.' }
$release = 'release-' + [DateTime]::UtcNow.ToString('yyyyMMddHHmmss')
$artifactDirectory = Join-Path $projectRoot 'local-artifacts'
New-Item -ItemType Directory -Path $artifactDirectory -Force | Out-Null
$archive = Join-Path $artifactDirectory "$release.tar.gz"
& tar -czf $archive app.js startup.cjs package.json package-lock.json src scripts activity public/activity tools/observing-map-data.js tools/observing-map-light.js tools/observing-map-regions.js tools/observing-map-streets.js
if ($LASTEXITCODE -ne 0) { throw 'Packaging failed.' }
& scp @sshOptions -P $sshPort $archive "${server}:${remoteRoot}/$release.tar.gz"
if ($LASTEXITCODE -ne 0) { throw 'Upload failed.' }
$remoteScript = @'
set -e
ROOT=__ROOT__
test -d "$ROOT/app"
LOCK="$ROOT/.release-operation"
mkdir "$LOCK"
trap 'rmdir "$LOCK"' 0
mkdir -p "$ROOT/backups"
chmod 700 "$ROOT/backups"
tar --exclude=node_modules --exclude=.env --exclude=tmp --exclude=logs -czf "$ROOT/backups/code-__RELEASE__.tar.gz" -C "$ROOT/app" .
tar -xzf "$ROOT/__RELEASE__.tar.gz" -C "$ROOT/app"
cd "$ROOT/app"
. __ACTIVATE__
npm ci --omit=dev --ignore-scripts
mkdir -p tmp
mkdir -p config
printf '{"release":"__RELEASE__"}' > config/release.json
node --input-type=module -e 'import fs from "node:fs"; fs.writeFileSync("tmp/reload-request.json",JSON.stringify({id:"__RELEASE__",action:"restart",expires:Date.now()+600000}),{mode:0o600});'
touch tmp/restart.txt
'@
$remoteScript = $remoteScript.Replace('__RELEASE__', $release).Replace('__ROOT__', $remoteRoot).Replace('__ACTIVATE__', $deployment.ActivatePath)
# Windows PowerShell prefixes piped native input with one or more UTF-8 BOMs, which
# breaks the first shell line (set -e). Strip them remotely before running the script.
$remoteScript | & ssh @sshOptions -p $sshPort $server "tr -d '\r' | sed '1s/^\(\xEF\xBB\xBF\)*//' | sh -s"
if ($LASTEXITCODE -ne 0) { throw 'Remote deployment failed.' }
Write-Host 'Source uploaded. Waiting for the running release to be verified.'
$verified = $false
for ($attempt = 0; $attempt -lt 24; $attempt++) {
    try {
        $health = Invoke-RestMethod -Uri $deployment.HealthUrl -TimeoutSec 5
        if ($health.status -eq 'ok' -and $health.release -eq $release) {
            $verified = $true
            break
        }
    } catch {
        # A restarting worker may fail the health check until the next attempt.
    }
    Start-Sleep -Seconds 4
}
if (!$verified) { throw "Health check did not confirm $release. Release archives were retained." }
Write-Host "Verified running release: $release"
& ssh @sshOptions -p $sshPort $server ". '$($deployment.ActivatePath)' && node '$remoteRoot/app/scripts/prune-releases.cjs' '$remoteRoot' '$release'"
if ($LASTEXITCODE -ne 0) { throw "Release $release is live, but archive retention failed." }
