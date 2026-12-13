param([Parameter(Mandatory)][string]$Probe,[Parameter(Mandatory)][string]$Destination,[string]$Exercise)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true') { throw 'Motion capture requires the isolated Actions runner desktop.' }
Add-Type -AssemblyName System.Windows.Forms,System.Drawing.Common

Add-Type @'
using System.Runtime.InteropServices;
using System.Text;
using System.Collections.Generic;
public static class WindowAnimationSetting {
    [StructLayout(LayoutKind.Sequential)] public struct Value { public uint Size; public int Enabled; }
    [StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left,Top,Right,Bottom; }
    [StructLayout(LayoutKind.Sequential)] public struct Point { public int X,Y; }
    [DllImport("user32.dll")] public static extern bool ClientToScreen(System.IntPtr window,ref Point point);
    [DllImport("dwmapi.dll",EntryPoint="DwmGetWindowAttribute")]
    private static extern int DwmGetBounds(System.IntPtr window,uint attribute,out Rect bounds,uint size);
    public static Rect NativeCaptionPoint(System.IntPtr window) {
        Rect bounds, frame;
        if(DwmGetBounds(window,5,out bounds,16)!=0 || !GetWindowRect(window,out frame)) return new Rect();
        bounds.Left+=frame.Left; bounds.Right+=frame.Left; bounds.Top+=frame.Top; bounds.Bottom+=frame.Top;
        return bounds;
    }
    private delegate bool EnumCallback(System.IntPtr window,System.IntPtr unused);
    [DllImport("user32.dll")] private static extern bool EnumWindows(EnumCallback callback,System.IntPtr unused);
    [DllImport("user32.dll")] private static extern bool EnumChildWindows(System.IntPtr parent,EnumCallback callback,System.IntPtr unused);
    [DllImport("user32.dll")] private static extern System.IntPtr GetParent(System.IntPtr child);
    public sealed class ChildGeometry {
        public string Handle { get; set; }
        public string Parent { get; set; }
        public string WindowClass { get; set; }
        public bool Visible { get; set; }
        public int Width { get; set; }
        public int Height { get; set; }
        public int ClientWidth { get; set; }
        public int ClientHeight { get; set; }
    }
    public static ChildGeometry[] ChildBounds(System.IntPtr parent) {
        var items=new List<ChildGeometry>();
        EnumChildWindows(parent,(child,_) => {
            if(items.Count>=24) return false;
            Rect bounds, client;
            if(!GetWindowRect(child,out bounds) || !GetClientRect(child,out client)) return true;
            var name=new StringBuilder(160);
            GetClassName(child,name,name.Capacity);
            items.Add(new ChildGeometry { Handle=child.ToInt64().ToString("x"), Parent=GetParent(child).ToInt64().ToString("x"),
                WindowClass=name.ToString(), Visible=IsWindowVisible(child), Width=bounds.Right-bounds.Left,
                Height=bounds.Bottom-bounds.Top, ClientWidth=client.Right-client.Left, ClientHeight=client.Bottom-client.Top });
            return true;
        },System.IntPtr.Zero);
        return items.ToArray();
    }

