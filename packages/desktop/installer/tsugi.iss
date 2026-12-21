; Compile only the verified unified TSUGI application payload.
#ifndef StageDir
  #error StageDir must identify the verified application payload
#endif
#ifndef OutputDir
  #error OutputDir must identify a clean build output directory
#endif
#ifndef AppVersion
  #error AppVersion must be specified
#endif

#define DenoHash GetSHA256OfFile(AddBackslash(StageDir) + "current\music-tools\deno.exe")
#define AriaHash GetSHA256OfFile(AddBackslash(StageDir) + "current\vault-tools\aria2-next.exe")
#define FfmpegHash GetSHA256OfFile(AddBackslash(StageDir) + "current\media-tools\ffmpeg.exe")

[Setup]
#ifdef WindowsVersion
VersionInfoVersion={#WindowsVersion}
VersionInfoProductVersion={#WindowsVersion}
VersionInfoTextVersion={#AppVersion}
VersionInfoProductTextVersion={#AppVersion}
#endif
AppId=G1NYU.TSUGI.Windows
AppName=TSUGI
AppVersion={#AppVersion}
AppPublisher=TSUGI
AppPublisherURL=https://github.com/G1NYU/TSUGI
AppSupportURL=https://github.com/G1NYU/TSUGI/issues
AppUpdatesURL=https://github.com/G1NYU/TSUGI/releases
DefaultDirName={autopf}\TSUGI
DefaultGroupName=TSUGI
DisableDirPage=no
DisableProgramGroupPage=yes
UsePreviousAppDir=yes
AllowRootDirectory=no
AllowUNCPath=no
PrivilegesRequired=admin
PrivilegesRequiredOverridesAllowed=dialog commandline
UsePreviousPrivileges=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
UninstallDisplayIcon={app}\current\Tsugi.exe
SetupIconFile=..\app\icons\tsugi.ico
WizardStyle=modern dynamic
Compression=lzma2
SolidCompression=yes
OutputDir={#OutputDir}
OutputBaseFilename=Tsugi-windows-x64-setup
CloseApplications=yes
RestartApplications=no
SetupLogging=yes

[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"; GroupDescription: "Additional shortcuts:"; Flags: unchecked

[Files]
Source: "{#StageDir}\current\*"; DestDir: "{app}\current"; Excludes: "\music-tools\deno.exe,\vault-tools\aria2-next.exe,\media-tools\ffmpeg.exe"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#StageDir}\BUILD-INFO.json"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#StageDir}\LICENSE"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#StageDir}\.tsugi-installed"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#StageDir}\README-INSTALL.txt"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#StageDir}\current\music-tools\deno.exe"; DestDir: "{app}\current\music-tools"; Flags: ignoreversion solidbreak; Check: InstallBundledTool(0, 'music-tools\deno.exe', '{#DenoHash}')
Source: "{#StageDir}\current\vault-tools\aria2-next.exe"; DestDir: "{app}\current\vault-tools"; Flags: ignoreversion solidbreak; Check: InstallBundledTool(1, 'vault-tools\aria2-next.exe', '{#AriaHash}')
Source: "{#StageDir}\current\media-tools\ffmpeg.exe"; DestDir: "{app}\current\media-tools"; Flags: ignoreversion solidbreak; Check: InstallBundledTool(2, 'media-tools\ffmpeg.exe', '{#FfmpegHash}')

[Icons]
Name: "{autoprograms}\TSUGI\TSUGI"; Filename: "{app}\current\Tsugi.exe"; WorkingDir: "{app}\current"; IconFilename: "{app}\current\Tsugi.exe"; IconIndex: 0; AppUserModelID: "G1NYU.TSUGI.Windows"
Name: "{autodesktop}\TSUGI"; Filename: "{app}\current\Tsugi.exe"; WorkingDir: "{app}\current"; IconFilename: "{app}\current\Tsugi.exe"; IconIndex: 0; AppUserModelID: "G1NYU.TSUGI.Windows"; Tasks: desktopicon
Name: "{autoprograms}\TSUGI\Uninstall TSUGI"; Filename: "{uninstallexe}"

[Run]
Filename: "{app}\current\Tsugi.exe"; Description: "Launch TSUGI"; Flags: nowait postinstall skipifsilent runasoriginaluser; Check: LaunchedManually

; All installed Reader runtimes and libraries are per-user and deliberately
; outside the application folder. Do not recursively delete user data.

[Code]
type
  TBundleFileInfo = record
    Attributes, CreateLow, CreateHigh, AccessLow, AccessHigh, WriteLow, WriteHigh,
    Serial, SizeHigh, SizeLow, Links, IndexHigh, IndexLow: Cardinal;
  end;

var
  LockedBundleTool: array[0..2] of TFileStream;

function WinFileAttributes(const Path: String): Cardinal;
  external 'GetFileAttributesW@kernel32.dll stdcall';
function WinFileInfo(Handle: THandle; var Info: TBundleFileInfo): Integer;
  external 'GetFileInformationByHandle@kernel32.dll stdcall';

function LaunchedManually: Boolean;
begin
  Result := ExpandConstant('{param:TSUGIUPDATER|0}') <> '1';
end;

function ContainsFiles(Directory: String): Boolean;
var
  Entry: TFindRec;
begin
  Result := False;
  if FindFirst(AddBackslash(Directory) + '*', Entry) then
  begin
    try
      repeat
        if (Entry.Name <> '.') and (Entry.Name <> '..') then
        begin
          Result := True;
          Break;
        end;
      until not FindNext(Entry);
    finally
      FindClose(Entry);
    end;
  end;
end;

function IsTsugiInstall(Directory: String): Boolean;
begin
  Result := FileExists(AddBackslash(Directory) + '.tsugi-installed') and
    FileExists(AddBackslash(Directory) + 'BUILD-INFO.json') and
    FileExists(AddBackslash(Directory) + 'current\Tsugi.exe') and
    not FileExists(AddBackslash(Directory) + '.portable');
end;

function OrdinaryFilePath(Path: String): Boolean;
var
  Attributes: Cardinal;
  Parent: String;
begin
  Result := False;
  repeat
    Attributes := WinFileAttributes(Path);
    if (Attributes = $FFFFFFFF) or ((Attributes and $400) <> 0) then Exit;
    Parent := ExtractFileDir(Path);
    if (Parent = '') or (Parent = Path) then Break;
    Path := Parent;
  until False;
  Result := True;
end;

function InstallBundledTool(Slot: Integer; RelativePath, ExpectedHash: String): Boolean;
var
  Path: String;
  Stream: TFileStream;
  Info: TBundleFileInfo;
begin
  Result := True;
  { The fast path is limited to per-user, verified in-place updates. }
  if LaunchedManually or IsAdminInstallMode or not IsTsugiInstall(ExpandConstant('{app}')) then Exit;
  if Assigned(LockedBundleTool[Slot]) then begin
    Result := False;
    Exit;
  end;
  Path := ExpandConstant('{app}\current\') + RelativePath;
  if not OrdinaryFilePath(Path) then Exit;
  try
    { Deny writes and deletion while hashing and through the rest of Setup. }
    Stream := TFileStream.Create(Path, $20);
    try
      if WinFileInfo(Stream.Handle, Info) = 0 then Exit;
      if (Info.Links <> 1) or ((Info.Attributes and $410) <> 0) then Exit;
      if CompareText(GetSHA256OfStream(Stream), ExpectedHash) <> 0 then Exit;
      if not OrdinaryFilePath(Path) then Exit;
      Log('Kept verified unchanged tool: ' + RelativePath);
      LockedBundleTool[Slot] := Stream;
      Stream := nil;
      Result := False;
    finally
      if Assigned(Stream) then Stream.Free;
    end;
  except
    Log('Could not reuse tool; installing packaged copy: ' + RelativePath);
  end;
end;

procedure DeinitializeSetup;
var
  Slot: Integer;
begin
  for Slot := 0 to 2 do
    if Assigned(LockedBundleTool[Slot]) then LockedBundleTool[Slot].Free;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Target, Previous: String;
begin
  Result := '';
  { Do not silently change the scope of an existing installation. }
  if (IsAdminInstallMode and RegKeyExists(HKCU64, 'Software\Microsoft\Windows\CurrentVersion\Uninstall\G1NYU.TSUGI.Windows_is1')) or
     (not IsAdminInstallMode and RegKeyExists(HKLM64, 'Software\Microsoft\Windows\CurrentVersion\Uninstall\G1NYU.TSUGI.Windows_is1')) then
  begin
    Result := 'TSUGI is already installed in the other installation mode. Uninstall that copy first; your personal data will be preserved.';
    Exit;
  end;
  Target := ExpandConstant('{app}');
  Previous := GetPreviousData('InstallRoot', '');
  if FileExists(AddBackslash(Target) + '.portable') then
  begin
    Result := 'This is a portable TSUGI folder. Choose a separate installation folder to keep your existing data.';
    Exit;
  end;
  if (Previous <> '') and (CompareText(Previous, Target) <> 0) and IsTsugiInstall(Previous) then
  begin
    Result := 'TSUGI is already installed elsewhere. Uninstall that copy before choosing another drive. Your personal data will be preserved.';
    Exit;
  end;
  if DirExists(Target) and ContainsFiles(Target) and not IsTsugiInstall(Target) then
    Result := 'Choose a new or empty folder, or your existing installed TSUGI folder.';
end;

procedure RegisterPreviousData(PreviousDataKey: Integer);
begin
  SetPreviousData(PreviousDataKey, 'InstallRoot', ExpandConstant('{app}'));
end;
