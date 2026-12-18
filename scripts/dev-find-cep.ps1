# Developer helper (Windows): show where the CC Bridge CEP extension is installed.
$roots = @("$env:APPDATA\Adobe\CEP\extensions", "${env:ProgramFiles(x86)}\Common Files\Adobe\CEP\extensions", "$env:ProgramFiles\Common Files\Adobe\CEP\extensions")
foreach ($r in $roots) {
  Get-ChildItem -Directory -ErrorAction SilentlyContinue $r | Where-Object { $_.Name -like '*ccbridge*' } | ForEach-Object {
    $_.FullName + "  " + $_.LastWriteTime
    Get-Content (Join-Path $_.FullName 'CSXS\manifest.xml') | Select-String 'Host Name|BundleVersion'
  }
}
