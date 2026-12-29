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

#ifdef MachineUpdater
  #ifndef MachineUpdaterSha256
    #error Machine helper must have a verified SHA-256
  #endif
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
; New installations default to the current user's fast-update-capable scope.
; Inno preserves prior installation scope; /ALLUSERS remains an explicit option.
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog commandline
UsePreviousPrivileges=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
UninstallDisplayIcon={code:InstalledLauncherPath}
SetupIconFile=..\app\icons\tsugi.ico
; Use the native 100%-height wizard instead of its default 120% expansion.
; The 6.7.4 background hook is automatically disabled in High Contrast or /NOSTYLE.
WizardStyle=modern dark hidebevels
WizardSizePercent=105,100
WizardKeepAspectRatio=no
WizardBackColor=#181C23
WizardImageBackColor=#181C23
WizardSmallImageBackColor=#181C23
WizardSmallImageFile=setup-mark.bmp
WizardImageFile=setup-side.bmp
; ZIP permits fast random-access extraction of only the verified changed files.
Compression=zip
SolidCompression=no
OutputDir={#OutputDir}
OutputBaseFilename=Tsugi-windows-x64-setup
CloseApplications=yes
RestartApplications=no
SetupLogging=yes

[LangOptions]
DialogFontName=Segoe UI
DialogFontSize=9

[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"; GroupDescription: "Additional shortcuts:"; Flags: unchecked

[Files]
; User-approved @yura Tetris loader frame sequence (native bitmap, no browser).
Source: "tetris-frames.txt"; Flags: dontcopy
Source: "{#StageDir}\tsugi-renderer-inventory.txt"; Flags: dontcopy
; Private process-local fonts for the interactive Setup wizard only. Keep the
; small entries first so ExtractTemporaryFile never decompresses the payload.
Source: "{#StageDir}\current\web\native-fonts\Onest-Regular.ttf"; Flags: dontcopy skipifsourcedoesntexist
Source: "{#StageDir}\current\web\native-fonts\Outfit-SemiBold.ttf"; Flags: dontcopy skipifsourcedoesntexist
Source: "{#StageDir}\current\*"; DestDir: "{app}\current"; Excludes: "\music-tools\*,\vault-tools\*,\media-tools\*,\reader-redo\*"; Flags: ignoreversion recursesubdirs createallsubdirs; Check: InstallToolBundle(4, '')
Source: "{#StageDir}\BUILD-INFO.json"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#StageDir}\LICENSE"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#StageDir}\.tsugi-installed"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#StageDir}\README-INSTALL.txt"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#StageDir}\current\music-tools\*"; DestDir: "{app}\current\music-tools"; Flags: ignoreversion recursesubdirs createallsubdirs solidbreak; Check: InstallToolBundle(0, 'music-tools')
Source: "{#StageDir}\current\vault-tools\*"; DestDir: "{app}\current\vault-tools"; Flags: ignoreversion recursesubdirs createallsubdirs solidbreak; Check: InstallToolBundle(1, 'vault-tools')
Source: "{#StageDir}\current\media-tools\*"; DestDir: "{app}\current\media-tools"; Flags: ignoreversion recursesubdirs createallsubdirs solidbreak; Check: InstallToolBundle(2, 'media-tools')
Source: "{#StageDir}\current\reader-redo\*"; DestDir: "{app}\current\reader-redo"; Flags: ignoreversion recursesubdirs createallsubdirs solidbreak skipifsourcedoesntexist; Check: InstallToolBundle(3, 'reader-redo')
; Stable entrypoint and exact scope marker are tracked by Inno's uninstall
; inventory. Machine support is enabled only with the separately built helper.
Source: "{#StageDir}\current\Tsugi.exe"; DestDir: "{app}"; DestName: "TsugiLauncher.exe"; Flags: ignoreversion; Check: VersionedInstallScope
Source: "tsugi-versioned-user.marker"; DestDir: "{app}"; DestName: ".tsugi-versioned-user"; Flags: ignoreversion; Check: VersionedUserScope
#ifdef MachineUpdater
; First run the trusted packaged helper from Setup's private temporary folder
; to verify protected machine ownership. Never execute an old root helper
; before protected root admission.
Source: "{#MachineUpdater}"; Flags: dontcopy
Source: "{#MachineUpdater}"; DestDir: "{app}"; DestName: "TsugiMachineUpdater.exe"; Flags: ignoreversion; Check: VersionedMachineScope
Source: "tsugi-versioned-machine.marker"; DestDir: "{app}"; DestName: ".tsugi-versioned-machine"; Flags: ignoreversion; Check: VersionedMachineScope
#endif

[Icons]
Name: "{autoprograms}\TSUGI\TSUGI"; Filename: "{code:InstalledLauncherPath}"; WorkingDir: "{code:InstalledLauncherDirectory}"; IconFilename: "{code:InstalledLauncherPath}"; IconIndex: 0; AppUserModelID: "G1NYU.TSUGI.Windows"
Name: "{autodesktop}\TSUGI"; Filename: "{code:InstalledLauncherPath}"; WorkingDir: "{code:InstalledLauncherDirectory}"; IconFilename: "{code:InstalledLauncherPath}"; IconIndex: 0; AppUserModelID: "G1NYU.TSUGI.Windows"; Tasks: desktopicon
Name: "{autoprograms}\TSUGI\Uninstall TSUGI"; Filename: "{uninstallexe}"

[Run]
Filename: "{code:InstalledLauncherPath}"; WorkingDir: "{code:InstalledLauncherDirectory}"; Description: "Launch TSUGI"; Flags: nowait postinstall skipifsilent runasoriginaluser; Check: CanLaunchAfterSetup

; All installed Reader runtimes and libraries are per-user and deliberately
; outside the application folder. Do not recursively delete user data.

[Code]
type
  TLegacyLogHeader = record
    Bytes: array[0..447] of Byte;
  end;
  TBundleFileInfo = record
    Attributes, CreateLow, CreateHigh, AccessLow, AccessHigh, WriteLow, WriteHigh,
    Serial, SizeHigh, SizeLow, Links, IndexHigh, IndexLow: Cardinal;
  end;
#ifdef MachineUpdater
  TSidAuthority = record
    Value: array[0..5] of Byte;
  end;
  TTokenOwner = record
    Owner: THandle;
  end;
  TTokenOwnerBuffer = record
    Owner: THandle;
    SidStorage: array[0..67] of Byte;
  end;
  TAclSizeInfo = record
    AceCount, BytesInUse, BytesFree: Cardinal;
  end;
  TAclBytes = record
    Value: array[0..255] of Byte;
  end;
#endif

{ Native dark palette matching the app's reference: foreground pill/fill,
  muted rounded track, stage caption below. TColor uses BGR order. }
const
  RendererInventoryKey = 'Software\G1NYU\TSUGI\InstallerState';
  RendererInventoryValue = 'RendererInventoryV1';
  LegacyUninstallKey = 'Software\Microsoft\Windows\CurrentVersion\Uninstall\G1NYU.TSUGI.Windows_is1';
  LegacyRepair = ' Uninstall the original copy using Windows Installed apps, then run this Setup normally and choose Install for me. TSUGI personal data and downloads are preserved.';
  SetupCanvasColor = $00231C18;  { #181C23 }
  SetupInkColor = $00CFE7F5;     { #F5E7CF }
  SetupTrackColor = $00483D36;   { #363D48 }
  SetupDoneColor = $00384724;    { #244738 }
  SetupDoneInkColor = $00EFFFEC; { #ECFFEF }

var
  PinnedBundleFiles: array of TFileStream;
  CheckedUpdateFiles, ReusableUpdateFiles: TStringList;
  SetupProgress, SetupStageLabel, SetupFilename: TNewStaticText;
  SetupPill: TPanel;
  SetupTrack, SetupTetris: TBitmapImage;
  SetupTetrisFrames: TStringList;
  SetupTetrisFrame: Integer;
  SetupTetrisTimer: Longword;
  OriginalHeaderHeight, OriginalNotebookTop, OriginalNotebookHeight: Integer;
  LastSetupPercent: Integer;
  LastSetupFilename: String;
  SetupDone: Boolean;
  SetupMinimize, SetupClose: TNewButton;
  OnestRegistered, OutfitRegistered: Boolean;
  OnestPath, OutfitPath: String;
  VersionedGateHandle: THandle;
  VersionedGateRoot: String;
  VersionedCommitFailed: Boolean;
  OldRendererRows, NewRendererRows: TStringList;
  NewRendererInventoryBody, RendererUninstallRecord: String;
#ifdef MachineUpdater
  MachineTempPins: array of THandle;
#endif

function AddPrivateFont(const Path: String; Flags: Cardinal; Reserved: Integer): Integer;
  external 'AddFontResourceExW@gdi32.dll stdcall';
function RemovePrivateFont(const Path: String; Flags: Cardinal; Reserved: Integer): Integer;
  external 'RemoveFontResourceExW@gdi32.dll stdcall';

function SetDwmWindowAttribute(Window: HWND; Attribute: Cardinal; var Value: Integer; Size: Cardinal): Integer;
  external 'DwmSetWindowAttribute@dwmapi.dll stdcall';

function CreateRoundRectRgn(X1, Y1, X2, Y2, RadiusX, RadiusY: Integer): THandle;
  external 'CreateRoundRectRgn@gdi32.dll stdcall';
function SetWindowRgn(Window: HWND; Region: THandle; Redraw: Integer): Integer;
  external 'SetWindowRgn@user32.dll stdcall';
function DeleteSetupRegion(Region: THandle): Integer;
  external 'DeleteObject@gdi32.dll stdcall';

procedure RoundSetupControl(Control: TWinControl);
var
  Region: THandle;
begin
  Region := CreateRoundRectRgn(0, 0, Control.Width + 1, Control.Height + 1, Control.Height, Control.Height);
  if Region <> 0 then begin
    { Windows owns the region if SetWindowRgn succeeds. }
    if SetWindowRgn(Control.Handle, Region, 1) = 0 then
      DeleteSetupRegion(Region);
  end;
end;

function ShowSetupWindow(Window: HWND; Command: Integer): Integer;
  external 'ShowWindow@user32.dll stdcall';

function WinFileAttributes(const Path: String): Cardinal;
  external 'GetFileAttributesW@kernel32.dll stdcall';
function WinFileInfo(Handle: THandle; var Info: TBundleFileInfo): Integer;
  external 'GetFileInformationByHandle@kernel32.dll stdcall';
function OpenVersionedGate(const Path: String; Access, Sharing, Security, Disposition, Flags: Cardinal; Template: THandle): THandle;
  external 'CreateFileW@kernel32.dll stdcall';
function CloseVersionedGate(Handle: THandle): Integer;
  external 'CloseHandle@kernel32.dll stdcall';
function SetGateDisposition(Handle: THandle; InfoClass: Cardinal; var DeletePending: Byte; InfoSize: Cardinal): Integer;
  external 'SetFileInformationByHandle@kernel32.dll stdcall';

function ReadLegacyLogHeader(Handle: THandle; var Header: TLegacyLogHeader; Size: Cardinal; var BytesRead: Cardinal; Overlapped: Cardinal): Integer;
  external 'ReadFile@kernel32.dll stdcall';

function VersionedUserScope: Boolean;
begin
  Result := not IsAdminInstallMode;
end;

function VersionedMachineScope: Boolean;
begin
#ifdef MachineUpdater
  Result := IsAdminInstallMode and
    (CompareText(RemoveBackslashUnlessRoot(ExpandConstant('{app}')),
      RemoveBackslashUnlessRoot(ExpandConstant('{commonpf64}\TSUGI'))) = 0);
#else
  Result := False;
#endif
end;

function VersionedInstallScope: Boolean;
begin
  Result := VersionedUserScope or VersionedMachineScope;
end;

function InstallerInventoryRoot: Integer;
begin
  if VersionedMachineScope then Result := HKLM64
  else Result := HKCU64;
end;

function InstalledLauncherDirectory(Param: String): String;
begin
  if VersionedInstallScope then Result := ExpandConstant('{app}')
  else Result := ExpandConstant('{app}\current');
end;

function InstalledLauncherPath(Param: String): String;
begin
  if VersionedInstallScope then Result := ExpandConstant('{app}\TsugiLauncher.exe')
  else Result := ExpandConstant('{app}\current\Tsugi.exe');
end;

function ExistsAt(Path: String): Boolean;
begin
  Result := WinFileAttributes(Path) <> $FFFFFFFF;
end;

procedure ReleaseVersionedGate;
begin
  if VersionedGateHandle <> 0 then begin
    CloseVersionedGate(VersionedGateHandle);
    VersionedGateHandle := 0;
  end;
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


{ Post-commit only: retire one obsolete renderer asset from the exact previous
  release inventory. Read/hash and mark deletion on the same exclusive
  ordinary one-link file handle; do not delete foreign or modified content. }
procedure RetireVerifiedLegacyRendererFile(Root, RelativePath, ExpectedHash: String; ExpectedSize: Cardinal);
var
  Path: String;
  Handle: THandle;
  Stream: THandleStream;
  Info: TBundleFileInfo;
  DeletePending: Byte;
begin
  Path := AddBackslash(Root) + RelativePath;
  if not OrdinaryFilePath(Path) then Exit;
  { GENERIC_READ|DELETE, OPEN_EXISTING, OPEN_REPARSE_POINT, no sharing. }
  Handle := OpenVersionedGate(Path, $80010000, 0, 0, 3, $00200080, 0);
  if Handle = THandle($FFFFFFFF) then Exit;
  try
    try
      if WinFileInfo(Handle, Info) = 0 then Exit;
      if (Info.Links <> 1) or ((Info.Attributes and $410) <> 0) or
         (Info.SizeHigh <> 0) or (Info.SizeLow <> ExpectedSize) then Exit;
      Stream := THandleStream.Create(Handle);
      try
        if CompareText(GetSHA256OfStream(Stream), ExpectedHash) <> 0 then Exit;
        if not OrdinaryFilePath(Path) then Exit;
        DeletePending := 1;
        if SetGateDisposition(Handle, 4, DeletePending, 1) <> 0 then
          Log('Retired verified obsolete TSUGI v1.1.7 renderer asset: ' + RelativePath)
        else Log('Retained obsolete TSUGI renderer asset; Windows refused deletion: ' + RelativePath);
      finally
        Stream.Free;
      end;
    except
      Log('Retained obsolete TSUGI renderer asset; could not verify safely: ' + RelativePath);
    end;
  finally
    CloseVersionedGate(Handle);
  end;
end;

#include "tsugi-legacy-renderer-v1.1.7.iss"
#ifdef MachineUpdater
#include "tsugi-legacy-renderer-v1.1.9.iss"
#endif

function RendererHex(Value: String; Width: Integer): Boolean;
var I: Integer;
begin
  Result := False;
  if Length(Value) <> Width then Exit;
  for I := 1 to Length(Value) do
    if not ((Value[I] >= '0') and (Value[I] <= '9')) and
       not ((Value[I] >= 'a') and (Value[I] <= 'f')) then Exit;
  Result := True;
end;

function RendererDecimal(Value: String; Limit: Integer; var Number: Integer): Boolean;
var I: Integer;
begin
  Result := False;
  Number := -1;
  if (Length(Value) < 1) or (Length(Value) > 9) or
     ((Length(Value) > 1) and (Value[1] = '0')) then Exit;
  for I := 1 to Length(Value) do
    if (Value[I] < '0') or (Value[I] > '9') then Exit;
  Number := StrToIntDef(Value, -1);
  Result := (Number >= 0) and (Number <= Limit);
end;

function RendererVersion(Value: String): Boolean;
var I, Dots, Digits: Integer;
begin
  Result := False;
  Dots := 0;
  Digits := 0;
  if (Length(Value) < 5) or (Length(Value) > 24) then Exit;
  for I := 1 to Length(Value) do begin
    if Value[I] = '.' then begin
      if Digits = 0 then Exit;
      Dots := Dots + 1;
      Digits := 0;
    end else if (Value[I] >= '0') and (Value[I] <= '9') then
      Digits := Digits + 1
    else Exit;
  end;
  Result := (Dots = 2) and (Digits > 0);
end;

function RendererOwnedPath(Path: String): Boolean;
var
  Name, Prefix, Extension, Stem, Hash: String;
  I, Dot: Integer;
begin
  Result := False;
  if (Length(Path) > 220) or (Length(Path) < 25) then Exit;
  Prefix := 'current\web\static\';
  if Copy(Path, 1, Length(Prefix)) <> Prefix then Exit;
  Name := Copy(Path, Length(Prefix) + 1, Length(Path));
  if (Length(Name) = 22) and (Copy(Name, 1, 9) = 'licenses.') and
     (Copy(Name, 18, 5) = '.json') then begin
    Result := RendererHex(Copy(Name, 10, 8), 8);
    Exit;
  end;
  if Copy(Name, 1, 3) = 'js\' then Extension := '.js'
  else if Copy(Name, 1, 4) = 'css\' then Extension := '.css'
  else Exit;
  Name := Copy(Name, Length(Extension) + 1, Length(Name));
  if Copy(Name, 1, 6) = 'async\' then Name := Copy(Name, 7, Length(Name));
  if (Length(Name) <= Length(Extension) + 11) or
     (Copy(Name, Length(Name) - Length(Extension) + 1, Length(Extension)) <> Extension) then Exit;
  Dot := Length(Name) - Length(Extension) - 10;
  if Name[Dot] <> '.' then Exit;
  Hash := Copy(Name, Dot + 1, 10);
  if not RendererHex(Hash, 10) then Exit;
  Stem := Copy(Name, 1, Dot - 1);
  if Stem = '' then Exit;
  for I := 1 to Length(Stem) do
    if not ((Stem[I] >= 'a') and (Stem[I] <= 'z')) and
       not ((Stem[I] >= '0') and (Stem[I] <= '9')) and
       (Stem[I] <> '-') and (Stem[I] <> '_') then Exit;
  Result := True;
end;

function RendererFindRow(Rows: TStringList; Path: String): Integer;
var I, Split: Integer;
begin
  Result := -1;
  for I := 0 to Rows.Count - 1 do begin
    Split := Pos('|', Rows[I]);
    if (Split > 1) and (Copy(Rows[I], 1, Split - 1) = Path) then begin
      Result := I;
      Exit;
    end;
  end;
end;

function ParseRendererInventory(Body: String; Rows: TStringList; var BuildHash: String): Boolean;
var
  Lines: TStringList;
  Rebuilt, Row, Path, Tail, Hash: String;
  Count, I, Split, Size: Integer;
begin
  Result := False;
  Rows.Clear;
  BuildHash := '';
  if (Length(Body) < 100) or (Length(Body) > 262144) then Exit;
  Lines := TStringList.Create;
  try
    Lines.Text := Body;
    if Lines.Count < 5 then Exit;
    if Lines[0] <> 'TSUGI-RENDERER-INVENTORY-1' then Exit;
    if not RendererVersion(Lines[1]) or not RendererHex(Lines[2], 40) or
       not RendererHex(Lines[3], 64) then Exit;
    if not RendererDecimal(Lines[4], 1024, Count) or (Lines.Count <> Count + 5) then Exit;
    Rebuilt := '';
    for I := 0 to Lines.Count - 1 do Rebuilt := Rebuilt + Lines[I] + #10;
    if Rebuilt <> Body then Exit;
    BuildHash := Lines[3];
    for I := 5 to Lines.Count - 1 do begin
      Row := Lines[I];
      Split := Pos('|', Row);
      if Split < 2 then Exit;
      Path := Copy(Row, 1, Split - 1);
      Tail := Copy(Row, Split + 1, Length(Row));
      Split := Pos('|', Tail);
      if Split < 2 then Exit;
      Hash := Copy(Tail, Split + 1, Length(Tail));
      if not RendererOwnedPath(Path) or not RendererHex(Hash, 64) or
         not RendererDecimal(Copy(Tail, 1, Split - 1), 67108864, Size) or
         (RendererFindRow(Rows, Path) >= 0) then Exit;
      Rows.Add(Row);
    end;
    Result := True;
  finally
    Lines.Free;
    if not Result then Rows.Clear;
  end;
end;

procedure FreeRendererInventories;
begin
  if Assigned(OldRendererRows) then OldRendererRows.Free;
  if Assigned(NewRendererRows) then NewRendererRows.Free;
  OldRendererRows := nil;
  NewRendererRows := nil;
  NewRendererInventoryBody := '';
end;

function RendererReadPrevious(Root: String; Rows: TStringList): Boolean;
var
  Value, Payload, Expected, Registered, Body, BuildHash: String;
  Split: Integer;
begin
  Result := False;
  Rows.Clear;
  if not RegQueryStringValue(InstallerInventoryRoot, LegacyUninstallKey, 'Inno Setup: App Path', Registered) or
     (CompareText(RemoveBackslashUnlessRoot(Registered), RemoveBackslashUnlessRoot(Root)) <> 0) then Exit;
  if not RegQueryStringValue(InstallerInventoryRoot, RendererInventoryKey, RendererInventoryValue, Value) then Exit;
  if (Length(Value) > 263168) or (Length(Value) < 65) or (Value[65] <> #10) then Exit;
  Expected := Copy(Value, 1, 64);
  Payload := Copy(Value, 66, Length(Value));
  if not RendererHex(Expected, 64) or
     (CompareText(GetSHA256OfUnicodeString(Payload), Expected) <> 0) then Exit;
  Split := Pos(#10, Payload);
  if Split <= 1 then Exit;
  if CompareText(Copy(Payload, 1, Split - 1), Root) <> 0 then Exit;
  Body := Copy(Payload, Split + 1, Length(Payload));
  Result := ParseRendererInventory(Body, Rows, BuildHash);
end;

function PrepareRendererInventories(Root: String): Boolean;
var
  Raw: AnsiString;
  BuildHash: String;
begin
  Result := False;
  FreeRendererInventories;
  OldRendererRows := TStringList.Create;
  NewRendererRows := TStringList.Create;
  try
    if not RendererReadPrevious(Root, OldRendererRows) then
      Log('No valid prior renderer inventory; preserving unknown files.');
    ExtractTemporaryFile('tsugi-renderer-inventory.txt');
    if not LoadStringFromFile(ExpandConstant('{tmp}\tsugi-renderer-inventory.txt'), Raw) then Exit;
    NewRendererInventoryBody := String(Raw);
    Result := ParseRendererInventory(NewRendererInventoryBody, NewRendererRows, BuildHash);
  except
    Log('Could not read the packaged renderer inventory.');
  end;
end;

function CommitRendererInventory(Root: String): Boolean;
var
  I, Split, Size: Integer;
  Path, Tail, Hash, Body, BuildHash, Payload, Row: String;
  CheckRows: TStringList;
begin
  Result := False;
  if not Assigned(NewRendererRows) or not Assigned(OldRendererRows) then Exit;
  CheckRows := TStringList.Create;
  try
    Body := NewRendererInventoryBody;
    if not ParseRendererInventory(Body, CheckRows, BuildHash) then Exit;
    if CompareText(GetSHA256OfFile(AddBackslash(Root) + 'BUILD-INFO.json'), BuildHash) <> 0 then Exit;
    for I := 0 to OldRendererRows.Count - 1 do begin
      Row := OldRendererRows[I];
      Split := Pos('|', Row);
      Path := Copy(Row, 1, Split - 1);
      if RendererFindRow(NewRendererRows, Path) >= 0 then Continue;
      Tail := Copy(Row, Split + 1, Length(Row));
      Split := Pos('|', Tail);
      if not RendererDecimal(Copy(Tail, 1, Split - 1), 67108864, Size) then Continue;
      Hash := Copy(Tail, Split + 1, Length(Tail));
      RetireVerifiedLegacyRendererFile(Root, Path, Hash, Cardinal(Size));
    end;
    { Store the last successfully committed setup inventory atomically as one
      reserved installation-scope registry value. Inno recreates its uninstall key on
      upgrade, so this value lives in its separate installer-state key. }
    Payload := Root + #10 + Body;
    Result := RegWriteStringValue(InstallerInventoryRoot, RendererInventoryKey, RendererInventoryValue,
      Lowercase(GetSHA256OfUnicodeString(Payload)) + #10 + Payload);
  finally
    CheckRows.Free;
  end;
end;

procedure CaptureRendererInventoryForUninstall(Root: String);
var
  Rows: TStringList;
begin
  Rows := TStringList.Create;
  try
    { Capture after native uninstall succeeds, while Inno registration is
      still present. Delete this exact unchanged value only in usPostUninstall. }
    RendererUninstallRecord := '';
    if RendererReadPrevious(Root, Rows) then
      RegQueryStringValue(InstallerInventoryRoot, RendererInventoryKey, RendererInventoryValue, RendererUninstallRecord);
  finally
    Rows.Free;
  end;
end;



function RunVersionedMaintenance(Root, Mode: String; Uninstalling: Boolean): Boolean;
var
  Launcher: String;
  Status: Integer;
  Started: Boolean;
  Stream: TFileStream;
  Info: TBundleFileInfo;
begin
  Result := False;
  Launcher := AddBackslash(Root) + 'TsugiLauncher.exe';
  if not OrdinaryFilePath(Launcher) then Exit;
  { Pin the executable opened from this root until the native maintenance
    command exits. Existing launcher validates registration and gate. }
  try
    Stream := TFileStream.Create(Launcher, $20);
    try
      if WinFileInfo(Stream.Handle, Info) = 0 then Exit;
      if (Info.Links <> 1) or ((Info.Attributes and $410) <> 0) then Exit;
      if not OrdinaryFilePath(Launcher) then Exit;
      Status := -1;
      if Uninstalling then
        Started := Exec(Launcher, Mode, Root, SW_HIDE, ewWaitUntilTerminated, Status)
      else
        Started := ExecAsOriginalUser(Launcher, Mode, Root, SW_HIDE, ewWaitUntilTerminated, Status);
      Result := Started and (Status = 0);
      Log('TSUGI versioned maintenance ' + Mode + ': exit ' + IntToStr(Status));
    finally
      Stream.Free;
    end;
  except
    Log('TSUGI could not start the versioned maintenance command.');
  end;
end;

#ifdef MachineUpdater
function CurrentSetupProcess: THandle;
  external 'GetCurrentProcess@kernel32.dll stdcall';
function OpenSetupToken(Process: THandle; DesiredAccess: Cardinal; var Token: THandle): Integer;
  external 'OpenProcessToken@advapi32.dll stdcall';
function AllocateSetupSid(var Authority: TSidAuthority; Count: Byte;
  Sub0, Sub1, Sub2, Sub3, Sub4, Sub5, Sub6, Sub7: Cardinal; var Sid: THandle): Integer;
  external 'AllocateAndInitializeSid@advapi32.dll stdcall';
function FreeSetupSid(Sid: THandle): THandle;
  external 'FreeSid@advapi32.dll stdcall';
function SetSetupTokenOwner(Token: THandle; InfoClass: Cardinal; var Owner: TTokenOwner; Size: Cardinal): Integer;
  external 'SetTokenInformation@advapi32.dll stdcall';
function GetSetupTokenOwner(Token: THandle; InfoClass: Cardinal; var Owner: TTokenOwnerBuffer; Size: Cardinal; var Written: Cardinal): Integer;
  external 'GetTokenInformation@advapi32.dll stdcall';
function SameSetupSid(A, B: THandle): Integer;
  external 'EqualSid@advapi32.dll stdcall';
function SetupSddl(const Text: String; Revision: Cardinal; var Descriptor: THandle; var Size: Cardinal): Integer;
  external 'ConvertStringSecurityDescriptorToSecurityDescriptorW@advapi32.dll stdcall';
function SetupDescriptorOwner(Descriptor: THandle; var Owner: THandle; var Defaulted: Integer): Integer;
  external 'GetSecurityDescriptorOwner@advapi32.dll stdcall';
function SetupDescriptorDacl(Descriptor: THandle; var Present: Integer; var Dacl: THandle; var Defaulted: Integer): Integer;
  external 'GetSecurityDescriptorDacl@advapi32.dll stdcall';
function SetupSetSecurity(Handle: THandle; ObjectType, SecurityInfo: Cardinal; Owner, Group, Dacl, Sacl: THandle): Cardinal;
  external 'SetSecurityInfo@advapi32.dll stdcall';
function SetupGetSecurity(Handle: THandle; ObjectType, SecurityInfo: Cardinal; var Owner, Group, Dacl, Sacl, Descriptor: THandle): Cardinal;
  external 'GetSecurityInfo@advapi32.dll stdcall';
function SetupSecurityControl(Descriptor: THandle; var Control: Word; var Revision: Cardinal): Integer;
  external 'GetSecurityDescriptorControl@advapi32.dll stdcall';
function SetupAclSize(Acl: THandle; var Info: TAclSizeInfo; Size, InfoClass: Cardinal): Integer;
  external 'GetAclInformation@advapi32.dll stdcall';
procedure CopySetupAcl(var Target: TAclBytes; Source: THandle; Size: Cardinal);
  external 'RtlMoveMemory@kernel32.dll stdcall';
function SetupLocalFree(Buffer: THandle): THandle;
  external 'LocalFree@kernel32.dll stdcall';

function EstablishMachineTokenOwner: Boolean;
var
  Authority: TSidAuthority;
  I: Integer;
  Token, AdminSid: THandle;
  Wanted: TTokenOwner;
  Actual: TTokenOwnerBuffer;
  Written: Cardinal;
begin
  Result := False;
  if not IsAdmin then Exit;
  for I := 0 to 4 do Authority.Value[I] := 0;
  Authority.Value[5] := 5; { SECURITY_NT_AUTHORITY }
  AdminSid := 0;
  Token := 0;
  if AllocateSetupSid(Authority, 2, 32, 544, 0, 0, 0, 0, 0, 0, AdminSid) = 0 then Exit;
  try
    { TOKEN_QUERY | TOKEN_ADJUST_DEFAULT. Default owner must be BA,
      not an individual split-token user's SID, before creating any
      machine files. Independently query the effective owner after set. }
    if OpenSetupToken(CurrentSetupProcess, $88, Token) = 0 then Exit;
    try
      Wanted.Owner := AdminSid;
      if SetSetupTokenOwner(Token, 4, Wanted, SizeOf(Wanted)) = 0 then Exit;
      Written := 0;
      if GetSetupTokenOwner(Token, 4, Actual, SizeOf(Actual), Written) = 0 then Exit;
      Result := (Written <= SizeOf(Actual)) and (Actual.Owner <> 0) and
        (SameSetupSid(Actual.Owner, AdminSid) <> 0);
    finally
      CloseVersionedGate(Token);
    end;
  finally
    FreeSetupSid(AdminSid);
  end;
end;

function ExactMachineTempAcl(Handle: THandle; Directory: Boolean): Boolean;
var
  WantedSD, ActualSD, WantedOwner, WantedDacl, ActualOwner, ActualDacl, ActualGroup, ActualSacl: THandle;
  Size, Revision: Cardinal;
  Defaulted, Present, I: Integer;
  Control: Word;
  WantedSize, ActualSize: TAclSizeInfo;
  WantedBytes, ActualBytes: TAclBytes;
  Sddl: String;
begin
  Result := False;
  WantedSD := 0;
  ActualSD := 0;
  { Only the current Setup's own temporary helper directory/file is touched.
    Restricted owner and DACL prevent a same-account filtered token from
    granting itself write access through ownership. No recursive chmod of
    installed payload or other user data. }
  if Directory then Sddl := 'O:BAD:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)'
  else Sddl := 'O:BAD:P(A;;FA;;;SY)(A;;FA;;;BA)';
  Size := 0;
  if SetupSddl(Sddl, 1, WantedSD, Size) = 0 then Exit;
  try
    if SetupDescriptorOwner(WantedSD, WantedOwner, Defaulted) = 0 then Exit;
    if SetupDescriptorDacl(WantedSD, Present, WantedDacl, Defaulted) = 0 then Exit;
    if (Present = 0) or (WantedOwner = 0) or (WantedDacl = 0) then Exit;
    { SE_FILE_OBJECT, OWNER_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION
      | PROTECTED_DACL_SECURITY_INFORMATION, on the exact held handle. }
    if SetupSetSecurity(Handle, 1, $80000005, WantedOwner, 0, WantedDacl, 0) <> 0 then Exit;
    if SetupGetSecurity(Handle, 1, 5, ActualOwner, ActualGroup, ActualDacl, ActualSacl, ActualSD) <> 0 then Exit;
    if (ActualOwner = 0) or (ActualDacl = 0) or (ActualSD = 0) or
       (SameSetupSid(WantedOwner, ActualOwner) = 0) then Exit;
    if (SetupSecurityControl(ActualSD, Control, Revision) = 0) or ((Control and $1000) = 0) then Exit;
    if (SetupAclSize(WantedDacl, WantedSize, SizeOf(WantedSize), 2) = 0) or
       (SetupAclSize(ActualDacl, ActualSize, SizeOf(ActualSize), 2) = 0) then Exit;
    if (WantedSize.AceCount <> 2) or (ActualSize.AceCount <> 2) or
       (WantedSize.BytesInUse <> ActualSize.BytesInUse) or
       (WantedSize.BytesInUse < 8) or (WantedSize.BytesInUse > 256) then Exit;
    CopySetupAcl(WantedBytes, WantedDacl, WantedSize.BytesInUse);
    CopySetupAcl(ActualBytes, ActualDacl, ActualSize.BytesInUse);
    { Compare ACE bytes exactly, excluding size/slack fields of ACL header. }
    for I := 8 to WantedSize.BytesInUse - 1 do
      if WantedBytes.Value[I] <> ActualBytes.Value[I] then Exit;
    Result := True;
  finally
    if ActualSD <> 0 then SetupLocalFree(ActualSD);
    SetupLocalFree(WantedSD);
  end;
end;

procedure ReleaseMachineTempPins;
var
  I: Integer;
begin
  for I := GetArrayLength(MachineTempPins) - 1 downto 0 do
    CloseVersionedGate(MachineTempPins[I]);
  SetArrayLength(MachineTempPins, 0);
end;

function PinMachineTempDirectory(Path: String): Boolean;
var
  Parts: TStringList;
  Parent: String;
  I, Slot: Integer;
  Handle: THandle;
  Access: Cardinal;
  Info: TBundleFileInfo;
begin
  Result := False;
  ReleaseMachineTempPins;
  Parts := TStringList.Create;
  try
    repeat
      Parts.Add(Path);
      Parent := ExtractFileDir(Path);
      if (Parent = '') or (Parent = Path) then Break;
      Path := Parent;
    until False;
    { Open and hold every ordinary ancestor root-to-leaf, denying deletion
      or rename, while the verified temporary helper is extracted/copied,
      pinned and executed. The final own temp directory also gets explicit
      protected ownership/DACL. }
    for I := Parts.Count - 1 downto 0 do begin
      if I = 0 then Access := $000E0080 else Access := $00020080;
      Handle := OpenVersionedGate(Parts[I], Access, 3, 0, 3, $02200000, 0);
      if Handle = THandle($FFFFFFFF) then Exit;
      Slot := GetArrayLength(MachineTempPins);
      SetArrayLength(MachineTempPins, Slot + 1);
      MachineTempPins[Slot] := Handle;
      if (WinFileInfo(Handle, Info) = 0) or ((Info.Attributes and $410) <> $10) then Exit;
    end;
    Result := ExactMachineTempAcl(MachineTempPins[GetArrayLength(MachineTempPins)-1], True);
  finally
    Parts.Free;
    if not Result then ReleaseMachineTempPins;
  end;
end;
#endif

function RunMachineMaintenance(Uninstalling: Boolean; Mode: String): Boolean;
var
  Helper, Directory, Installed: String;
  Status: Integer;
  Args: String;
  Stream: TFileStream;
  HelperStream: THandleStream;
  HelperHandle: THandle;
  Info: TBundleFileInfo;
begin
  Result := False;
#ifdef MachineUpdater
  if not (VersionedMachineScope and IsAdmin) then Exit;
  try
    try
    if not EstablishMachineTokenOwner then begin
      Log('TSUGI could not establish the protected machine token owner.');
      Exit;
    end;
    Directory := ExpandConstant('{tmp}');
    if not PinMachineTempDirectory(Directory) then Exit;
    Helper := AddBackslash(Directory) + 'TsugiMachineUpdater.exe';
    if not FileExists(Helper) then begin
      if Uninstalling then begin
        { Never launch a machine helper from a potentially modified install
          directory. Copy its compile-time verified bytes to Inno's protected
          elevated temporary directory and verify/pin that copy again. }
        Installed := ExpandConstant('{app}\TsugiMachineUpdater.exe');
        if not OrdinaryFilePath(Installed) then Exit;
        Stream := TFileStream.Create(Installed, $20);
        try
          if (WinFileInfo(Stream.Handle, Info) = 0) or (Info.Links <> 1) or
             ((Info.Attributes and $410) <> 0) or
             (CompareText(GetSHA256OfStream(Stream), '{#MachineUpdaterSha256}') <> 0) then Exit;
          if not CopyFile(Installed, Helper, True) then Exit;
        finally
          Stream.Free;
        end;
      end else
        ExtractTemporaryFile('TsugiMachineUpdater.exe');
    end;
    if not OrdinaryFilePath(Helper) then Exit;
    HelperHandle := OpenVersionedGate(Helper, $800E0000, 1, 0, 3, $00200080, 0);
    if HelperHandle = THandle($FFFFFFFF) then Exit;
    try
      if (WinFileInfo(HelperHandle, Info) = 0) or (Info.Links <> 1) or
         ((Info.Attributes and $410) <> 0) or not OrdinaryFilePath(Helper) or
         not ExactMachineTempAcl(HelperHandle, False) then Exit;
      HelperStream := THandleStream.Create(HelperHandle);
      try
        if CompareText(GetSHA256OfStream(HelperStream), '{#MachineUpdaterSha256}') <> 0 then Exit;
      finally
        HelperStream.Free;
      end;
      Args := Mode;
      if (Mode = '--machine-setup-check') or (Mode = '--machine-setup-commit') or
         (Mode = '--machine-uninstall') then begin
        if VersionedGateHandle = 0 then Exit;
        Args := Mode + ' ' + IntToStr(Int64(VersionedGateHandle));
      end;
      Status := -1;
      Result := Exec(Helper, Args, Directory, SW_HIDE, ewWaitUntilTerminated, Status) and (Status = 0);
      Log('TSUGI protected machine maintenance ' + Mode + ': exit ' + IntToStr(Status));
    finally
      CloseVersionedGate(HelperHandle);
    end;
    except
      Log('TSUGI could not start protected machine maintenance.');
    end;
  finally
    ReleaseMachineTempPins;
  end;
#endif
end;

function RunSetupCommit: Boolean;
begin
  if VersionedMachineScope then Result := RunMachineMaintenance(False, '--machine-setup-commit')
  else Result := RunVersionedMaintenance(ExpandConstant('{app}'), '--versioned-setup-commit', False);
end;

function LaunchedManually: Boolean;
begin
  Result := ExpandConstant('{param:TSUGIUPDATER|0}') <> '1';
end;

function CanLaunchAfterSetup: Boolean;
begin
  Result := LaunchedManually and not VersionedCommitFailed;
end;

function GetCustomSetupExitCode: Integer;
begin
  Result := 0;
  if VersionedCommitFailed then Result := 100;
end;

procedure LoadSetupFonts;
begin
  { FR_PRIVATE scopes registration to Setup's process, never Windows or users. }
  try
    ExtractTemporaryFile('Onest-Regular.ttf');
    OnestPath := ExpandConstant('{tmp}\Onest-Regular.ttf');
    OnestRegistered := AddPrivateFont(OnestPath, $10, 0) > 0;
    if OnestRegistered then begin
      WizardForm.Font.Name := 'Onest';
      Log('TSUGI private font selected: Onest');
    end;
    ExtractTemporaryFile('Outfit-SemiBold.ttf');
    OutfitPath := ExpandConstant('{tmp}\Outfit-SemiBold.ttf');
    OutfitRegistered := AddPrivateFont(OutfitPath, $10, 0) > 0;
    if OutfitRegistered then begin
      WizardForm.PageNameLabel.Font.Name := 'Outfit SemiBold';
      WizardForm.PageNameLabel.Font.Style := [];
      Log('TSUGI private font selected: Outfit SemiBold');
    end;
  except
    Log('Optional TSUGI Setup fonts could not load; retaining the native font.');
  end;
end;

procedure MinimizeSetup(Sender: TObject);
begin
  ShowSetupWindow(WizardForm.Handle, 6);  { SW_MINIMIZE }
end;

procedure CloseSetup(Sender: TObject);
begin
  { Route through Inno's own cancellation and confirmation, never terminate Setup. }
  if WizardForm.CancelButton.Visible and WizardForm.CancelButton.Enabled then
    WizardForm.Close;
end;

function UseBrandedSetup: Boolean;
var
  I: Integer;
begin
  Result := False;
  if HighContrastActive or not IsDarkInstallMode then Exit;
  for I := 1 to ParamCount do
    if CompareText(ParamStr(I), '/NOSTYLE') = 0 then Exit;
  Result := True;
end;

procedure ReflowSetupHeader;
var
  Gutter, RowHeight, RowTop, HeaderHeight, Delta: Integer;
begin
  if not Assigned(SetupClose) then Exit;
  Gutter := WizardForm.InnerNotebook.Left;
  SetupClose.Left := WizardForm.MainPanel.ClientWidth - Gutter - SetupClose.Width;
  SetupMinimize.Left := SetupClose.Left - ScaleX(8) - SetupMinimize.Width;
  WizardForm.WizardSmallBitmapImage.Left := SetupMinimize.Left - ScaleX(8) - WizardForm.WizardSmallBitmapImage.Width;
  WizardForm.PageNameLabel.Left := Gutter;
  WizardForm.PageNameLabel.Width := WizardForm.WizardSmallBitmapImage.Left - Gutter - ScaleX(12);
  WizardForm.PageNameLabel.WordWrap := True;
  WizardForm.PageNameLabel.AdjustHeight;
  RowTop := ScaleY(8);
  RowHeight := WizardForm.WizardSmallBitmapImage.Height;
  if SetupClose.Height > RowHeight then RowHeight := SetupClose.Height;
  if WizardForm.PageNameLabel.Height > RowHeight then RowHeight := WizardForm.PageNameLabel.Height;
  WizardForm.PageNameLabel.Top := RowTop + (RowHeight - WizardForm.PageNameLabel.Height) div 2;
  WizardForm.WizardSmallBitmapImage.Top := RowTop + (RowHeight - WizardForm.WizardSmallBitmapImage.Height) div 2;
  SetupMinimize.Top := RowTop + (RowHeight - SetupMinimize.Height) div 2;
  SetupClose.Top := RowTop + (RowHeight - SetupClose.Height) div 2;
  { Description owns a full row; it must not wrap into the native button row. }
  WizardForm.PageDescriptionLabel.Left := Gutter;
  WizardForm.PageDescriptionLabel.Width := WizardForm.InnerNotebook.Width;
  WizardForm.PageDescriptionLabel.Top := RowTop + RowHeight + ScaleY(6);
  WizardForm.PageDescriptionLabel.WordWrap := True;
  WizardForm.PageDescriptionLabel.AdjustHeight;
  HeaderHeight := WizardForm.PageDescriptionLabel.Top + WizardForm.PageDescriptionLabel.Height + ScaleY(10);
  if HeaderHeight < OriginalHeaderHeight then HeaderHeight := OriginalHeaderHeight;
  Delta := HeaderHeight - OriginalHeaderHeight;
  WizardForm.MainPanel.Height := HeaderHeight;
  WizardForm.InnerNotebook.SetBounds(Gutter, OriginalNotebookTop + Delta,
    WizardForm.InnerNotebook.Width, OriginalNotebookHeight - Delta);
end;

{ Win32 timer follows the pinned Inno Setup 6.7.4 Examples/CodeDll.iss
  Longword ABI (the compiler targets 32-bit Setup, even in x64 install mode).
  It runs only while interactive Setup is on Installing. No sleep, download or game logic
  executes in the native UI thread. }
function SetSetupTimer(Window, ID, Interval, Callback: Longword): Longword;
  external 'SetTimer@user32.dll stdcall';
function KillSetupTimer(Window, ID: Longword): Integer;
  external 'KillTimer@user32.dll stdcall';
function SetupForegroundWindow: Longword;
  external 'GetForegroundWindow@user32.dll stdcall';
function SetupWindowMinimized(Window: HWND): Integer;
  external 'IsIconic@user32.dll stdcall';
function SetupAnimationPreference(Action, Param: Longword; var Enabled: Integer; Flags: Longword): Integer;
  external 'SystemParametersInfoW@user32.dll stdcall';

function TetrisColor(Value: Char): TColor;
begin
  { Exact sRGB conversions of the seven dark-mode OKLCH tokens in the supplied
    demo. Empty = foreground 10%; clear = foreground; dead = foreground 45%. }
  case Value of
    '1': Result := $00EED321; { #21D3EE }
    '2': Result := $0016CCFA; { #FACC16 }
    '3': Result := $00FA8BA7; { #A78BFA }
    '4': Result := $0080DE4A; { #4ADE80 }
    '5': Result := $007171F8; { #F87171 }
    '6': Result := $00FAA560; { #60A5FA }
    '7': Result := $003C92FB; { #FB923C }
    '8': Result := SetupInkColor;
    '9': Result := $0070777B;
    else Result := $0034302E;
  end;
end;

{ FillRect writes the entire exclusive rectangle. GDI Rectangle/RoundRect
  with psClear reserves the last edge and collapses 3px rounded cells. }
procedure FillSetupRect(Canvas: TCanvas; Left, Top, Right, Bottom: Integer; Color: TColor);
var
  Bounds: TRect;
begin
  if (Right <= Left) or (Bottom <= Top) then Exit;
  Bounds.Left := Left; Bounds.Top := Top;
  Bounds.Right := Right; Bounds.Bottom := Bottom;
  Canvas.Brush.Color := Color;
  Canvas.FillRect(Bounds);
end;

procedure PaintSetupTetris(Index: Integer);
var
  Frame: String;
  X, Y, Left, Top, Right, Bottom, RadiusX, RadiusY: Integer;
  Color: TColor;
begin
  if not Assigned(SetupTetrisFrames) or not Assigned(SetupTetris) then Exit;
  if (Index < 0) or (Index >= SetupTetrisFrames.Count) then Exit;
  Frame := SetupTetrisFrames[Index];
  if Length(Frame) <> 128 then Exit;
  FillSetupRect(SetupTetris.Bitmap.Canvas, 0, 0, SetupTetris.Width, SetupTetris.Height, SetupCanvasColor);
  for Y := 0 to 15 do
    for X := 0 to 7 do begin
      Left := ScaleX(X * 4); Top := ScaleY(Y * 4);
      Right := ScaleX(X * 4 + 3); Bottom := ScaleY(Y * 4 + 3);
      Color := TetrisColor(Frame[Y * 8 + X + 1]);
      RadiusX := ScaleX(1); RadiusY := ScaleY(1);
      if ((Right - Left) > 2 * RadiusX) and ((Bottom - Top) > 2 * RadiusY) then begin
        { Two overlapping spans keep the complete rounded cell center and
          leave only the four corners empty, even at 96 DPI. }
        FillSetupRect(SetupTetris.Bitmap.Canvas, Left + RadiusX, Top, Right - RadiusX, Bottom, Color);
        FillSetupRect(SetupTetris.Bitmap.Canvas, Left, Top + RadiusY, Right, Bottom - RadiusY, Color);
      end else FillSetupRect(SetupTetris.Bitmap.Canvas, Left, Top, Right, Bottom, Color);
    end;
  SetupTetris.Invalidate;
end;

procedure StopSetupTetris;
begin
  if SetupTetrisTimer <> 0 then begin
    KillSetupTimer(0, SetupTetrisTimer);
    SetupTetrisTimer := 0;
  end;
  if Assigned(SetupTetris) then SetupTetris.Visible := False;
end;

procedure SetupTetrisTick(Window, MessageID, TimerID, Time: Longword);
begin
  if (SetupTetrisTimer = 0) or (TimerID <> SetupTetrisTimer) or SetupDone then Exit;
  { Win32 BOOL is a 32-bit integer, not a Pascal Boolean in Inno 6. }
  if SetupWindowMinimized(WizardForm.Handle) <> 0 then Exit;
  if SetupForegroundWindow() <> Longword(WizardForm.Handle) then Exit;
  SetupTetrisFrame := (SetupTetrisFrame + 1) mod SetupTetrisFrames.Count;
  PaintSetupTetris(SetupTetrisFrame);
end;

procedure StartSetupTetris;
var
  Animation: Integer;
begin
  if not Assigned(SetupTetris) or not Assigned(SetupTetrisFrames) then Exit;
  if SetupTetrisFrames.Count = 0 then Exit;
  if SetupTetrisTimer <> 0 then Exit;
  SetupTetris.Visible := True;
  { SPI_GETCLIENTAREAANIMATION, respects Windows accessibility preference. }
  Animation := 0;
  if (SetupAnimationPreference($1042, 0, Animation, 0) = 0) or (Animation = 0) then begin
    PaintSetupTetris(Round(SetupTetrisFrames.Count * 0.55));
    Exit;
  end;
  SetupTetrisFrame := 0;
  PaintSetupTetris(SetupTetrisFrame);
  SetupTetrisTimer := SetSetupTimer(0, 0, 40, CreateCallback(@SetupTetrisTick));
end;

procedure CurPageChanged(CurPageID: Integer);
begin
  if (CurPageID = wpFinished) and VersionedCommitFailed then begin
    WizardForm.FinishedHeadingLabel.Caption := 'TSUGI needs repair';
    WizardForm.FinishedLabel.Caption := 'The versioned installation could not be committed. Close TSUGI and retry Setup. Your personal data has not been removed.';
  end;
  if Assigned(SetupClose) then begin
    ReflowSetupHeader;
    SetupClose.Enabled := WizardForm.CancelButton.Visible and WizardForm.CancelButton.Enabled;
    if CurPageID = wpSelectDir then
      WizardForm.ActiveControl := WizardForm.DirEdit
    else if CurPageID = wpSelectTasks then
      WizardForm.ActiveControl := WizardForm.TasksList
    else if (CurPageID = wpInstalling) and Assigned(SetupTrack) then begin
      { The original gauge is still updated by Setup. Only its paint is replaced. }
      WizardForm.ProgressGauge.Visible := False;
      SetupTrack.Visible := True;
      StartSetupTetris;
    end else StopSetupTetris;
  end;
end;

procedure AddSetupWindowControls;
begin
  OriginalHeaderHeight := WizardForm.MainPanel.Height;
  OriginalNotebookTop := WizardForm.InnerNotebook.Top;
  OriginalNotebookHeight := WizardForm.InnerNotebook.Height;
  WizardForm.PageNameLabel.Font.Size := 12;
  SetupMinimize := TNewButton.Create(WizardForm);
  SetupMinimize.Parent := WizardForm.MainPanel;
  SetupMinimize.Caption := 'Minimize';
  SetupMinimize.Width := ScaleX(72);
  SetupMinimize.Height := ScaleY(30);
  SetupMinimize.OnClick := @MinimizeSetup;
  SetupClose := TNewButton.Create(WizardForm);
  SetupClose.Parent := WizardForm.MainPanel;
  SetupClose.Caption := '× Close';
  SetupClose.Width := ScaleX(58);
  SetupClose.Height := ScaleY(30);
  SetupClose.OnClick := @CloseSetup;
  ReflowSetupHeader;
end;

procedure DrawSetupTrack(Percent: Integer);
var
  Width, Height, FillWidth, Diameter: Integer;
begin
  Width := SetupTrack.Width;
  Height := SetupTrack.Height;
  if (Width <= 0) or (Height <= 0) then Exit;
  FillWidth := Round(Width * Percent / 100.0);
  SetupTrack.Bitmap.AlphaFormat := afIgnored;
  SetupTrack.Bitmap.Width := Width;
  SetupTrack.Bitmap.Height := Height;
  SetupTrack.Bitmap.Canvas.Pen.Style := psClear;
  FillSetupRect(SetupTrack.Bitmap.Canvas, 0, 0, Width, Height, SetupCanvasColor);
  SetupTrack.Bitmap.Canvas.Brush.Color := SetupTrackColor;
  SetupTrack.Bitmap.Canvas.RoundRect(0, 0, Width, Height, Height, Height);
  if FillWidth > 0 then begin
    Diameter := Height;
    if FillWidth < Diameter then Diameter := FillWidth;
    SetupTrack.Bitmap.Canvas.Brush.Color := SetupInkColor;
    SetupTrack.Bitmap.Canvas.RoundRect(0, 0, FillWidth, Height, Diameter, Diameter);
  end;
  SetupTrack.Invalidate;
end;

procedure RenderSetupProgress(Percent: Integer; Done: Boolean);
var
  EndX, PillX, PillWidth, TextHeight: Integer;
begin
  if not Assigned(SetupPill) then Exit;
  if (LastSetupPercent = Percent) and (SetupDone = Done) then Exit;
  LastSetupPercent := Percent;
  SetupDone := Done;
  if Done then begin
    SetupProgress.Caption := 'Done';
    SetupPill.Color := SetupDoneColor;
    SetupProgress.Font.Color := SetupDoneInkColor;
  end else begin
    SetupProgress.Caption := 'Installing ' + IntToStr(Percent) + '%';
    SetupPill.Color := SetupInkColor;
    SetupProgress.Font.Color := SetupCanvasColor;
    DrawSetupTrack(Percent);
  end;
  SetupProgress.Color := SetupPill.Color;
  SetupTrack.Bitmap.Canvas.Font.Assign(SetupProgress.Font);
  PillWidth := SetupTrack.Bitmap.Canvas.TextWidth(SetupProgress.Caption) + ScaleX(20);
  TextHeight := SetupTrack.Bitmap.Canvas.TextHeight(SetupProgress.Caption) + ScaleY(2);
  EndX := Round(SetupTrack.Width * Percent / 100.0);
  { Match the supplied moving capsule: right edge meets the measured fill,
    flipping near zero and clamping both edges to the track. }
  PillX := EndX;
  if Percent >= 14 then PillX := EndX - PillWidth;
  if Done or (PillX < 0) then PillX := 0;
  if PillX + PillWidth > SetupTrack.Width then PillX := SetupTrack.Width - PillWidth;
  SetupPill.SetBounds(SetupTrack.Left + PillX, SetupTrack.Top - ScaleY(34), PillWidth, ScaleY(28));
  SetupProgress.SetBounds(0, (SetupPill.Height - TextHeight) div 2, PillWidth, TextHeight);
  RoundSetupControl(SetupPill);
  SetupTrack.Visible := not Done;
  SetupStageLabel.Visible := not Done;
end;

procedure AddSetupProgress;
var
  LoaderWidth, LoaderHeight, TextLeft, TextWidth: Integer;
begin
  { The reference demo is 8 columns × 16 rows, 3px cells with 1px gaps.
    Scale exact cell coordinates at the actual Windows DPI. The existing
    real status/path and measured progress remain separate and truthful. }
  LoaderWidth := ScaleX(31);
  LoaderHeight := ScaleY(63);
  try
    ExtractTemporaryFile('tetris-frames.txt');
    SetupTetrisFrames := TStringList.Create;
    SetupTetrisFrames.LoadFromFile(ExpandConstant('{tmp}\tetris-frames.txt'));
    if SetupTetrisFrames.Count > 0 then begin
      SetupTetris := TBitmapImage.Create(WizardForm);
      SetupTetris.Parent := WizardForm.InstallingPage;
      SetupTetris.AutoSize := False;
      SetupTetris.Stretch := False;
      SetupTetris.BackColor := SetupCanvasColor;
      SetupTetris.SetBounds(WizardForm.ProgressGauge.Left, ScaleY(10), LoaderWidth, LoaderHeight);
      SetupTetris.Bitmap.AlphaFormat := afIgnored;
      SetupTetris.Bitmap.Width := LoaderWidth;
      SetupTetris.Bitmap.Height := LoaderHeight;
      SetupTetris.Visible := False;
      TextLeft := SetupTetris.Left + LoaderWidth + ScaleX(20);
      TextWidth := WizardForm.ProgressGauge.Left + WizardForm.ProgressGauge.Width - TextLeft;
      WizardForm.StatusLabel.Left := TextLeft;
      WizardForm.StatusLabel.Width := TextWidth;
      WizardForm.FilenameLabel.Left := TextLeft;
      WizardForm.FilenameLabel.Width := TextWidth;
    end;
  except
    { A decorative asset must never stop installation. }
    Log('Optional Tetris loader could not be initialized.');
  end;
  { Give the real status and filename their own rows. Long names are shortened
    using the font's measured width rather than clipped into the next control. }
  WizardForm.StatusLabel.AutoSize := False;
  WizardForm.StatusLabel.Top := ScaleY(20);
  WizardForm.StatusLabel.Height := ScaleY(20);
  { Inno writes raw file names to its internal label asynchronously. Keep it
    as the source, not the visible control, so unshortened paths never flash. }
  SetupFilename := TNewStaticText.Create(WizardForm);
  SetupFilename.Parent := WizardForm.InstallingPage;
  SetupFilename.AutoSize := False;
  SetupFilename.WordWrap := False;
  SetupFilename.ShowAccelChar := False;
  SetupFilename.Font.Assign(WizardForm.FilenameLabel.Font);
  SetupFilename.SetBounds(WizardForm.FilenameLabel.Left,
    WizardForm.StatusLabel.Top + WizardForm.StatusLabel.Height + ScaleY(4),
    WizardForm.FilenameLabel.Width, ScaleY(20));
  SetupFilename.ShowHint := True;
  SetupFilename.Caption := '';
  WizardForm.FilenameLabel.Visible := False;
  LastSetupFilename := '';
  SetupTrack := TBitmapImage.Create(WizardForm);
  SetupTrack.Parent := WizardForm.InstallingPage;
  SetupTrack.AutoSize := False;
  SetupTrack.Stretch := False;
  SetupTrack.BackColor := SetupCanvasColor;
  SetupTrack.SetBounds(WizardForm.ProgressGauge.Left,
    SetupFilename.Top + SetupFilename.Height + ScaleY(58),
    WizardForm.ProgressGauge.Width, ScaleY(10));
  SetupPill := TPanel.Create(WizardForm);
  SetupPill.Parent := WizardForm.InstallingPage;
  SetupPill.BevelOuter := bvNone;
  SetupPill.ParentBackground := False;
  SetupPill.StyleElements := [];
  SetupProgress := TNewStaticText.Create(WizardForm);
  SetupProgress.Parent := SetupPill;
  SetupProgress.AutoSize := False;
  SetupProgress.Alignment := taCenter;
  SetupProgress.ShowAccelChar := False;
  SetupProgress.ParentBackground := False;
  SetupProgress.StyleElements := [];
  if OnestRegistered then SetupProgress.Font.Name := 'Onest';
  SetupProgress.Font.Size := 9;
  SetupProgress.Font.Style := [fsBold];
  SetupStageLabel := TNewStaticText.Create(WizardForm);
  SetupStageLabel.Parent := WizardForm.InstallingPage;
  SetupStageLabel.AutoSize := False;
  SetupStageLabel.Caption := 'INSTALL';
  SetupStageLabel.Font.Color := SetupInkColor;
  SetupStageLabel.Font.Style := [fsBold];
  SetupStageLabel.SetBounds(SetupTrack.Left, SetupTrack.Top + SetupTrack.Height + ScaleY(6),
    SetupTrack.Width, ScaleY(18));
  LastSetupPercent := -1;
  RenderSetupProgress(0, False);
  WizardForm.ProgressGauge.Visible := False;
end;

procedure InitializeWizard;
var
  CornerPreference, InitialTasksHeight, Delta: Integer;
begin
  { Keep Inno's ordinary folder, scope, navigation, Cancel and Finish controls.
    Conventional native controls stay intact in silent and accessibility mode. }
  if WizardSilent or not UseBrandedSetup then Exit;
  WizardForm.BorderStyle := bsNone;
  CornerPreference := 2;  { Windows 11 rounded window corners; older Windows ignores this attribute. }
  SetDwmWindowAttribute(WizardForm.Handle, 33, CornerPreference, 4);
  WizardForm.PageNameLabel.Font.Style := [fsBold];
  LoadSetupFonts;
  AddSetupWindowControls;
  { Inno measures this label before our private fonts are applied. Reflow it
    with the actual font and preserve the list's bottom, just as Inno does. }
  InitialTasksHeight := WizardForm.SelectTasksLabel.Height;
  WizardForm.SelectTasksLabel.WordWrap := True;
  WizardForm.SelectTasksLabel.AdjustHeight;
  if WizardForm.SelectTasksLabel.Height < InitialTasksHeight then
    WizardForm.SelectTasksLabel.Height := InitialTasksHeight;
  WizardForm.SelectTasksLabel.Height := WizardForm.SelectTasksLabel.Height + ScaleY(4);
  Delta := WizardForm.SelectTasksLabel.Height - InitialTasksHeight;
  WizardForm.TasksList.SetBounds(WizardForm.TasksList.Left, WizardForm.TasksList.Top + Delta,
    WizardForm.TasksList.Width, WizardForm.TasksList.Height - Delta);
  WizardForm.Bevel.Visible := False;
  WizardForm.Bevel1.Visible := False;
  AddSetupProgress;
end;

procedure UpdateSetupFilename;
var
  Filename, Display: String;
  Available: Integer;
begin
  if not Assigned(SetupFilename) or not Assigned(SetupTrack) then Exit;
  { The engine owns the source caption; our fixed-width label only receives a
    measured, safe display value. Keep the actual full path as the tooltip. }
  WizardForm.FilenameLabel.Visible := False;
  Filename := WizardForm.FilenameLabel.Caption;
  if Filename = LastSetupFilename then Exit;
  LastSetupFilename := Filename;
  SetupFilename.Hint := Filename;
  { Paths are not necessary for recognizing the file being installed.
    Keep the basename visible and the complete unmodified path in its hint.
    Reserve 20% for native font rasterization variation in addition to
    the existing optical gutter; the CI measures the actual control font. }
  Available := (SetupFilename.Width * 4) div 5 - ScaleX(12);
  if Available < 1 then begin SetupFilename.Caption := ''; Exit; end;
  Display := ExtractFileName(Filename);
  if Display = '' then Display := Filename;
  SetupTrack.Bitmap.Canvas.Font.Assign(SetupFilename.Font);
  if SetupTrack.Bitmap.Canvas.TextWidth(Display) > Available then begin
    while (Length(Display) > 0) and (SetupTrack.Bitmap.Canvas.TextWidth('...' + Display) > Available) do
      Delete(Display, 1, 1);
    if SetupTrack.Bitmap.Canvas.TextWidth('...' + Display) <= Available then
      Display := '...' + Display
    else Display := '';
  end;
  SetupFilename.Caption := Display;
end;

procedure CurInstallProgressChanged(CurProgress, MaxProgress: Integer);
var
  Percent: Integer;
begin
  if Assigned(SetupClose) then
    SetupClose.Enabled := WizardForm.CancelButton.Visible and WizardForm.CancelButton.Enabled;
  if Assigned(SetupTrack) and not SetupDone and (MaxProgress > 0) then begin
    UpdateSetupFilename;
    Percent := Round(100.0 * CurProgress / MaxProgress);
    if Percent < 0 then Percent := 0;
    if Percent > 100 then Percent := 100;
    WizardForm.ProgressGauge.Visible := False;
    RenderSetupProgress(Percent, False);
  end;
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  { A full file bar is not a completion signal while Setup still runs its
    other operations. Collapse only once the real post-install step starts. }
  if CurStep = ssPostInstall then begin
    if VersionedInstallScope then begin
      { Inno has written payload, registry, stable executable and marker.
        A failed native commit must not launch an incomplete installation. }
      if (VersionedGateHandle = 0) or
         not RunSetupCommit then begin
        VersionedCommitFailed := True;
        Log('TSUGI versioned setup commit failed; returning a nonzero exit and disabling launch.');
        if not WizardSilent then begin
          WizardForm.FinishedHeadingLabel.Caption := 'TSUGI needs repair';
          WizardForm.FinishedLabel.Caption := 'The versioned installation could not be committed. Close TSUGI and retry Setup. Your personal data has not been removed.';
          MsgBox('TSUGI could not commit the versioned installation. Close TSUGI and retry Setup.', mbError, MB_OK);
        end;
        Exit;
      end;
      { Only after the native commit selected the newly installed payload. }
      RetireLegacyRendererFiles(ExpandConstant('{app}'));
#ifdef MachineUpdater
      if VersionedMachineScope then RetireLegacyMachineRendererFiles(ExpandConstant('{app}'));
#endif
      if not CommitRendererInventory(ExpandConstant('{app}')) then begin
        VersionedCommitFailed := True;
        Log('TSUGI could not record the committed renderer inventory. Repair Setup before continuing.');
        if not WizardSilent then
          MsgBox('TSUGI could not record installation ownership. Close TSUGI and retry Setup. Your personal data has not been removed.', mbError, MB_OK);
        Exit;
      end;
      ReleaseVersionedGate;
    end;
    if Assigned(SetupTrack) then begin
      StopSetupTetris;
      RenderSetupProgress(100, True);
    end;
  end;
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


function HasVersionedResidue(Root: String): Boolean;
begin
  Result := ExistsAt(AddBackslash(Root) + 'TsugiLauncher.exe') or
    ExistsAt(AddBackslash(Root) + '.tsugi-versions');
end;

function HasMachineResidue(Root: String): Boolean;
begin
  Result := ExistsAt(AddBackslash(Root) + '.tsugi-versioned-machine') or
    ExistsAt(AddBackslash(Root) + '.tsugi-machine-gate') or
    ExistsAt(AddBackslash(Root) + '.tsugi-machine-versions') or
    ExistsAt(AddBackslash(Root) + 'TsugiMachineUpdater.exe');
end;

function IsOrdinaryGateOnlyDirectory(Root, GateName: String): Boolean;
var
  Entry: TFindRec;
  Gate: String;
begin
  Result := False;
  Gate := AddBackslash(Root) + GateName;
  if not OrdinaryFilePath(Gate) then Exit;
  if not FindFirst(AddBackslash(Root) + '*', Entry) then Exit;
  try
    repeat
      if (Entry.Name <> '.') and (Entry.Name <> '..') and
         (CompareText(Entry.Name, GateName) <> 0) then Exit;
    until not FindNext(Entry);
  finally
    FindClose(Entry);
  end;
  { AcquireVersionedGate below separately verifies zero bytes and one link. }
  Result := True;
end;


{ Inno Setup 6.7.4's published source defines the 448-byte packed
  TUninstallLogHeader (Setup.UninstallLog.pas; Shared.Struct.pas).
  Older admin/power-user flags are sticky when appending, independent of
  registry scope. Accept only the exact known format; never modify a log. }
function LegacyHeaderWord(var Header: TLegacyLogHeader; Offset: Integer): Cardinal;
begin
  Result := Cardinal(Header.Bytes[Offset]) or
    (Cardinal(Header.Bytes[Offset + 1]) shl 8) or
    (Cardinal(Header.Bytes[Offset + 2]) shl 16) or
    (Cardinal(Header.Bytes[Offset + 3]) shl 24);
end;

function LegacyHeaderText(var Header: TLegacyLogHeader; Offset, Width: Integer; Expected: String): Boolean;
var
  I: Integer;
begin
  Result := False;
  for I := 0 to Width - 1 do begin
    if I < Length(Expected) then begin
      if Header.Bytes[Offset + I] <> Ord(Expected[I + 1]) then Exit;
    end else if Header.Bytes[Offset + I] <> 0 then Exit;
  end;
  Result := True;
end;

function LegacyHeaderCrc(var Header: TLegacyLogHeader): Cardinal;
var
  I, Bit: Integer;
  Crc: Cardinal;
begin
  Crc := $FFFFFFFF;
  for I := 0 to 443 do begin
    Crc := Crc xor Header.Bytes[I];
    for Bit := 0 to 7 do begin
      if (Crc and 1) <> 0 then Crc := (Crc shr 1) xor $EDB88320
      else Crc := Crc shr 1;
    end;
  end;
  Result := Crc xor $FFFFFFFF;
end;

function LegacySingleOrdinaryFile(Root, Pattern, ExpectedPath: String): Boolean;
var
  Entry: TFindRec;
  Path: String;
  Stream: TFileStream;
  Info: TBundleFileInfo;
  Count: Integer;
begin
  Result := False;
  Count := 0;
  if not FindFirst(AddBackslash(Root) + Pattern, Entry) then Exit;
  try
    repeat
      Count := Count + 1;
      Path := AddBackslash(Root) + Entry.Name;
      if (Count <> 1) or (CompareText(Path, ExpectedPath) <> 0) or
         not OrdinaryFilePath(Path) then Exit;
    until not FindNext(Entry);
  finally
    FindClose(Entry);
  end;
  Stream := TFileStream.Create(ExpectedPath, $20);
  try
    Result := (WinFileInfo(Stream.Handle, Info) <> 0) and
      (Info.Links = 1) and ((Info.Attributes and $410) = 0);
  finally
    Stream.Free;
  end;
end;

function LegacyMigrationProblem(Root: String): String;
var
  RegisteredRoot, Command, Exe, LogPath, Name: String;
  Stream: TFileStream;
  Header: TLegacyLogHeader;
  Info: TBundleFileInfo;
  BytesRead, Flags, EndOffset, RecordCount: Cardinal;
  Quote, I: Integer;
begin
  Result := 'TSUGI could not verify the original per-user uninstall log.' + LegacyRepair;
  try
    if not RegQueryStringValue(HKCU64, LegacyUninstallKey, 'Inno Setup: App Path', RegisteredRoot) or
       (CompareText(RemoveBackslashUnlessRoot(RegisteredRoot), RemoveBackslashUnlessRoot(Root)) <> 0) or
       not RegQueryStringValue(HKCU64, LegacyUninstallKey, 'UninstallString', Command) then Exit;
    if (Length(Command) < 3) or (Command[1] <> '"') then Exit;
    Quote := Pos('"', Copy(Command, 2, Length(Command))) + 1;
    if Quote <= 2 then Exit;
    if (Copy(Command, Quote + 1, Length(Command)) <> '') and
       (CompareText(Copy(Command, Quote + 1, Length(Command)), ' /LOG') <> 0) then Exit;
    Exe := Copy(Command, 2, Quote - 2);
    Name := ExtractFileName(Exe);
    if (CompareText(ExtractFileDir(Exe), RemoveBackslashUnlessRoot(Root)) <> 0) or
       (Length(Name) <> 12) or (CompareText(Copy(Name, 1, 5), 'unins') <> 0) or
       (CompareText(Copy(Name, 9, 4), '.exe') <> 0) then Exit;
    for I := 6 to 8 do
      if (Name[I] < '0') or (Name[I] > '9') then Exit;
    LogPath := ChangeFileExt(Exe, '.dat');
    if not LegacySingleOrdinaryFile(Root, 'unins*.exe', Exe) or
       not LegacySingleOrdinaryFile(Root, 'unins*.dat', LogPath) then Exit;
    Stream := TFileStream.Create(LogPath, $20);
    try
      if WinFileInfo(Stream.Handle, Info) = 0 then Exit;
      if (Info.Links <> 1) or ((Info.Attributes and $410) <> 0) or
         (Info.SizeHigh <> 0) or (Info.SizeLow < 448) then Exit;
      BytesRead := 0;
      if (ReadLegacyLogHeader(Stream.Handle, Header, 448, BytesRead, 0) = 0) or
         (BytesRead <> 448) then Exit;
      EndOffset := LegacyHeaderWord(Header, 328);
      RecordCount := LegacyHeaderWord(Header, 324);
      if not LegacyHeaderText(Header, 0, 64, 'Inno Setup Uninstall Log (b) 64-bit') or
         not LegacyHeaderText(Header, 64, 128, 'G1NYU.TSUGI.Windows') or
         (LegacyHeaderWord(Header, 320) <> 1054) or
         (RecordCount = 0) or
         (EndOffset <= 448) or (EndOffset <> Info.SizeLow) or
         (LegacyHeaderWord(Header, 444) = $11111111) or
         (LegacyHeaderWord(Header, 444) <> LegacyHeaderCrc(Header)) then Exit;
      if RecordCount > (EndOffset - 448) div 10 then Exit;
      Flags := LegacyHeaderWord(Header, 332);
      if ((Flags and $FFFFC082) <> 0) or ((Flags and $20) = 0) then Exit;
      if (Flags and $41) <> 0 then begin
        Result := 'The original TSUGI per-user installation requires administrator privileges to uninstall.' + LegacyRepair;
        Exit;
      end;
      Result := '';
    finally
      Stream.Free;
    end;
  except
    Log('TSUGI could not safely read the original uninstall log.');
  end;
end;

function OrdinaryExistingAncestor(Path: String): Boolean;
var
  Parent: String;
begin
  Result := False;
  while not DirExists(Path) do begin
    Parent := ExtractFileDir(Path);
    if (Parent = '') or (Parent = Path) then Exit;
    Path := Parent;
  end;
  Result := OrdinaryFilePath(Path);
end;

function AcquireVersionedGate(Root: String): Boolean;
var
  Gate: String;
  Disposition: Cardinal;
  Handle: THandle;
  Info: TBundleFileInfo;
begin
  Result := False;
  if VersionedGateHandle <> 0 then begin
    Result := CompareText(VersionedGateRoot, Root) = 0;
    Exit;
  end;
  if not OrdinaryFilePath(Root) then Exit;
  if VersionedMachineScope then begin
    Gate := AddBackslash(Root) + '.tsugi-machine-gate';
    { The trusted elevated preflight creates this protected file. Do not
      silently create a machine gate with an arbitrary inherited ACL. }
    Disposition := 3;
    if not OrdinaryFilePath(Gate) then Exit;
  end else begin
    Gate := AddBackslash(Root) + '.tsugi-versioned-gate';
    Disposition := 4;
    if ExistsAt(Gate) and not OrdinaryFilePath(Gate) then Exit;
  end;
  { OPEN_ALWAYS, never truncate; exclusive read/write/DELETE access
    with no sharing. DELETE permits handle-bound retirement at uninstall.
    FILE_FLAG_OPEN_REPARSE_POINT prevents following a swapped final symlink. }
  Handle := OpenVersionedGate(Gate, $C0010000, 0, 0, Disposition, $00200080, 0);
  if Handle = THandle($FFFFFFFF) then Exit;
  try
    if WinFileInfo(Handle, Info) = 0 then Exit;
    if (Info.Links <> 1) or ((Info.Attributes and $410) <> 0) or
       (Info.SizeHigh <> 0) or (Info.SizeLow <> 0) then Exit;
    if not OrdinaryFilePath(Gate) then Exit;
    VersionedGateHandle := Handle;
    VersionedGateRoot := Root;
    Handle := 0;
    Result := True;
  finally
    if Handle <> 0 then CloseVersionedGate(Handle);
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
  Dir, Filename: String;
  First: Integer;
begin
  Result := True;
  { Only verified, per-user updater installs may reuse files. Manual, elevated,
    malformed and fresh installs copy the complete payload as before. }
  if LaunchedManually or IsAdminInstallMode or not IsTsugiInstall(ExpandConstant('{app}')) then Exit;
  Filename := CurrentFilename;
  if Pos('{app}', Filename) = 1 then Filename := ExpandConstant(Filename);
  if Filename = '' then Exit;
  if not Assigned(CheckedUpdateFiles) then begin
    CheckedUpdateFiles := TStringList.Create;
    ReusableUpdateFiles := TStringList.Create;
  end;
  { Inno calls wildcard checks multiple times. Only hash and pin a file once. }
  if CheckedUpdateFiles.IndexOf(Filename) >= 0 then begin
    Result := ReusableUpdateFiles.IndexOf(Filename) < 0;
    Exit;
  end;
  CheckedUpdateFiles.Add(Filename);
  Dir := ExpandConstant('{app}\current');
  if Name <> '' then Dir := AddBackslash(Dir) + Name;
  First := GetArrayLength(PinnedBundleFiles);
  try
    if PinToolBundle(Index, Dir) then begin
      ReusableUpdateFiles.Add(Filename);
      Result := False;
    end;
  except
    Log('Could not reuse verified installed file; using packaged copy.');
  end;
  if Result then ReleaseBundleFiles(First);
end;

procedure DeinitializeSetup;
begin
  FreeRendererInventories;
  ReleaseVersionedGate;
  StopSetupTetris;
  if Assigned(SetupTetrisFrames) then SetupTetrisFrames.Free;
  if Assigned(ReusableUpdateFiles) then begin
    Log('Kept SHA-256 verified files: ' + IntToStr(ReusableUpdateFiles.Count));
    ReusableUpdateFiles.Free;
    CheckedUpdateFiles.Free;
  end;
  ReleaseBundleFiles(0);
  if OutfitRegistered then RemovePrivateFont(OutfitPath, $10, 0);
  if OnestRegistered then RemovePrivateFont(OnestPath, $10, 0);
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Target, Previous: String;
begin
  Result := '';
  { A /CURRENTUSER Setup explicitly launched elevated can create an elevated
    uninstaller and execute files writable by the ordinary user. Do not mix
    the token and per-user update boundary; restart normally instead. }
  if VersionedUserScope and IsAdmin then begin
    Result := 'Install for me must run without administrator privileges. Close Setup and start it normally, or choose Install for all users.';
    Exit;
  end;
  { Do not silently change the scope of an existing installation. }
  if (IsAdminInstallMode and RegKeyExists(HKCU64, 'Software\Microsoft\Windows\CurrentVersion\Uninstall\G1NYU.TSUGI.Windows_is1')) or
     (not IsAdminInstallMode and RegKeyExists(HKLM64, 'Software\Microsoft\Windows\CurrentVersion\Uninstall\G1NYU.TSUGI.Windows_is1')) then
  begin
    Result := 'TSUGI is already installed in the other installation mode. Uninstall that copy first; your personal data will be preserved.';
    Exit;
  end;
  Target := ExpandConstant('{app}');
  Previous := GetPreviousData('InstallRoot', '');
  if FileExists(AddBackslash(Target) + '.tsugi-kai-installed') or
     FileExists(AddBackslash(Target) + 'current\Tsugi-Kai.exe') then
  begin
    Result := 'This is a separate Kai installation. Choose a separate folder for TSUGI.';
    Exit;
  end;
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
  if DirExists(Target) and ContainsFiles(Target) and not IsTsugiInstall(Target) and
     not ((VersionedUserScope and IsOrdinaryGateOnlyDirectory(Target, '.tsugi-versioned-gate')) or
          (VersionedMachineScope and IsOrdinaryGateOnlyDirectory(Target, '.tsugi-machine-gate'))) then
  begin
    Result := 'Choose a new or empty folder, or your existing installed TSUGI folder.';
    Exit;
  end;
  if VersionedMachineScope then begin
    if ExistsAt(AddBackslash(Target) + '.tsugi-versioned-user') or
       ExistsAt(AddBackslash(Target) + '.tsugi-versioned-gate') or
       ExistsAt(AddBackslash(Target) + '.tsugi-versions') then begin
      Result := 'A per-user versioned installation exists in this folder. Repair it in its original scope first.';
      Exit;
    end;
    { All machine root ownership/ACL admission is performed by the new,
      independently packaged trusted helper, not the existing installation. }
    if not RunMachineMaintenance(False, '--machine-setup-preflight') or
       not RunMachineMaintenance(False, '--machine-setup-initialize') then begin
      Result := 'TSUGI could not verify the protected all-users installation folder. Repair permissions or select a suitable separate installation folder.';
      Exit;
    end;
    if not AcquireVersionedGate(Target) then begin
      Result := 'TSUGI is running, updating, or the protected installation gate is unavailable. Close every TSUGI instance and retry.';
      Exit;
    end;
    if not RunMachineMaintenance(False, '--machine-setup-check') or not PrepareRendererInventories(Target) then begin
      ReleaseVersionedGate;
      Result := 'TSUGI could not check the protected installation. Close TSUGI and retry a trusted Setup.';
    end;
    Exit;
  end;
  if not VersionedUserScope then begin
    if HasVersionedResidue(Target) or HasMachineResidue(Target) or
       ExistsAt(AddBackslash(Target) + '.tsugi-versioned-user') or
       ExistsAt(AddBackslash(Target) + '.tsugi-versioned-gate') then
      Result := 'A versioned installation or interrupted maintenance exists in this folder. Repair it in its original scope first.';
    Exit;
  end;
  if HasMachineResidue(Target) then begin
    Result := 'A machine versioned installation or interrupted maintenance exists in this folder. Repair it in its original scope first.';
    Exit;
  end;
  if HasVersionedResidue(Target) and not ExistsAt(AddBackslash(Target) + '.tsugi-versioned-user') then begin
    Result := 'TSUGI versioned installation metadata is missing. Do not overwrite this folder; use a trusted repair first.';
    Exit;
  end;
  if not OrdinaryExistingAncestor(Target) then begin
    Result := 'The selected per-user installation folder has an unsafe path.';
    Exit;
  end;
  if IsTsugiInstall(Target) and not ExistsAt(AddBackslash(Target) + '.tsugi-versioned-user') then begin
    Result := LegacyMigrationProblem(Target);
    if Result <> '' then begin
      Log(Result);
      Exit;
    end;
  end;
  if not DirExists(Target) and not ForceDirectories(Target) then begin
    Result := 'TSUGI could not create the selected installation folder.';
    Exit;
  end;
  if not AcquireVersionedGate(Target) then begin
    Result := 'TSUGI is running, updating, or the selected folder is unsafe. Close TSUGI and retry.';
    Exit;
  end;
  { A legacy/fresh installation has no marker. Its first Setup creates the
    launcher and marker, then initializes the native journal after installation. }
  if ExistsAt(AddBackslash(Target) + '.tsugi-versioned-user') and
     not RunVersionedMaintenance(Target, '--versioned-setup-check', False) then begin
    ReleaseVersionedGate;
    Result := 'TSUGI could not check the existing versioned installation. Close TSUGI and retry Setup.';
    Exit;
  end;
  if not PrepareRendererInventories(Target) then begin
    ReleaseVersionedGate;
    Result := 'TSUGI could not verify the packaged renderer inventory. Download a trusted Setup and retry.';
  end;
end;

procedure RegisterPreviousData(PreviousDataKey: Integer);
begin
  SetPreviousData(PreviousDataKey, 'InstallRoot', ExpandConstant('{app}'));
end;


function InitializeUninstall: Boolean;
var
  Root: String;
begin
  Root := ExpandConstant('{app}');
  if VersionedMachineScope and HasMachineResidue(Root) then
    Result := IsAdmin and ExistsAt(AddBackslash(Root) + '.tsugi-versioned-machine') and
      not ExistsAt(AddBackslash(Root) + '.tsugi-versioned-user') and
      not ExistsAt(AddBackslash(Root) + '.tsugi-versioned-gate') and
      not ExistsAt(AddBackslash(Root) + '.tsugi-versions')
  else if HasMachineResidue(Root) then Result := False
  else if IsAdmin and (HasVersionedResidue(Root) or ExistsAt(AddBackslash(Root) + '.tsugi-versioned-user')) then
    Result := False
  else if not VersionedUserScope then
    Result := not HasVersionedResidue(Root) and
      not ExistsAt(AddBackslash(Root) + '.tsugi-versioned-user') and
      not ExistsAt(AddBackslash(Root) + '.tsugi-versioned-gate')
  else if not ExistsAt(AddBackslash(Root) + '.tsugi-versioned-user') then
    Result := not HasVersionedResidue(Root)
  else Result := True;
  { Initialization precedes user confirmation. Never delete or change stages
    here. Missing marker with versioned inventory must fail closed. }
  if not Result then begin
    Log('TSUGI uninstall blocked by inconsistent versioned scope or marker.');
    if not UninstallSilent then
      MsgBox('TSUGI installation metadata is inconsistent. Repair this installation in its original scope before uninstalling.', mbError, MB_OK);
  end;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  Root: String;
  DeletePending: Byte;
  CurrentInventory: String;
begin
  if (CurUninstallStep = usUninstall) and VersionedMachineScope and HasMachineResidue(ExpandConstant('{app}')) then begin
    Root := ExpandConstant('{app}');
    if not (AcquireVersionedGate(Root) and RunMachineMaintenance(True, '--machine-uninstall')) then begin
      ReleaseVersionedGate;
      Log('TSUGI machine uninstall blocked; application/update active or unsafe installation metadata.');
      if not UninstallSilent then
        MsgBox('TSUGI could not safely remove the protected installation. Close every TSUGI instance and retry. Personal data is unchanged.', mbError, MB_OK);
      Abort;
    end;
    CaptureRendererInventoryForUninstall(Root);
  end;
  if (CurUninstallStep = usUninstall) and VersionedUserScope then begin
    Root := ExpandConstant('{app}');
    if ExistsAt(AddBackslash(Root) + '.tsugi-versioned-user') then begin
      { The user has now confirmed uninstall, and no Inno file has been
        removed. Abort at this event prevents removal on native failure. }
      if not (AcquireVersionedGate(Root) and
         RunVersionedMaintenance(Root, '--versioned-uninstall', True)) then begin
        ReleaseVersionedGate;
        Log('TSUGI versioned uninstall blocked; application/update active or unsafe installation metadata.');
        if not UninstallSilent then
          MsgBox('TSUGI could not safely remove the versioned installation. Close TSUGI and retry. Personal data is unchanged.', mbError, MB_OK);
        Abort;
      end;
      CaptureRendererInventoryForUninstall(Root);
    end else if HasVersionedResidue(Root) then Abort;
  end;
  if (CurUninstallStep = usPostUninstall) and (VersionedGateHandle <> 0) then begin
    if (RendererUninstallRecord <> '') and
       RegQueryStringValue(InstallerInventoryRoot, RendererInventoryKey, RendererInventoryValue, CurrentInventory) and
       (CurrentInventory = RendererUninstallRecord) then
      RegDeleteValue(InstallerInventoryRoot, RendererInventoryKey, RendererInventoryValue);
    { Mark the exact still-held gate for deletion, never close then delete
      by path. If Windows refuses, retain the harmless empty gate; do not
      retry using a path that might now refer to somebody else's file. }
    DeletePending := 1;
    if SetGateDisposition(VersionedGateHandle, 4, DeletePending, 1) = 0 then
      Log('TSUGI gate disposition failed; leaving the exact empty gate.');
    ReleaseVersionedGate;
  end;
end;

procedure DeinitializeUninstall;
begin
  ReleaseVersionedGate;
end;
