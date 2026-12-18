# Developer helper (Windows): show what Adobe's plugin installer knows about CC Bridge.
$u = "C:\Program Files\Common Files\Adobe\Adobe Desktop Common\RemoteComponents\UPI\UnifiedPluginInstallerAgent\UnifiedPluginInstallerAgent.exe"
& $u /list all | Select-String -Pattern 'CC Bridge|ccbridge'
