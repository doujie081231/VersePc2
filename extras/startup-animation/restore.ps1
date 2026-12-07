param([Parameter(Mandatory=$true)][string]$AppRoot)
$ErrorActionPreference = 'Stop'
$appRoot = [IO.Path]::GetFullPath($AppRoot)
$entry = Join-Path $appRoot 'VersePC2.exe'
$payload = Join-Path $appRoot 'VersePC2.app.exe'
$recordPath = Join-Path $appRoot '.versepc2-splash\installation.json'
if (-not (Test-Path -LiteralPath $recordPath)) { throw 'Startup-layer installation record was not found.' }
$record = Get-Content -LiteralPath $recordPath -Raw | ConvertFrom-Json
if (-not (Test-Path -LiteralPath $payload)) { throw 'The original VersePC2.app.exe payload is missing.' }
$plugin = $record.plugin
if ($plugin) {
  $pluginParent = [IO.Path]::GetFullPath((Split-Path -Parent $plugin))
  $expectedParent = [IO.Path]::GetFullPath((Join-Path $appRoot 'data\plugins'))
  if ($pluginParent -ne $expectedParent -or (Split-Path -Leaf $plugin) -ne 'versepc-startup-personalize') { throw 'Recorded plugin path is outside the expected app directory.' }
}
$running = @(Get-Process -Name 'VersePC2','VersePC2.app' -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $entry -or $_.Path -eq $payload })
if ($running.Count) { throw 'Exit VersePC2 completely before restoring it.' }
if ((Get-FileHash -LiteralPath $entry -Algorithm SHA256).Hash -ne $record.launcherSha256) { throw 'The launcher changed; refusing to replace it.' }
if ((Get-FileHash -LiteralPath $payload -Algorithm SHA256).Hash -ne $record.originalSha256) { throw 'The original executable failed its hash check.' }
$disabled = Join-Path $appRoot ('VersePC2.startup-disabled-'+(Get-Date -Format 'yyyyMMdd-HHmmss')+'.exe')
Move-Item -LiteralPath $entry -Destination $disabled
try { Move-Item -LiteralPath $payload -Destination $entry }
catch { Move-Item -LiteralPath $disabled -Destination $entry; throw }

if ($plugin -and (Test-Path -LiteralPath $plugin)) {
  $previous = $record.previousPluginBackup
  if ($previous -and (Test-Path -LiteralPath $previous)) {
    Remove-Item -LiteralPath $plugin -Recurse -Force
    Copy-Item -LiteralPath $previous -Destination $plugin -Recurse
  } elseif (-not $record.previousPluginBackup) {
    Remove-Item -LiteralPath $plugin -Recurse -Force
  }
}
Write-Output 'Restored the original VersePC2 launcher. User data was left in place.'
