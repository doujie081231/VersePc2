$ErrorActionPreference = 'Stop'
$launcherRoot = $PSScriptRoot
$repoRoot = [IO.Path]::GetFullPath((Join-Path $launcherRoot '..\..\..'))
$framework = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
$iconPath = Join-Path $repoRoot 'src-tauri\icons\icon.png'
$output = Join-Path $launcherRoot 'dist'
New-Item -ItemType Directory -Path $output -Force | Out-Null

Add-Type -AssemblyName System.Drawing
$iconSource = [Drawing.Image]::FromFile($iconPath)
$images = @()
foreach ($size in @(16,32,48,256)) {
  $bitmap = New-Object Drawing.Bitmap($size,$size)
  $graphics = [Drawing.Graphics]::FromImage($bitmap)
  $graphics.InterpolationMode = [Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $graphics.DrawImage($iconSource,0,0,$size,$size)
  $stream = New-Object IO.MemoryStream
  $bitmap.Save($stream,[Drawing.Imaging.ImageFormat]::Png)
  $images += ,@($size,$stream.ToArray())
  $graphics.Dispose(); $bitmap.Dispose(); $stream.Dispose()
}
$iconSource.Dispose()
$iconPathOut = Join-Path $output 'logo.ico'
$file = [IO.File]::Create($iconPathOut)
$writer = New-Object IO.BinaryWriter($file)
$writer.Write([uint16]0); $writer.Write([uint16]1); $writer.Write([uint16]$images.Count)
$offset = 6+16*$images.Count
foreach ($entry in $images) {
  $size = if ($entry[0] -eq 256) {0} else {$entry[0]}
  $writer.Write([byte]$size); $writer.Write([byte]$size); $writer.Write([byte]0); $writer.Write([byte]0)
  $writer.Write([uint16]1); $writer.Write([uint16]32); $writer.Write([uint32]$entry[1].Length); $writer.Write([uint32]$offset)
  $offset += $entry[1].Length
}
foreach ($entry in $images) { $writer.Write([byte[]]$entry[1]) }
$writer.Dispose(); $file.Dispose()

$references = @('System.dll','System.Core.dll','System.Drawing.dll','System.Web.Extensions.dll','System.Xaml.dll','WPF\WindowsBase.dll','WPF\PresentationCore.dll','WPF\PresentationFramework.dll') | ForEach-Object { '/reference:'+(Join-Path $framework $_) }
$manifest = Join-Path $launcherRoot 'app.manifest'
$exe = Join-Path $output 'VersePC2.StartupLayer.exe'
& (Join-Path $framework 'csc.exe') /nologo /target:winexe /platform:x64 /optimize+ /utf8output ('/win32manifest:'+$manifest) ('/win32icon:'+$iconPathOut) ('/out:'+$exe) @references (Join-Path $launcherRoot 'VerseSplash.cs') (Join-Path $launcherRoot 'CustomAnimation.cs')
if ($LASTEXITCODE -ne 0) { throw 'Startup-layer compilation failed.' }
Get-FileHash -LiteralPath $exe -Algorithm SHA256
