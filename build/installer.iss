; The Windows installer of Meicode. "npm run dist" builds the app into dist\win-unpacked and then runs this.
; It needs Inno Setup 7: https://jrsoftware.org/isdl.php

#define Version GetEnv("npm_package_version")
#if Version == ""
  #error Use "npm run dist", which knows the version.
#endif
#define Repo "https://github.com/jshmlnd/meicode"
#define Kit "..\resources\meicode-logo-kit"

[Setup]
; Never change this: it is how a newer version finds the older one.
AppId={{D059ED1C-824F-4940-95A3-F67EE922CC48}
AppName=Meicode
AppVersion={#Version}
AppVerName=Meicode {#Version}
AppPublisher=jshmlnd
AppPublisherURL={#Repo}
AppSupportURL={#Repo}/issues
AppUpdatesURL={#Repo}/releases
AppCopyright=Copyright (c) 2026 Joshua Klein Malonda
; Windows knows only numbers here: 0.2.0-beta.1 is 0.2.0.
VersionInfoVersion={#Copy(Version, 1, Pos("-", Version + "-") - 1)}
OutputDir=..\dist
OutputBaseFilename=meicode-Setup-{#Version}

SetupArchitecture=x64
MinVersion=10.0
; For this user, without asking for an administrator. The first question offers all users.
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
DefaultDirName={autopf}\Meicode
DisableProgramGroupPage=yes
LicenseFile=..\LICENSE
; Windows would end Meicode without asking about unsaved files. See IsOpen below.
CloseApplications=no
UninstallDisplayName=Meicode
UninstallDisplayIcon={app}\meicode.exe

Compression=lzma2/max
LZMANumBlockThreads=4
SolidCompression=yes

; The ink and the pictures of the logo kit.
WizardStyle=modern dark hidebevels includetitlebar
WizardBackColor=#1B1220
DisableWelcomePage=no
SetupIconFile={#Kit}\icons\app-icon.ico
WizardImageFile=wizard.png
WizardImageBackColor=none
WizardSmallImageFile={#Kit}\png\meicode-horizontal-color-on-dark.png
WizardSmallImageBackColor=none

[Messages]
WelcomeLabel1=Welcome to Meicode
WelcomeLabel2=A code editor with an AI agent built in. You can review, revert and restore everything the agent does.%n%nThis installs version {#Version}. Your settings, notes and keys from an earlier version stay as they are.
FinishedHeadingLabel=Meicode is ready
FinishedLabelNoIcons=Meicode is installed.
FinishedLabel=Meicode is installed. You can open it from the Start menu.
ClickFinish=

[Tasks]
Name: desktopicon; Description: "Put Meicode on the &desktop"; GroupDescription: "Shortcuts:"

[InstallDelete]
; Files that an older version had and this one does not.
Type: filesandordirs; Name: "{app}\resources\app.asar.unpacked"

[Files]
Source: "..\dist\win-unpacked\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\Meicode"; Filename: "{app}\meicode.exe"
Name: "{autodesktop}\Meicode"; Filename: "{app}\meicode.exe"; Tasks: desktopicon

[Run]
Filename: "{app}\meicode.exe"; Description: "Open Meicode"; Flags: nowait postinstall skipifsilent

[Code]
{ The logo with its name is wider than the square that a page has for a picture. }
procedure InitializeWizard;
var
  Room: Integer;
begin
  with WizardForm.WizardSmallBitmapImage do begin
    Left := Left + Width - ScaleX(170);
    Width := ScaleX(156);
    Height := ScaleY(31);
    Top := (WizardForm.MainPanel.Height - Height) div 2;
    Room := Left - ScaleX(8);
  end;
  with WizardForm.PageNameLabel do Width := Room - Left;
  with WizardForm.PageDescriptionLabel do Width := Room - Left;
end;

{ Windows does not let anyone write to a program that runs. }
function IsOpen: Boolean;
var
  Exe: String;
begin
  Exe := ExpandConstant('{app}\meicode.exe');
  Result := False;
  if FileExists(Exe) then
    try
      TFileStream.Create(Exe, fmOpenReadWrite).Free;
    except
      Result := True;
    end;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  if IsOpen then
    Result := 'Meicode is open. Save your work and close all its windows, then go back and try again.';
end;

function InitializeUninstall: Boolean;
begin
  Result := True;
  while Result and IsOpen do
    Result := SuppressibleMsgBox('Meicode is open. Save your work and close all its windows, then try again.', mbError, MB_RETRYCANCEL, IDCANCEL) = IDRETRY;
end;