    [DllImport("user32.dll")] private static extern int GetDpiForWindow(System.IntPtr window);
    [DllImport("user32.dll")] private static extern System.IntPtr GetAncestor(System.IntPtr window,uint flag);
    [DllImport("user32.dll")] private static extern System.IntPtr WindowFromPoint(Point point);
    [DllImport("user32.dll")] private static extern bool SetCursorPos(int x,int y);
    [DllImport("user32.dll")] private static extern void mouse_event(uint flags,uint x,uint y,uint data,System.UIntPtr extra);
    [DllImport("user32.dll")] private static extern System.IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern int GetSystemMetrics(int index);
    [DllImport("user32.dll",EntryPoint="SystemParametersInfoW")] public static extern bool ReadDragSetting(uint action,uint unused,out int enabled,uint flags);
    [DllImport("user32.dll",EntryPoint="SystemParametersInfoW")] public static extern bool SetDragSetting(uint action,uint enabled,System.IntPtr unused,uint flags);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] private static extern System.IntPtr SendMessageTimeout(
        System.IntPtr window,uint msg,System.IntPtr wp,System.IntPtr lp,uint flags,uint timeout,out System.IntPtr result);
    public static volatile int DragResult;
    public static volatile int DragLiveSamples;
    public static volatile int DragPlateauMs;
    public static volatile bool DragHeld;
    // Test only, on the disposable hosted desktop. Drive the real Win32 hit
    // target on the TSUGI window's right edge, never change the window size directly.
    public static bool BeginRightDrag(System.IntPtr hwnd,int delta) {
        if (GetForegroundWindow()!=hwnd || IsZoomed(hwnd) || IsIconic(hwnd)
            || System.Math.Abs(delta)>310 || System.Math.Abs(delta)<140 || DragResult==1)
            return false;
        if(!GetWindowRect(hwnd,out var rect) || !GetClientRect(hwnd,out var oldClient))return false;
        Point hit=new Point{X=0,Y=(rect.Top+rect.Bottom)/2};
        for(int offset=1;offset<=18;offset++) {
            var target=new Point{X=rect.Right-offset,Y=hit.Y};
            if(GetAncestor(WindowFromPoint(target),2)!=hwnd)continue;
            var lparam=new System.IntPtr((target.X&65535)|((target.Y&65535)<<16));
            if(SendMessageTimeout(hwnd,0x84,System.IntPtr.Zero,lparam,2,70,out var result)!=System.IntPtr.Zero
               &&result.ToInt32()==11) { hit=target; break; }
        }
        if(hit.X<=0||hit.X+delta<2||hit.X+delta>=GetSystemMetrics(0)-2)return false;
        DragResult=1;
        DragLiveSamples=0;
        DragPlateauMs=0;
        DragHeld=false;
        var thread=new System.Threading.Thread(() => {
            bool held=false;
            int outcome=-1;
            try {
                if(GetForegroundWindow()!=hwnd||!SetCursorPos(hit.X,hit.Y)
                   ||GetAncestor(WindowFromPoint(hit),2)!=hwnd)return;
                mouse_event(2,0,0,0,System.UIntPtr.Zero);
                held=true;
                DragHeld=true;
                System.Threading.Thread.Sleep(60);
                for(int i=1;i<=28;i++) {
                    if(GetForegroundWindow()!=hwnd||!SetCursorPos(hit.X+delta*i/28,hit.Y))return;
                    System.Threading.Thread.Sleep(25);
                    if (i==14) {
                        // The cursor reaches the midpoint before Windows consumes the
                        // resize message. Only start measuring stability once the
                        // requested intermediate width has actually arrived.
                        var timer = System.Diagnostics.Stopwatch.StartNew();
                        long firstStable=-1;
                        int midpointWidth=0;
                        while (timer.ElapsedMilliseconds < 700) {
                            if (!GetClientRect(hwnd,out var sample) || GetForegroundWindow()!=hwnd) return;
                            if (System.Math.Abs(sample.Right-(oldClient.Right+delta/2)) <= 3) {
                                if (sample.Right!=midpointWidth) {
                                    midpointWidth=sample.Right;
                                    firstStable=timer.ElapsedMilliseconds;
                                }
                                if (timer.ElapsedMilliseconds-firstStable>=365) {
                                    DragPlateauMs=(int)(timer.ElapsedMilliseconds-firstStable);
                                    break;
                                }
                            } else {
                                midpointWidth=0;
                                firstStable=-1;
                            }
                            System.Threading.Thread.Sleep(20);
                        }
                        if (DragPlateauMs<365) return;
                    }
                    if(GetClientRect(hwnd,out var interim)) {
                        int change=interim.Right-oldClient.Right;
                        if(System.Math.Sign(change)==System.Math.Sign(delta) && System.Math.Abs(change)>=12
                           && System.Math.Abs(change)<System.Math.Abs(delta)-10) DragLiveSamples++;
                    }
                }
                mouse_event(4,0,0,0,System.UIntPtr.Zero);
                held=false;
                DragHeld=false;
                System.Threading.Thread.Sleep(100);
                if(GetClientRect(hwnd,out var measured)
                   && System.Math.Sign(measured.Right-oldClient.Right)==System.Math.Sign(delta)
                   && System.Math.Abs(measured.Right-oldClient.Right)>=System.Math.Abs(delta)*.55)
                   outcome=2;
            } finally {
                if(held)mouse_event(4,0,0,0,System.UIntPtr.Zero);
                DragHeld=false;
                DragResult=outcome;
            }
        });
        thread.IsBackground=true;
        thread.Start();
        return true;
    }
    public static System.IntPtr OwnedSurface(System.IntPtr parent) {
        var result=System.IntPtr.Zero;
        EnumWindows((window,_) => {
            if (GetWindow(window,4)!=parent || !IsWindowVisible(window)) return true;
            var name=new StringBuilder(160);
            GetClassName(window,name,160);
            if (!System.String.Equals(name.ToString(),"Static",System.StringComparison.OrdinalIgnoreCase)) return true;
            result=window; return false;
        },System.IntPtr.Zero);
        return result;
    }

    [DllImport("user32.dll",CharSet=CharSet.Unicode)]
    private static extern System.IntPtr FindWindowEx(System.IntPtr parent,System.IntPtr after,string cls,string generation);
    [DllImport("user32.dll")] private static extern bool RedrawWindow(System.IntPtr window,System.IntPtr region,System.IntPtr update,uint flags);
    public static bool PulseWryPaint(System.IntPtr window,int width,int height) {
        if(width<480 || height<320 || IsIconic(window)) return false;
        var child=FindWindowEx(window,System.IntPtr.Zero,"WRY_WEBVIEW",null);
        if(child==System.IntPtr.Zero || !GetClientRect(child,out var bounds)
           || bounds.Right-bounds.Left!=width || bounds.Bottom-bounds.Top!=height) return false;
        // Already-sized WebView only. Queue repaint without erase or a geometry
        // change, and never force synchronous messages into the owning UI thread.
        const uint invalidate=0x1, internalPaint=0x2, noErase=0x20, allChildren=0x80;
        return RedrawWindow(child,System.IntPtr.Zero,System.IntPtr.Zero,invalidate|internalPaint|noErase|allChildren);
    }
    public static bool ClickCaption(System.IntPtr window,int index) {
        if(index<0 || index>2 || !GetClientRect(window,out var rect)) return false;
        var point=new Point();
        if(!ClientToScreen(window,ref point)) return false;
        var scale=GetDpiForWindow(window)/96.0;
        point.X+=rect.Right-(int)System.Math.Round((126-index*48)*scale);
        point.Y+=(int)System.Math.Round(20*scale);
        if(!SetCursorPos(point.X,point.Y) || GetAncestor(WindowFromPoint(point),2)!=window) return false;
        mouse_event(2,0,0,0,System.UIntPtr.Zero);
        mouse_event(4,0,0,0,System.UIntPtr.Zero);
        return true;
    }
    [DllImport("user32.dll")] private static extern bool GetWindowRect(System.IntPtr window,out Rect bounds);
    [DllImport("user32.dll")] public static extern bool GetClientRect(System.IntPtr window,out Rect bounds);
    [DllImport("user32.dll")] public static extern bool IsZoomed(System.IntPtr window);
    [DllImport("dwmapi.dll")] public static extern int DwmSetWindowAttribute(System.IntPtr window,uint attribute,ref int value,uint size);
    [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(System.IntPtr window,uint attribute,out int value,uint size);
    [DllImport("user32.dll")] private static extern System.IntPtr GetWindow(System.IntPtr window,uint command);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(System.IntPtr window);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] private static extern int GetClassName(System.IntPtr window,StringBuilder name,int size);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] private static extern int GetWindowText(System.IntPtr window,StringBuilder title,int size);
    [DllImport("user32.dll")] public static extern bool SystemParametersInfo(uint action, uint size, ref Value value, uint flags);
    [DllImport("user32.dll")] public static extern bool IsIconic(System.IntPtr window);
    [DllImport("user32.dll")] public static extern bool ShowWindowAsync(System.IntPtr window,int command);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(System.IntPtr window);
    [DllImport("user32.dll")] public static extern bool BringWindowToTop(System.IntPtr window);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(System.IntPtr window,out uint process);
    public static System.IntPtr FindMain(uint pid) {
        var best = System.IntPtr.Zero;
        var area = 0;
        EnumWindows((window, _) => {
            uint owner;
            GetWindowThreadProcessId(window, out owner);
            if (owner != pid || GetWindow(window,4) != System.IntPtr.Zero) return true;
            Rect bounds;
            if (!GetWindowRect(window,out bounds)) return true;
            int width=bounds.Right-bounds.Left,height=bounds.Bottom-bounds.Top;
            if (width>=480 && height>=320 && width*height>area) { area=width*height; best=window; }
            return true;
        },System.IntPtr.Zero);
        return best;
    }
    public static System.IntPtr[] HideRunnerTerminals(uint appPid) {
        var hidden = new List<System.IntPtr>();
        EnumWindows((window, _) => {
            uint owner;
            GetWindowThreadProcessId(window,out owner);
            if (owner == appPid || !IsWindowVisible(window)) return true;
            var name = new StringBuilder(160);
            GetClassName(window,name,name.Capacity);
            var cls = name.ToString();
            var title = new StringBuilder(160);
            if (cls == "#32770") GetWindowText(window,title,title.Capacity);
            if (cls == "ConsoleWindowClass" || cls.StartsWith("CASCADIA_") || cls == "PseudoConsoleWindow" ||
                (cls == "#32770" && title.ToString() == "System Properties")) {
                if (ShowWindowAsync(window,0)) hidden.Add(window);
            }
            return true;
        },System.IntPtr.Zero);
        return hidden.ToArray();
    }
}
'@
$original = [WindowAnimationSetting+Value]::new()
$original.Size = 8
if (-not [WindowAnimationSetting]::SystemParametersInfo(0x0048,8,[ref]$original,0)) { throw 'Cannot read runner animation settings.' }
$enabled = $original
$enabled.Enabled = 1
if (-not [WindowAnimationSetting]::SystemParametersInfo(0x0049,8,[ref]$enabled,0)) { throw 'Cannot enable runner window animations.' }

