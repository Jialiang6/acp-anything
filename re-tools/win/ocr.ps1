param(
  [Parameter(Mandatory = $true)][string]$ImagePath,
  [string]$Language = "zh-Hans",
  [switch]$Json
)

[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Storage.StorageFile, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Globalization.Language, Windows.Foundation, ContentType = WindowsRuntime]

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]

function Await-Result($op, [type]$type) {
  $task = $asTaskGeneric.MakeGenericMethod($type).Invoke($null, @($op))
  $task.Wait(-1) | Out-Null
  return $task.Result
}

$file = Await-Result ([Windows.Storage.StorageFile]::GetFileFromPathAsync($ImagePath)) ([Windows.Storage.StorageFile])
$stream = Await-Result ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
$decoder = Await-Result ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$bitmap = Await-Result ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])

$lang = New-Object Windows.Globalization.Language($Language)
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang)
if ($null -eq $engine) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages() }
if ($null -eq $engine) { Write-Error "no OCR engine available"; exit 1 }

$result = Await-Result ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
$items = New-Object System.Collections.ArrayList
foreach ($line in $result.Lines) {
  $first = $null
  $last = $null
  foreach ($w in $line.Words) {
    if ($null -eq $first) { $first = $w.BoundingRect }
    $last = $w.BoundingRect
  }
  if ($null -eq $first) { continue }
  $x = [int]$first.X
  $y = [int]$first.Y
  $w = [int]($last.X + $last.Width - $first.X)
  $h = [int]($last.Y + $last.Height - $first.Y)
  if ($Json) {
    $null = $items.Add([ordered]@{ x = $x; y = $y; w = $w; h = $h; text = $line.Text })
  } else {
    Write-Output ("[{0},{1} {2}x{3}] {4}" -f $x, $y, $w, $h, $line.Text)
  }
}
if ($Json) {
  ConvertTo-Json -InputObject @($items) -Compress -Depth 4
}
