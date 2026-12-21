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
Source: "{#StageDir}\current\*"; DestDir: "{app}\current"; Excludes: "\music-tools\*,\vault-tools\*,\media-tools\*,\reader-redo\*"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#StageDir}\BUILD-INFO.json"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#StageDir}\LICENSE"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#StageDir}\.tsugi-installed"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#StageDir}\README-INSTALL.txt"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#StageDir}\current\music-tools\*"; DestDir: "{app}\current\music-tools"; Flags: ignoreversion recursesubdirs createallsubdirs solidbreak; Check: InstallToolBundle(0, 'music-tools')
Source: "{#StageDir}\current\vault-tools\*"; DestDir: "{app}\current\vault-tools"; Flags: ignoreversion recursesubdirs createallsubdirs solidbreak; Check: InstallToolBundle(1, 'vault-tools')
Source: "{#StageDir}\current\media-tools\*"; DestDir: "{app}\current\media-tools"; Flags: ignoreversion recursesubdirs createallsubdirs solidbreak; Check: InstallToolBundle(2, 'media-tools')
Source: "{#StageDir}\current\reader-redo\*"; DestDir: "{app}\current\reader-redo"; Flags: ignoreversion recursesubdirs createallsubdirs solidbreak skipifsourcedoesntexist; Check: InstallToolBundle(3, 'reader-redo')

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
  PinnedBundleFiles: array of TFileStream;
  BundleDecision: array[0..3] of Integer;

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

function CountSafeBundleFiles(Dir: String): Integer;
var
  Entry: TFindRec;
  ChildCount: Integer;
begin
  Result := 0;
  if not FindFirst(AddBackslash(Dir) + '*', Entry) then begin
    Result := -1;
    Exit;
  end;
  try
    repeat
      if (Entry.Name <> '.') and (Entry.Name <> '..') then begin
        if (Entry.Attributes and $400) <> 0 then begin
          Result := -1;
          Exit;
        end;
        if (Entry.Attributes and $10) = 0 then
          Result := Result + 1
        else begin
          ChildCount := CountSafeBundleFiles(AddBackslash(Dir) + Entry.Name);
          if ChildCount < 0 then begin
            Result := -1;
            Exit;
          end;
          Result := Result + ChildCount;
        end;
      end;
    until not FindNext(Entry);
  finally
    FindClose(Entry);
  end;
end;

function PinBundleFile(Dir, RelativePath, ExpectedHash: String): Boolean;
var
  Path: String;
  Stream: TFileStream;
  Info: TBundleFileInfo;
  Slot: Integer;
begin
  Result := False;
  Path := AddBackslash(Dir) + RelativePath;
  if not OrdinaryFilePath(Path) then Exit;
  { Open read-only, deny writes/deletion, and hash that same open stream. }
  Stream := TFileStream.Create(Path, $20);
  try
    if WinFileInfo(Stream.Handle, Info) = 0 then Exit;
    if (Info.Links <> 1) or ((Info.Attributes and $410) <> 0) then Exit;
    if CompareText(GetSHA256OfStream(Stream), ExpectedHash) <> 0 then Exit;
    if not OrdinaryFilePath(Path) then Exit;
    Slot := GetArrayLength(PinnedBundleFiles);
    SetArrayLength(PinnedBundleFiles, Slot + 1);
    PinnedBundleFiles[Slot] := Stream;
    Stream := nil;
    Result := True;
  finally
    if Assigned(Stream) then Stream.Free;
  end;
end;

#include AddBackslash(StageDir) + "tsugi-bundle-manifest.iss"

procedure ReleaseBundleFiles(First: Integer);
var
  Slot: Integer;
begin
  for Slot := First to GetArrayLength(PinnedBundleFiles) - 1 do PinnedBundleFiles[Slot].Free;
  SetArrayLength(PinnedBundleFiles, First);
end;

function InstallToolBundle(Index: Integer; Name: String): Boolean;
var
  Dir: String;
  First: Integer;
begin
  Result := True;
  { Only verified, per-user updater installs may reuse files. }
  if LaunchedManually or IsAdminInstallMode or not IsTsugiInstall(ExpandConstant('{app}')) then Exit;
  if BundleDecision[Index] <> 0 then begin
    Result := BundleDecision[Index] < 0;
    Exit;
  end;
  BundleDecision[Index] := -1;
  Dir := ExpandConstant('{app}\current\') + Name;
  if not OrdinaryFilePath(Dir) then Exit;
  First := GetArrayLength(PinnedBundleFiles);
  try
    if PinToolBundle(Index, Dir) then begin
      Log('Kept verified unchanged bundle: ' + Name);
      BundleDecision[Index] := 1;
      Result := False;
    end;
  except
    Log('Could not reuse tool bundle; installing packaged copy: ' + Name);
  end;
  if Result then ReleaseBundleFiles(First);
end;

procedure DeinitializeSetup;
begin
  ReleaseBundleFiles(0);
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
