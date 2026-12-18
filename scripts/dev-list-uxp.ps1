# Developer helper (Windows): list the CC Bridge entries in Adobe's UXP plugin registry,
# and the plugin folders on disk.
foreach ($f in Get-ChildItem "$env:APPDATA\Adobe\UXP\PluginsInfo\v1\*.json") {
  $j = Get-Content $f.FullName -Raw | ConvertFrom-Json
  foreach ($p in $j.plugins) { if ($p.pluginId -like '*ccbridge*') { "$($f.Name): $($p.pluginId) $($p.versionString) $($p.status) $($p.path)" } }
}
Get-ChildItem -Directory -ErrorAction SilentlyContinue "$env:APPDATA\Adobe\UXP\Plugins\External" | Where-Object { $_.Name -like '*ccbridge*' } | ForEach-Object { "folder: " + $_.Name }
