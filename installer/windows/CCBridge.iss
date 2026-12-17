; CC Bridge MCP — Windows installer (Inno Setup 6)
; Build: node scripts/build.mjs && node scripts/stage.mjs win && ISCC installer\windows\CCBridge.iss
; Per-user install: no administrator rights needed.

#ifndef AppVersion
  #define AppVersion "1.0.0"
#endif
#ifndef StageDir
  #define StageDir "..\..\dist\stage\win"
#endif

[Setup]
AppId={{6C1B7F3E-2D44-4C8B-9A61-CCB41D6E2027}
AppName=CC Bridge MCP
AppVersion={#AppVersion}
AppVerName=CC Bridge MCP {#AppVersion}
AppPublisher=AnasAli16
AppPublisherURL=https://github.com/AnasAli16/cc-bridge-mcp
DefaultDirName={localappdata}\Programs\CC Bridge MCP
DisableDirPage=yes
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
OutputDir=..\..\dist
OutputBaseFilename=CCBridge-MCP-Setup-{#AppVersion}-Windows
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
SetupIconFile=icon.ico
UninstallDisplayIcon={app}\icon.ico
UninstallDisplayName=CC Bridge MCP
LicenseFile=..\..\LICENSE
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
CloseApplications=no

[Languages]
Name: "en"; MessagesFile: "compiler:Default.isl"
Name: "ar"; MessagesFile: "compiler:Languages\Arabic.isl"

[CustomMessages]
en.Scripts=Allow Claude to run its own scripts inside the Adobe apps (recommended; each run still needs your approval in Claude)
ar.Scripts=السماح لـ Claude بتشغيل سكربتاته الخاصة داخل برامج أدوبي (مستحسن؛ كل تشغيل يحتاج موافقتك في Claude)
en.Setting=Connecting Claude and installing the Adobe panels…
ar.Setting=جارٍ ربط Claude وتثبيت لوحات أدوبي…
en.Done=CC Bridge is installed.%n%n1. Restart Claude (quit it from the tray icon and open it again).%n2. Premiere Pro: open Window › UXP Plugins › CC Bridge once.%n3. Photoshop: open Plugins › CC Bridge once.%n4. After Effects and Illustrator: nothing to open.%n%nThen ask Claude, for example: "What is open in Premiere?"
ar.Done=تم تثبيت CC Bridge.%n%n1. أعد تشغيل Claude (أغلقه من أيقونة شريط المهام وافتحه من جديد).%n2. بريمير: افتح Window › UXP Plugins › CC Bridge مرة واحدة.%n3. فوتوشوب: افتح Plugins › CC Bridge مرة واحدة.%n4. أفتر إفكتس وإليستريتور: لا تحتاج شيئاً.%n%nبعدها اسأل Claude مثلاً: «إيش المفتوح في بريمير؟»

[Tasks]
Name: "scripts"; Description: "{cm:Scripts}"

[Files]
Source: "{#StageDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "icon.ico"; DestDir: "{app}"; Flags: ignoreversion

[Run]
Filename: "{app}\node.exe"; Parameters: """{app}\setup.mjs"" install --dir ""{app}"" --scripts {code:ScriptsFlag}"; StatusMsg: "{cm:Setting}"; Flags: runhidden waituntilterminated

[UninstallRun]
Filename: "{app}\node.exe"; Parameters: """{app}\setup.mjs"" uninstall --dir ""{app}"""; Flags: runhidden waituntilterminated; RunOnceId: "CCBridgeUninstall"

[Code]
function ScriptsFlag(Param: String): String;
begin
  if WizardIsTaskSelected('scripts') then Result := 'on' else Result := 'off';
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  if CurStep = ssDone then
    if not WizardSilent then
      MsgBox(CustomMessage('Done'), mbInformation, MB_OK);
end;
