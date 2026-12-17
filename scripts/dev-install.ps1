# Developer helper (Windows): reinstall the built CC Bridge panels.
# Run after `node scripts/build.mjs`. Creative Cloud must be running.
$ErrorActionPreference = "Continue"
$upia = "C:\Program Files\Common Files\Adobe\Adobe Desktop Common\RemoteComponents\UPI\UnifiedPluginInstallerAgent\UnifiedPluginInstallerAgent.exe"
$dist = Join-Path $PSScriptRoot "..\dist"
& $upia /remove "CC Bridge" | Select-Object -Last 1
& $upia /remove "CC Bridge" | Select-Object -Last 1
& $upia /remove "CC Bridge" | Select-Object -Last 1
Get-ChildItem $dist -Filter "CCBridge-*.ccx" | ForEach-Object {
  & $upia /install $_.FullName | Select-Object -Last 1
}
