param([Parameter(Mandatory)][string]$CourseRoot)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$source = (Resolve-Path -LiteralPath $CourseRoot).Path
$target = Join-Path $PSScriptRoot '../.data/web-design-kit'
[void][IO.Directory]::CreateDirectory($target)
function Copy-CourseResource([string]$Original, [string]$Name) {
  $file = Join-Path $source $Original
  $dest = Join-Path $target $Name
  if (-not (Test-Path -LiteralPath $dest)) { [IO.File]::Copy($file,$dest) }
  if ((Get-FileHash -LiteralPath $dest).Hash -ne (Get-FileHash -LiteralPath $file).Hash) { throw "Different version of $Name already staged" }
}
Copy-CourseResource 'Web Design from Scratch - Curriculum.pdf' 'web-design-curriculum.pdf'
Copy-CourseResource 'Web Design from Scratch - Student Toolkit.zip' 'web-design-toolkit.zip'
$archive = [IO.Compression.ZipFile]::OpenRead((Join-Path $target 'web-design-toolkit.zip'))
try {
  foreach ($number in 1..11) {
    $id = $number.ToString('00')
    $item = @($archive.Entries | Where-Object FullName -Like "Printable resources/$id - *.pdf")
    if ($item.Count -ne 1) { throw "Missing or duplicate worksheet $id" }
    $file = Join-Path $target "web-design-$id.pdf"
    if (-not (Test-Path -LiteralPath $file)) { [IO.Compression.ZipFileExtensions]::ExtractToFile($item[0],$file) }
    $stream = $item[0].Open()
    try { if ((Get-FileHash -InputStream $stream).Hash -ne (Get-FileHash -LiteralPath $file).Hash) { throw "Worksheet mismatch $id" } } finally { $stream.Dispose() }
  }
} finally { $archive.Dispose() }
foreach ($key in 'deployment','test-log') {
  $name = if ($key -eq 'deployment') { '6.4 - Deployment prompt (adapted).txt' } else { 'Website test log.html' }
  $file = Join-Path $target "web-design-$key.zip"
  $original = Join-Path $source $name
  if (-not (Test-Path -LiteralPath $file)) { Compress-Archive -LiteralPath $original -DestinationPath $file }
  $zip = [IO.Compression.ZipFile]::OpenRead($file)
  try {
    if ($zip.Entries.Count -ne 1) { throw "Unexpected ZIP contents for $key" }
    $stream = $zip.Entries[0].Open()
    try { if ((Get-FileHash -InputStream $stream).Hash -ne (Get-FileHash -LiteralPath $original).Hash) { throw "Different version of $key already staged" } } finally { $stream.Dispose() }
  } finally { $zip.Dispose() }
}
Write-Output 'Verified 15 resources.'
