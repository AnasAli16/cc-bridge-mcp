# Developer helper (Windows): remove every "CC Bridge" entry, printing Adobe's reply each time.
$u = "C:\Program Files\Common Files\Adobe\Adobe Desktop Common\RemoteComponents\UPI\UnifiedPluginInstallerAgent\UnifiedPluginInstallerAgent.exe"
for ($i = 1; $i -le 10; $i++) {
  $out = & $u /remove "CC Bridge" 2>&1 | Out-String
  "--- remove $i (exit $LASTEXITCODE)"
  $out.Trim()
  if ($out -notmatch 'success') { break }
}
"--- left:"
& $u /list all | Select-String -Pattern 'CC Bridge'
