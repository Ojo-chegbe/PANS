param()
$ErrorActionPreference = 'Stop'
$pansWorkspace = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$pansEnvPath = Join-Path $pansWorkspace '.env.local'
$pansSecureKey = Read-Host 'Paste the Paystack TEST secret key (sk_test_; input is hidden)' -AsSecureString
$pansKeyPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($pansSecureKey)
$pansSigningPointer = [IntPtr]::Zero
try {
  $pansKey = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pansKeyPointer)
  if ($pansKey -notmatch '^sk_test_[A-Za-z0-9_-]+$') { throw 'Only a Paystack test key is accepted. Nothing was saved.' }
  $pansSecureSigning = Read-Host 'Paste the TEST webhook signing secret (whsec_), or press Enter if not activated' -AsSecureString
  $pansSigningPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($pansSecureSigning)
  $pansSigning = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pansSigningPointer)
  if ($pansSigning -and $pansSigning -notmatch '^whsec_[A-Za-z0-9_-]+$') { throw 'The signing secret must start with whsec_. Nothing was saved.' }
  $pansEnv = if (Test-Path -LiteralPath $pansEnvPath) { [IO.File]::ReadAllText($pansEnvPath) } else { '' }
  $pansSettings = [ordered]@{
    PAYSTACK_MODE = 'test'
    PAYSTACK_LIVE_ENABLED = '0'
    PAYSTACK_SECRET_KEY = $pansKey
    PAYSTACK_WEBHOOK_SECRET = $pansSigning
  }
  foreach ($pansSetting in $pansSettings.Keys) {
    $pansPattern = '(?m)^\s*(?:export\s+)?' + [regex]::Escape($pansSetting) + '\s*=.*$'
    $pansLine = $pansSetting + '=' + $pansSettings[$pansSetting]
    if ([regex]::IsMatch($pansEnv, $pansPattern)) {
      $pansEnv = [regex]::Replace($pansEnv, $pansPattern, [System.Text.RegularExpressions.MatchEvaluator]{ param($pansMatch) $pansLine })
    } else { $pansEnv = $pansEnv.TrimEnd("`r", "`n") + "`r`n" + $pansLine + "`r`n" }
  }
  [IO.File]::WriteAllText($pansEnvPath, $pansEnv, [Text.UTF8Encoding]::new($false))
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pansKeyPointer)
  if ($pansSigningPointer -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pansSigningPointer) }
  $pansKey = $null
  $pansSigning = $null
  $pansSecureKey.Dispose()
  if ($pansSecureSigning) { $pansSecureSigning.Dispose() }
}
Write-Output 'Test payment settings saved in the ignored .env.local file. Restart the app. Live payments remain disabled.'
