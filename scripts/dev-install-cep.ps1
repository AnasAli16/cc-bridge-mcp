# Developer helper (Windows): copy the CC Bridge CEP extension (Audition and
# Media Encoder) into the user's CEP extensions folder. Unsigned, so it loads only
# when PlayerDebugMode is on; releases install a signed .zxp instead.
$src = Join-Path $PSScriptRoot "..\panels\cep"
$dst = Join-Path $env:APPDATA "Adobe\CEP\extensions\com.ccbridge.cep"
New-Item -ItemType Directory -Force $dst | Out-Null
Copy-Item -Recurse -Force (Join-Path $src "*") $dst
Get-ChildItem -Recurse $dst | Select-Object FullName