$labels = @{ 'maximize'='01-maximize'; 'minimize maximized'='02-minimize-maximized'; 'restore maximized via system command'='03-restore-maximized'; 'restore windowed'='06-restore-windowed'; 'minimize windowed'='07-minimize-windowed'; 'restore windowed via system command'='08-restore-windowed-taskbar' }
if ($Exercise) {
    $labels = @{}
    if ($env:TSUGI_MASK_SCENE -notin @('movies-home','aio-home')) { throw 'Unexpected scene for hosted mask replay' }
    $panes = @("$($env:TSUGI_MASK_SCENE)-1")
    foreach ($pane in $panes) {
        foreach ($kind in @('01-maximize','02-minimize-maximized','03-restore-maximized','04-restore-windowed')) {
            $labels["$pane-$kind"] = "$pane-$kind"
        }
    }
    if ($env:TSUGI_TEST_MANUAL_DRAG -eq '1') {
        $dragPanes=@($env:TSUGI_MASK_SCENE)
        if ($env:TSUGI_MASK_SCENE -eq 'aio-home') { $dragPanes += @('live','calendar') }
        foreach ($pane in $dragPanes) {
            foreach ($direction in @('outward','inward')) {
                $label="$pane-drag-$direction"
                $labels[$label]=$label
            }
        }
    }
}
$phases = @{}
$root = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$w = if ($Exercise) { 640 } else { 224 }
$h = [int]($w * $root.Height / $root.Width)
$snapshot = [System.Drawing.Bitmap]::new($root.Width,$root.Height)
$capture = [System.Drawing.Graphics]::FromImage($snapshot)
$phaseFile = Join-Path $Destination 'phase.txt'
$phaseRequest = 0
$restoreRequest = 0
$currentPhase = ''
$lastRestore = ''
$lastPhase = ''
$paintPulses=[System.Collections.Generic.List[object]]::new()
$lastPaintGeometry=''
$seenIconic = @{}
$process = $null
$exerciseProcess = $null
$hiddenTerminals = @()
$exerciseFailure = ''

