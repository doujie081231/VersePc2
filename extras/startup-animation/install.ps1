param([Parameter(Mandatory=$true)][string]$AppRoot)
$ErrorActionPreference = 'Stop'
$appRoot = [IO.Path]::GetFullPath($AppRoot)
$entry = Join-Path $appRoot 'VersePC2.exe'
$payload = Join-Path $appRoot 'VersePC2.app.exe'
$data = Join-Path $appRoot 'data'
$support = Join-Path $appRoot '.versepc2-splash'
$pluginRoot = Join-Path $data 'plugins'
$plugin = Join-Path $pluginRoot 'versepc-startup-personalize'
$recordPath = Join-Path $support 'installation.json'
$built = Join-Path $PSScriptRoot 'launcher\dist\VersePC2.StartupLayer.exe'
if (-not (Test-Path -LiteralPath $built)) { throw 'Build the startup layer first with launcher/build.ps1.' }
if (-not (Test-Path -LiteralPath $entry)) { throw 'VersePC2.exe was not found in AppRoot.' }
$running = @(Get-Process -Name 'VersePC2','VersePC2.app' -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $entry -or $_.Path -eq $payload })
if ($running.Count) { throw 'Exit VersePC2 completely before installing.' }

$update = Test-Path -LiteralPath $recordPath
$existing = $null
$launcherChanged = $false
if ($update) {
  $existing = Get-Content -LiteralPath $recordPath -Raw | ConvertFrom-Json
  $entryHash = (Get-FileHash -LiteralPath $entry -Algorithm SHA256).Hash
  if ($entryHash -ne $existing.launcherSha256) {
    # 新版本构建（如 build-portable）会把 VersePC2.exe 覆盖成新的主程序，
    # 旧外壳已经被替换掉：把当前新的主程序当作新 payload 接管，而不是直接拒绝。
    $entryInfo = Get-Item -LiteralPath $entry
    if ($entryInfo.Length -lt 1MB) { throw 'The installed launcher changed and does not look like a full application build; refusing to replace it.' }
    $launcherChanged = $true
  } elseif (-not (Test-Path -LiteralPath $payload)) {
    throw 'The original VersePC2.app.exe payload is missing.'
  }
} elseif (Test-Path -LiteralPath $payload) {
  throw 'VersePC2.app.exe already exists but there is no installation record; inspect the app before continuing.'
}

$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backup = Join-Path $support ('before-startup-animation-'+$stamp)
New-Item -ItemType Directory -Path $backup -Force | Out-Null
$originalHash = if ($update -and -not $launcherChanged) {
  $existing.originalSha256
} else {
  (Get-FileHash -LiteralPath $entry -Algorithm SHA256).Hash
}
$previousLauncherHash = if ($update) { $existing.launcherSha256 } else { $null }
$pluginBackup = $null
if (Test-Path -LiteralPath $plugin) {
  $pluginBackup = Join-Path $backup 'versepc-startup-personalize'
  Copy-Item -LiteralPath $plugin -Destination $pluginBackup -Recurse
}
$staged = Join-Path $appRoot 'VersePC2.startup-new.exe'
Copy-Item -LiteralPath $built -Destination $staged
$launcherHash = (Get-FileHash -LiteralPath $built -Algorithm SHA256).Hash
if ((Get-FileHash -LiteralPath $staged -Algorithm SHA256).Hash -ne $launcherHash) { throw 'Staged launcher verification failed.' }

if (-not $update) {
  Copy-Item -LiteralPath $entry -Destination (Join-Path $backup 'VersePC2.original.exe')
  Move-Item -LiteralPath $entry -Destination $payload
} elseif ($launcherChanged) {
  # 新主程序即为当前 entry：旧 payload 留档后替换为新主程序
  if (Test-Path -LiteralPath $payload) {
    Move-Item -LiteralPath $payload -Destination (Join-Path $backup 'VersePC2.previous.app.exe') -Force
  }
  Move-Item -LiteralPath $entry -Destination $payload
}
try { Move-Item -LiteralPath $staged -Destination $entry }
catch {
  if ((-not $update -or $launcherChanged) -and (Test-Path -LiteralPath $payload)) { Move-Item -LiteralPath $payload -Destination $entry }
  throw
}

New-Item -ItemType Directory -Path $pluginRoot -Force | Out-Null
New-Item -ItemType Directory -Path $plugin -Force | Out-Null
Get-ChildItem -LiteralPath (Join-Path $PSScriptRoot 'plugin') -Force | Copy-Item -Destination $plugin -Recurse -Force
$record = [ordered]@{
  installedAt = if ($update) { $existing.installedAt } else { (Get-Date).ToString('yyyy-MM-ddTHH:mm:sszzz') }
  updatedAt = (Get-Date).ToString('yyyy-MM-ddTHH:mm:sszzz')
  mode = 'native-transparent-startup-layer'
  launcher = $entry
  launcherSha256 = $launcherHash
  originalApplication = $payload
  originalSha256 = $originalHash
  originalBackup = if ($update) { $existing.originalBackup } else { Join-Path $backup 'VersePC2.original.exe' }
  previousLauncherSha256 = $previousLauncherHash
  previousPluginBackup = $pluginBackup
  plugin = $plugin
  sourceDirectory = $PSScriptRoot
  dataDirectory = $data
  startupLayerVersion = '1.9.8.4'
  defaultLogoSizeResetPx = 120
}
$record | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $recordPath -Encoding utf8
$record | ConvertTo-Json -Depth 8
