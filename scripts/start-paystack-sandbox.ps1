$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
$Host.UI.RawUI.WindowTitle = 'PANS - Paystack TEST checkout'
$status = Join-Path (Get-Location) '.data\paystack-sandbox-status.txt'
function Set-SandboxStatus ([string]$State) {
  Set-Content -LiteralPath $status -Value $State -Encoding ASCII
}
Write-Host 'PANS | Web Design | TEST ONLY' -ForegroundColor Cyan
Write-Host 'No real money. Sample order NGN 2,500. No live student account changes.'
Write-Host 'Test mode > Developers > API configuration. Use the Copy button for a test secret or restricted test key.'
Write-Host 'Input is hidden. Press Enter on an empty line to cancel.'
function Get-TestKeyIssue ([string]$Value) {
  if ($Value -match '^(sk|rk|pk)_live_') {return 'Live keys are blocked. Switch to test mode.'}
  if ($Value -match '^pk_') {return 'That is a public key. Copy the Test Secret Key instead.'}
  if ($Value -match '^whsec_') {return 'That is a webhook signing secret. Copy the Test Secret Key instead.'}
  if ($Value -match '\*{3}|\.\.\.') {return 'This looks masked. Use the Copy button for the full key.'}
  if ($Value -cnotmatch '^(sk|rk)_test_[!-~]+$') {return 'Copy the complete sk_test_ or rk_test_ key only, without labels or spaces.'}
}
Set-SandboxStatus 'WAITING_FOR_TEST_KEY'
while ($true) {
  $secure = Read-Host 'Test key' -AsSecureString
  $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try {
    $key = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr).Trim().Trim([char[]]@(34,39,8203,65279)).Trim()
  } finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
    $secure.Dispose()
  }
  if (!$key) {Set-SandboxStatus 'CANCELLED'; return}
  $issue = Get-TestKeyIssue $key
  if (!$issue) {break}
  $key = $null
  Write-Host $issue -ForegroundColor Yellow
}
try {
  Set-SandboxStatus 'PREPARING'
  Write-Host 'Preparing a temporary course. Please leave this window open.'
  $reason = 'STOPPED'
  $key | & .\node_modules\node\bin\node.exe --import tsx scripts/paystack-sandbox.ts | ForEach-Object {
    if ($_ -match '^OPEN (http://127\.0\.0\.1:[0-9]+/start)$') {
      $url = $Matches[1]
      Set-SandboxStatus 'WAITING_FOR_TEST_PAYMENT'
      Write-Host 'Choose a successful TEST payment in the browser. Never enter real card or bank details.' -ForegroundColor Yellow
      Write-Host $url
      Start-Process -FilePath $url
    } elseif ($_ -match '^STOPPED ([A-Z0-9_]+)$') {
      $reason = 'STOPPED_' + $Matches[1]
      Write-Host $reason -ForegroundColor Yellow
    } elseif ($_ -match '^VERIFIED ') {
      Set-SandboxStatus 'VERIFIED'
      Write-Host $_ -ForegroundColor Green
    } elseif ($_ -match '^CLEANED ') {
      Write-Host $_
    }
  }
  if ($LASTEXITCODE -ne 0) { Set-SandboxStatus $reason; throw 'Test did not finish. No live payment was enabled.' }
  Set-SandboxStatus 'VERIFIED_AND_CLEANED'
} finally { $key = $null }