$seenClick = 0
$seenDrag = 0
$dragInProgress = $false
$originalDragSetting = $null

try {
    if ($env:TSUGI_TEST_MANUAL_DRAG -eq '1') {
        $previousDrag = 0
        if (-not [WindowAnimationSetting]::ReadDragSetting(0x0026,0,[ref]$previousDrag,0)) {
            throw 'Cannot determine live Windows drag setting in the disposable runner.'
        }
        $originalDragSetting=$previousDrag
        $nowDrag=0
        if (-not [WindowAnimationSetting]::SetDragSetting(0x0025,1,[IntPtr]::Zero,0) -or
            -not [WindowAnimationSetting]::ReadDragSetting(0x0026,0,[ref]$nowDrag,0) -or $nowDrag -eq 0) {
            throw 'Could not enable full-window content while dragging on the hosted runner.'
        }
        "Previous=$previousDrag; LiveDuringReplay=$nowDrag" | Set-Content -LiteralPath (Join-Path $Destination 'live-drag-settings.txt')
    }
    if ($Exercise) {
        # Reuse the runner console rather than applying SW_HIDE to TSUGI's
        # first ShowWindow. The renderer window itself must be visible.
        $process = Start-Process -FilePath $Probe -ArgumentList '--remote-debugging-port','49173' -PassThru -NoNewWindow
        $deadline = [DateTime]::UtcNow.AddSeconds(25)
        do {
            if ($process.HasExited -or [DateTime]::UtcNow -gt $deadline) { throw 'Real TSUGI window did not appear.' }
            $hwnd = [WindowAnimationSetting]::FindMain($process.Id)
            if ($hwnd -eq 0) { Start-Sleep -Milliseconds 100 }
        } while ($hwnd -eq 0)
        Write-Host "Found owned TSUGI top-level test window: $hwnd"
        $hwnd.ToInt64().ToString('x') | Set-Content -LiteralPath (Join-Path $Destination 'native-root-handle.txt') -Encoding utf8 -NoNewline
        # This temporary HWND belongs only to the isolated runner's app. The
        # per-window attribute disappears when this test process is closed.
        $hiddenTerminals = @([WindowAnimationSetting]::HideRunnerTerminals($process.Id))
        Write-Host "Temporarily hid $($hiddenTerminals.Count) runner console windows from the frame capture."
        [void][WindowAnimationSetting]::BringWindowToTop($hwnd)
        [void][WindowAnimationSetting]::SetForegroundWindow($hwnd)
        [void][WindowAnimationSetting]::ChildBounds($hwnd)
        $out = Join-Path $Destination 'exercise-out.txt'
        $err = Join-Path $Destination 'exercise-error.txt'
        $exerciseProcess = Start-Process -FilePath (Get-Command node).Source -ArgumentList "`"$Exercise`"" -PassThru -WindowStyle Hidden -RedirectStandardOutput $out -RedirectStandardError $err
    } else {
        # The fixture needs a real visible window on the dedicated Windows runner.
        $process = Start-Process -FilePath $Probe -PassThru -NoNewWindow
    }
    $deadline = [DateTime]::UtcNow.AddSeconds(135)
    while (-not $process.HasExited -and (-not $exerciseProcess -or -not $exerciseProcess.HasExited)) {
        if ([DateTime]::UtcNow -gt $deadline) { throw 'The motion exercise stalled.' }

        if ($env:TSUGI_TEST_MANUAL_DRAG -eq '1') {
            if ($dragInProgress -and [WindowAnimationSetting]::DragResult -ne 1) {
                $dragInProgress=$false
                $reply = Join-Path $Destination "drag-reply-$seenDrag.json"
                $tmp="$reply.pending"
                [IO.File]::WriteAllText($tmp,(@{id=$seenDrag;success=([WindowAnimationSetting]::DragResult -eq 2);liveSamples=[WindowAnimationSetting]::DragLiveSamples;plateauMs=[WindowAnimationSetting]::DragPlateauMs} | ConvertTo-Json -Compress))
                [IO.File]::Move($tmp,$reply)
            }
            $dragPath = Join-Path $Destination "drag-$($seenDrag+1).json"
            if (-not $dragInProgress -and (Test-Path -LiteralPath $dragPath)) {
                $request = Get-Content -LiteralPath $dragPath -Raw | ConvertFrom-Json
                if ($request.id -ne ($seenDrag+1) -or $request.delta -notin @(-240,240)) { throw 'Unexpected drag protocol' }
                if (-not [WindowAnimationSetting]::BeginRightDrag($hwnd,[int]$request.delta)) { throw 'Could not hit-test the hosted TSUGI resize handle; drag not exercised.' }
                $seenDrag++
                $dragInProgress=$true
            }
        }
        $clickPath = Join-Path $Destination "click-$($seenClick+1).json"
        if (Test-Path -LiteralPath $clickPath) {
            $click = Get-Content -LiteralPath $clickPath -Raw -ErrorAction SilentlyContinue | ConvertFrom-Json
            if ($click -and $click.id -gt $seenClick) {
                $clickWindow = if ($click.inside) { [WindowAnimationSetting]::OwnedSurface($hwnd) } else { $hwnd }
                if ($clickWindow -ne [IntPtr]::Zero) {
                    if (-not [WindowAnimationSetting]::ClickCaption($clickWindow,[int]$click.button)) {
                        throw "The physical pointer did not hit caption target $($click.button) on the intended TSUGI HWND."
                    }
                    $seenClick = $click.id
                    $record = @{id=$seenClick;inside=[bool]$click.inside;button=$click.button}
                    $clickReply = Join-Path $Destination "click-reply-$seenClick.json"
                    $tmp = "$clickReply.pending"
                    [System.IO.File]::WriteAllText($tmp,($record | ConvertTo-Json -Compress))
                    [System.IO.File]::Move($tmp,$clickReply)
                    if ($click.inside) { Write-Host "PHYSICAL_OWNED_CAPTION $($click.button)" }
                }
            }
        }
        $restoreFile = Join-Path $Destination "restore-$($restoreRequest+1).txt"
        if ($Exercise -and (Test-Path -LiteralPath $restoreFile)) {
            $restore = Get-Content -LiteralPath $restoreFile -Raw -ErrorAction SilentlyContinue
            if ($restore -and ($labels.ContainsKey($restore) -or $restore -eq 'after-owned-minimize') -and $restore -ne $lastRestore) {
                $restoreRequest++
                $lastRestore = $restore
                $minPhase = if ($restore -match '^(.+)-03-') { "$($Matches[1])-02-minimize-maximized" } else { ($restore -replace '-06-restore-taskbar$','-05-minimize-windowed') }
                if (-not [WindowAnimationSetting]::IsIconic($hwnd)) {
                    Get-Content -LiteralPath $out,$err -ErrorAction SilentlyContinue
                    throw "TSUGI was not minimized at $restore; observed iconic during animation: $($seenIconic[$minPhase])."
                }
                if (-not [WindowAnimationSetting]::ShowWindowAsync($hwnd,9)) { throw "Windows could not restore TSUGI at $restore." }
                [void][WindowAnimationSetting]::SetForegroundWindow($hwnd)
                [void][WindowAnimationSetting]::BringWindowToTop($hwnd)
            }
        }
        if ($Exercise) {
            $nextPhase = Join-Path $Destination "phase-$($phaseRequest+1).txt"
            if (Test-Path -LiteralPath $nextPhase) {
                $currentPhase = Get-Content -LiteralPath $nextPhase -Raw
                $phaseRequest++
            }
            $phase = $currentPhase
        } else {
            $phase = if (Test-Path -LiteralPath $phaseFile) { Get-Content -LiteralPath $phaseFile -Raw -ErrorAction SilentlyContinue } else { '' }
        }
        if ($phase -match '^(\d+) (.+)$' -and $labels.ContainsKey($Matches[2])) {
            $label = $labels[$Matches[2]]
            $elapsed = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() - [long]$Matches[1]
            if ($Exercise -and $label -ne $lastPhase) {
                $lastPhase = $label
                $hiddenTerminals += [WindowAnimationSetting]::HideRunnerTerminals($process.Id)
                Write-Host "Capturing $label"
            }
            if ($Exercise -and [WindowAnimationSetting]::IsIconic($hwnd)) { $seenIconic[$label] = $true }
            if (-not $phases.ContainsKey($label)) { $phases[$label] = [System.Collections.Generic.List[object]]::new() }
            $frames = $phases[$label]
            $edgePhase = $label -like '*-drag-*'
            if ($frames.Count -lt $(if ($edgePhase) { 95 } else { 40 }) -and $elapsed -lt $(if ($edgePhase) { 1975 } else { 1250 }) -and ($frames.Count -eq 0 -or $elapsed - $frames[$frames.Count-1].Time -ge $(if ($edgePhase) { 9 } else { 28 }))) {
                $client = [WindowAnimationSetting+Rect]::new()
                $valid = $Exercise -and [WindowAnimationSetting]::GetClientRect($hwnd,[ref]$client)
                $iconic = $Exercise -and [WindowAnimationSetting]::IsIconic($hwnd)
                $clientOrigin = [WindowAnimationSetting+Point]::new()
                $mapped = $valid -and [WindowAnimationSetting]::ClientToScreen($hwnd,[ref]$clientOrigin)
                # Test-only: request repaint after this exact app child's geometry catches up.
                # Never run for Live TV/Calendar or any other window.
                if ($env:TSUGI_TEST_EDGE_PAINT -eq '1' -and $mapped -and -not $iconic -and
                    $label.StartsWith("$($env:TSUGI_MASK_SCENE)-") -and $label -notlike '*-02-minimize-*') {
                    $key="$label/$($clientOrigin.X)/$($clientOrigin.Y)/$($client.Right)/$($client.Bottom)"
                    if ($lastPaintGeometry -ne $key -and $elapsed -gt 40) {
                        $accepted=[WindowAnimationSetting]::PulseWryPaint($hwnd,$client.Right,$client.Bottom)
                        if ($accepted) {
                            $lastPaintGeometry=$key
                            $paintPulses.Add(@{phase=$label; at=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(); width=$client.Right; height=$client.Bottom })
                        }
                    }
                }
                $nativeCaption = [WindowAnimationSetting]::NativeCaptionPoint($hwnd)
                $maximized = $Exercise -and [WindowAnimationSetting]::IsZoomed($hwnd)
                # Bracket the visible grab with native child bounds. A later
                # write of the JSON must not substitute for what existed here.
                $beforeChildren = if ($Exercise -and -not $edgePhase) { @([WindowAnimationSetting]::ChildBounds($hwnd)) } else { @() }
                $owned = if ($edgePhase) { [IntPtr]::Zero } else { [WindowAnimationSetting]::OwnedSurface($hwnd) }
                $dragHeld = [WindowAnimationSetting]::DragHeld
                $grabStart = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
                $exactEdge=$false
                $caption=$null
                if ($edgePhase -and $mapped -and -not $iconic) {
                    # A tight native screen grab saves the time spent copying
                    # the entire desktop on every pointer step.
                    $edgeX=$clientOrigin.X+$client.Right-240
                    $edgeY=$clientOrigin.Y
                    if ($edgeX -ge $root.X -and $edgeX+240 -le $root.Right -and $edgeY -ge $root.Y -and $edgeY+240 -le $root.Bottom) {
                        $frame=[System.Drawing.Bitmap]::new(240,240)
                        $g=[System.Drawing.Graphics]::FromImage($frame)
                        try {
                            $g.CopyFromScreen($edgeX,$edgeY,0,0,[System.Drawing.Size]::new(240,240))
                        } finally { $g.Dispose() }
                        $grabEnd=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
                        $afterRect=[WindowAnimationSetting+Rect]::new()
                        $afterOrigin=[WindowAnimationSetting+Point]::new()
                        $exactEdge=[WindowAnimationSetting]::GetClientRect($hwnd,[ref]$afterRect) -and
                            [WindowAnimationSetting]::ClientToScreen($hwnd,[ref]$afterOrigin) -and
                            $afterRect.Right -eq $client.Right -and $afterRect.Bottom -eq $client.Bottom -and
                            $afterOrigin.X -eq $clientOrigin.X -and $afterOrigin.Y -eq $clientOrigin.Y -and
                            $dragHeld -eq [WindowAnimationSetting]::DragHeld
                        $caption=$frame.Clone([System.Drawing.Rectangle]::new(50,0,190,54),$frame.PixelFormat)
                    } else {
                        $frame=[System.Drawing.Bitmap]::new(240,240)
                        $grabEnd=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
                    }
                } else {
                    $capture.CopyFromScreen($root.Location,[System.Drawing.Point]::Empty,$root.Size)
                    $grabEnd = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
                    $frame = $snapshot.GetThumbnailImage($w,$h,$null,[IntPtr]::Zero)
                }
                $afterChildren = if ($Exercise -and -not $edgePhase) { @([WindowAnimationSetting]::ChildBounds($hwnd)) } else { @() }
                if (-not $edgePhase -and $mapped -and -not $iconic) {
                    $right = $clientOrigin.X + $client.Right - $root.X
                    $top = $clientOrigin.Y - $root.Y
                    if ($env:TSUGI_TEST_NATIVE_CAPTION -eq '1' -and $nativeCaption.Right -gt $nativeCaption.Left) {
                        $right = $nativeCaption.Right - $root.X
                        $top = $nativeCaption.Top - $root.Y
                    }
                    $cx = [Math]::Max(0,[Math]::Min($root.Width-190,$right-190))
                    $cy = [Math]::Max(0,[Math]::Min($root.Height-54,$top))
                    $region = [System.Drawing.Rectangle]::new($cx,$cy,190,54)
                    $caption = $snapshot.Clone($region,$snapshot.PixelFormat)
                }
                $frames.Add(@{ Bitmap=$frame; Caption=$caption; CaptionBounds=$nativeCaption;
                    ClientX=$clientOrigin.X; ClientY=$clientOrigin.Y; Time=$elapsed; At=([long]$Matches[1] + $elapsed);
                    Width=($client.Right - $client.Left); Height=($client.Bottom - $client.Top);
                    Valid=$valid; Iconic=$iconic; Maximized=$maximized; DragHeld=$dragHeld;
                    ExactEdge=$exactEdge; OwnedSurface=($owned -ne [IntPtr]::Zero); GrabStart=$grabStart; GrabEnd=$grabEnd; BeforeChildren=$beforeChildren; AfterChildren=$afterChildren })
            }
        }
        Start-Sleep -Milliseconds 7
    }
    if ($Exercise) {
        $exerciseProcess.WaitForExit(6500) | Out-Null
        Get-Content -LiteralPath $out,$err -ErrorAction SilentlyContinue
        if ($exerciseProcess.ExitCode -ne 0 -or -not (Test-Path -LiteralPath (Join-Path $Destination 'done.txt'))) { $exerciseFailure = 'One or more TSUGI surface controls could not be exercised; retained captured frames are partial.' }
    } else {
        $process.WaitForExit()
        if ($process.ExitCode -ne 0) { throw "Native fixture exited $($process.ExitCode)." }
    }
    $measurements = [System.Collections.Generic.List[object]]::new()
    foreach ($label in ($phases.Keys | Sort-Object)) {
        $frames = $phases[$label]
        if ($frames.Count -lt 4) {
            # Keep the other captured transitions. This phase is inconclusive,
            # not evidence that the rendering candidate passed.
            Write-Warning "Only $($frames.Count) captured frames for $label."
            if ($frames.Count -eq 0) { continue }
        }
        $frameWidth = if ($label -like '*-drag-*') { 240 } else { $w }
        $frameHeight = if ($label -like '*-drag-*') { 240 } else { $h }
        $sheet = [System.Drawing.Bitmap]::new($frameWidth*4,($frameHeight+16)*[int][Math]::Ceiling($frames.Count/4.0))
        $surface = [System.Drawing.Graphics]::FromImage($sheet)
        $captionSheet = [System.Drawing.Bitmap]::new(190*4,70*[int][Math]::Ceiling($frames.Count/4.0))
        $captionSurface = [System.Drawing.Graphics]::FromImage($captionSheet)
        try {
            $captionSurface.Clear([System.Drawing.Color]::FromArgb(20,20,20))
            $surface.Clear([System.Drawing.Color]::FromArgb(20,20,20))
            for ($i=0; $i -lt $frames.Count; $i++) {
                $x = ($i % 4) * $frameWidth
                $y = [int][Math]::Floor($i / 4) * ($frameHeight+16)
                $surface.DrawImageUnscaled($frames[$i].Bitmap,$x,$y)
                $f = $frames[$i]
                if ($f.Caption) {
                    $captionX = ($i % 4) * 190
                    $captionY = [int][Math]::Floor($i / 4) * 70
                    $captionSurface.DrawImageUnscaled($f.Caption,$captionX,$captionY)
                    $captionSurface.DrawString("$($f.Time) ms", [System.Drawing.SystemFonts]::DefaultFont,[System.Drawing.Brushes]::White,$captionX+2,$captionY+54)
                }
                $surface.DrawString("$($f.Time) ms  $($f.Width)x$($f.Height)  maximized=$($f.Maximized)",[System.Drawing.SystemFonts]::DefaultFont,[System.Drawing.Brushes]::White,$x+2,$y+$h)
                $measurements.Add([ordered]@{ phase=$label; at=$f.At; elapsed=$f.Time;
                    clientWidth=$f.Width; clientHeight=$f.Height; clientX=$f.ClientX; clientY=$f.ClientY;
                    nativeCaptionBounds=$f.CaptionBounds; valid=$f.Valid; iconic=$f.Iconic; maximized=$f.Maximized; dragHeld=$f.DragHeld;
                    exactEdge=$f.ExactEdge; ownedSurface=$f.OwnedSurface; grabStart=$f.GrabStart; grabEnd=$f.GrabEnd; childrenBefore=@($f.BeforeChildren); childrenAfter=@($f.AfterChildren) })
            }
            $jpg = Join-Path $Destination "$label.jpg"
            $sheet.Save($jpg,[System.Drawing.Imaging.ImageFormat]::Jpeg)
            $captionSheet.Save((Join-Path $Destination "$label-caption.png"),[System.Drawing.Imaging.ImageFormat]::Png)
            Write-Host "Captured $($frames.Count) frames and full-resolution caption crops for $label."
        } finally { $captionSurface.Dispose(); $captionSheet.Dispose(); $surface.Dispose(); $sheet.Dispose() }
    }
    ConvertTo-Json -InputObject ($paintPulses.ToArray()) -Depth 4 | Set-Content -LiteralPath (Join-Path $Destination 'paint-pulses.json') -Encoding utf8 -NoNewline
    ConvertTo-Json -InputObject $measurements -Depth 6 | Set-Content -LiteralPath (Join-Path $Destination 'native-frame-timing.json') -Encoding utf8 -NoNewline
    if ($exerciseFailure) { throw $exerciseFailure }
    if ($phases.Count -ne $labels.Count) { throw 'Not every native window transition was captured.' }
} finally {
    if ($exerciseProcess -and -not $exerciseProcess.HasExited) { Stop-Process -Id $exerciseProcess.Id }
    if ($process -and -not $process.HasExited) {
        Stop-Process -Id $process.Id
        $process.WaitForExit(5000) | Out-Null
    }
    foreach ($terminal in $hiddenTerminals) { [void][WindowAnimationSetting]::ShowWindowAsync($terminal,8) }
    if ($null -ne $originalDragSetting) {
        [void][WindowAnimationSetting]::SetDragSetting(0x0025,[uint32]$originalDragSetting,[IntPtr]::Zero,0)
    }
    [void][WindowAnimationSetting]::SystemParametersInfo(0x0049,8,[ref]$original,0)
    foreach ($frames in $phases.Values) { foreach ($frame in $frames) { $frame.Bitmap.Dispose(); if ($frame.Caption) {$frame.Caption.Dispose()} } }
    $capture.Dispose()
    $snapshot.Dispose()
}
