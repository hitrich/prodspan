; Build with scripts/windows-installer.ps1 after packaging Electron for win32-x64.
#ifndef ProductVersion
  #error Missing the desktop package version.
#endif

[Setup]
AppId=app.prodspan.desktop
AppName=ProdSpan
AppVersion={#ProductVersion}
AppPublisher=ProdSpan contributors
AppPublisherURL=https://github.com/hitrich/prodspan
AppSupportURL=https://github.com/hitrich/prodspan/issues
AppUpdatesURL=https://github.com/hitrich/prodspan/releases/latest
VersionInfoVersion={#ProductVersion}.0
VersionInfoDescription=ProdSpan desktop installer
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
PrivilegesRequired=lowest
DefaultDirName={userpf}\ProdSpan
DisableWelcomePage=yes
DisableDirPage=yes
DisableProgramGroupPage=yes
CloseApplications=yes
CloseApplicationsFilter=ProdSpan.exe
RestartApplications=no
WizardStyle=modern dynamic
SetupIconFile=..\build-icons\icon.ico
WizardSmallImageFile=..\assets\mark.png
WizardImageFile=..\assets\mark.png
UninstallDisplayName=ProdSpan
UninstallDisplayIcon={app}\ProdSpan.exe
OutputDir=..\dist
OutputBaseFilename=ProdSpan-Windows-x64-Setup
Compression=lzma2/fast
SolidCompression=yes

[Messages]
WizardReady=Install ProdSpan
ReadyLabel1=ProdSpan will be installed for your Windows account.
ReadyLabel2b=Choose Install to add ProdSpan to your Start menu and desktop.
FinishedHeadingLabel=ProdSpan is ready
FinishedLabel=Start with an idea or bring in customer feedback. Your workspace stays on this computer and connects to your local AI CLI or model.%n%nYou can start offline without an account.

[Files]
Source: "..\dist\ProdSpan-win32-x64\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs
Source: "..\LICENSE"; DestDir: "{app}"; DestName: "ProdSpan-LICENSE.txt"; Flags: ignoreversion
Source: "..\..\NOTICE"; DestDir: "{app}"; DestName: "ProdSpan-NOTICE.txt"; Flags: ignoreversion
Source: "..\assets\Inter-LICENSE.txt"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{userprograms}\ProdSpan"; Filename: "{app}\ProdSpan.exe"; AppUserModelID: "app.prodspan.desktop"
Name: "{userdesktop}\ProdSpan"; Filename: "{app}\ProdSpan.exe"; AppUserModelID: "app.prodspan.desktop"

[Run]
Filename: "{app}\ProdSpan.exe"; Description: "Open ProdSpan"; Flags: postinstall nowait skipifsilent

[Code]
function InitializeSetup(): Boolean;
var
  Previous: String;
  Installed, Candidate: Int64;
begin
  Result := True;
  if RegQueryStringValue(HKCU, 'Software\Microsoft\Windows\CurrentVersion\Uninstall\app.prodspan.desktop_is1',
      'DisplayVersion', Previous) and StrToVersion(Previous, Installed) and
      StrToVersion('{#ProductVersion}', Candidate) and (ComparePackedVersion(Installed, Candidate) > 0) then
  begin
    SuppressibleMsgBox('You already have a newer version of ProdSpan. Open it from the Start menu.',
      mbInformation, MB_OK, IDOK);
    Result := False;
  end;
end;

procedure InitializeWizard();
begin
  { Center the square Span artwork in the tall finish-page illustration area. }
  with WizardForm.WizardBitmapImage2 do
  begin
    Top := Top + (Height - Width) div 2;
    Height := Width;
  end;
end;
