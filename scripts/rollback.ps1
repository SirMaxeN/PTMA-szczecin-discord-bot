param([switch]$ListOnly)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$configPath = Join-Path $projectRoot '.deploy.psd1'
if (!(Test-Path -LiteralPath $configPath)) { throw 'Configure .deploy.psd1 before running rollback.' }
$deployment = Import-PowerShellDataFile -LiteralPath $configPath
foreach ($field in @('HostName', 'UserName', 'IdentityFile', 'RemoteRoot', 'ActivatePath', 'HealthUrl')) {
    if ([string]::IsNullOrWhiteSpace($deployment[$field])) { throw "Missing deployment field: $field" }
}
$remoteRoot = $deployment.RemoteRoot.TrimEnd('/')
$activate = $deployment.ActivatePath
$port = [int]$deployment.Port
if ($port -lt 1 -or $port -gt 65535 -or $remoteRoot -notmatch '^/[a-zA-Z0-9_./-]+$' -or $activate -notmatch '^/[a-zA-Z0-9_./-]+$') {
    throw 'Invalid deployment port or path.'
}
$server = "$($deployment.UserName)@$($deployment.HostName)"
$sshOptions = @('-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes', '-o', 'ConnectTimeout=15', '-o', 'IdentitiesOnly=yes', '-i', $deployment.IdentityFile)
$remoteSource = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'rollback-remote.cjs') -Raw

function Invoke-RemoteRollback {
    param([string]$Action, [string[]]$Arguments)
    $argsText = ($Arguments | ForEach-Object { "'$_'" }) -join ' '
    $command = ". '$activate' && tr -d '\r' | sed '1s/^\(\xEF\xBB\xBF\)*//' | node - '$remoteRoot' '$Action' $argsText"
    $remoteSource | & ssh @sshOptions -p $port $server $command
    if ($LASTEXITCODE -ne 0) { throw "Remote rollback operation failed: $Action." }
}

function Wait-Release {
    param([string]$Release)
    for ($attempt = 0; $attempt -lt 24; $attempt++) {
        try {
            $health = Invoke-RestMethod -Uri $deployment.HealthUrl -TimeoutSec 5
            if ($health.status -eq 'ok' -and $health.release -eq $Release) { return $true }
        } catch {
            # The worker may be restarting.
        }
        Start-Sleep -Seconds 4
    }
    return $false
}

$inventory = (Invoke-RemoteRollback -Action 'list') | ConvertFrom-Json
$current = [string]$inventory.current
if ($current -notmatch '^release-\d{14}$') { throw 'The server did not report a valid release.' }
$versions = @($inventory.releases | Where-Object { $_ -match '^release-\d{14}$' -and $_ -ne $current })
Write-Host "Installed release: $current"
if (!$versions.Count) {
    Write-Host 'No other release archives are available.'
    exit 0
}
for ($index = 0; $index -lt $versions.Count; $index++) {
    Write-Host "$($index + 1). $($versions[$index])"
}
if ($ListOnly) { exit 0 }

do {
    $choice = Read-Host 'Enter a release number or 0 to cancel'
    $number = -1
    $valid = [int]::TryParse($choice, [ref]$number) -and $number -ge 0 -and $number -le $versions.Count
} until ($valid)
if ($number -eq 0) { exit 0 }
$selected = $versions[$number - 1]
Write-Host "Restore $selected (replacing $current)?"
if ((Read-Host 'Type Y to confirm') -ne 'Y') {
    Write-Host 'Rollback cancelled.'
    exit 0
}

$transaction = [Guid]::NewGuid().ToString('N')
$rollbackArguments = @($current, $selected, $transaction)
Invoke-RemoteRollback -Action 'apply' -Arguments $rollbackArguments
Write-Host "Waiting for $selected to start."
if (Wait-Release -Release $selected) {
    Invoke-RemoteRollback -Action 'finish' -Arguments $rollbackArguments
    Write-Host "Verified running release: $selected"
    exit 0
}

Write-Warning "$selected failed its health check. Restoring $current."
Invoke-RemoteRollback -Action 'restore' -Arguments $rollbackArguments
if (!(Wait-Release -Release $current)) {
    throw "Recovery did not pass health checks. Recovery directory retained: .rollback-$transaction."
}
Invoke-RemoteRollback -Action 'finish' -Arguments $rollbackArguments
throw "Rollback to $selected failed. Verified recovery of $current."
