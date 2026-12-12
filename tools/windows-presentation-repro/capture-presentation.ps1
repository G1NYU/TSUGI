param(
  [Parameter(Mandatory=$true)] [string] $Probe,
  [Parameter(Mandatory=$true)] [string] $Output,
  [ValidateSet('standard-first','composition-first')] [string] $Order = 'standard-first'
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms,System.Drawing.Common
Add-Type -TypeDefinition @'
using System.Runtime.InteropServices;
public static class NativeProbe {
  private delegate bool EnumCallback(System.IntPtr hwnd,System.IntPtr unused);
  [DllImport("user32.dll")] private static extern bool EnumWindows(EnumCallback callback,System.IntPtr unused);
  [DllImport("user32.dll")] private static extern bool IsWindowVisible(System.IntPtr window);
  [DllImport("user32.dll",CharSet=CharSet.Unicode)] private static extern int GetClassName(System.IntPtr window,System.Text.StringBuilder name,int max);
  [DllImport("user32.dll",CharSet=CharSet.Unicode)] private static extern int GetWindowText(System.IntPtr window,System.Text.StringBuilder text,int max);
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(System.IntPtr window,int command);
  [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(System.IntPtr window,out uint process);
    public static System.IntPtr[] HideRunnerTerminals(uint appPid) {
        var hidden = new System.Collections.Generic.List<System.IntPtr>();
        EnumWindows((window, _) => {
            uint owner;
            GetWindowThreadProcessId(window,out owner);
            if (owner == appPid || !IsWindowVisible(window)) return true;
            var name = new System.Text.StringBuilder(160);
            GetClassName(window,name,name.Capacity);
            var cls = name.ToString();
            var title = new System.Text.StringBuilder(160);
            if (cls == "#32770") GetWindowText(window,title,title.Capacity);
            if (cls == "ConsoleWindowClass" || cls.StartsWith("CASCADIA_") || cls == "PseudoConsoleWindow" ||
                (cls == "#32770" && title.ToString() == "System Properties")) {
                if (ShowWindowAsync(window,0)) hidden.Add(window);
            }
            return true;
        },System.IntPtr.Zero);
        return hidden.ToArray();
    }
  [StructLayout(LayoutKind.Sequential)] public struct Animation { public uint Size; public int Enabled; }
  [DllImport("user32.dll")] public static extern bool SystemParametersInfo(uint action, uint size, ref Animation animation, uint flags);
}
'@
$display = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
if ($display.Width -lt 1920 -or $display.Height -lt 1040) { throw 'Set the disposable runner to a real 1920+ display mode before capture.' }
$original = [NativeProbe+Animation]::new()
$original.Size = 8
if (-not [NativeProbe]::SystemParametersInfo(0x0048,8,[ref]$original,0)) { throw 'Could not read Windows animation settings.' }
$enabled=$original; $enabled.Enabled=1
if (-not [NativeProbe]::SystemParametersInfo(0x0049,8,[ref]$enabled,0)) { throw 'Could not enable native test-window animations.' }
$surface = [System.Drawing.Bitmap]::new($display.Width,$display.Height)
$graphics = [System.Drawing.Graphics]::FromImage($surface)
$w=400; $h=[int]($w*$display.Height/$display.Width)
$arms=if ($Order -eq 'standard-first') { @('standard','composition') } else { @('composition','standard') }
try {
  foreach ($arm in $arms) {
    $dir=Join-Path $Output $arm
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
    $phase=Join-Path $dir 'phase.txt'
    $captured=@{}
    $process=$null
    $hidden=@()
    try {
      $process=Start-Process -FilePath $Probe -ArgumentList "$arm `"$dir`"" -PassThru -NoNewWindow
      $warm=[DateTime]::UtcNow.AddSeconds(22)
      while (-not $process.HasExited -and -not (Test-Path -LiteralPath (Join-Path $dir 'ready.txt'))) {
        if ([DateTime]::UtcNow -gt $warm) { throw "Probe $arm never painted its controlled HTML page." }
        Start-Sleep -Milliseconds 125
      }
      $hidden=@([NativeProbe]::HideRunnerTerminals($process.Id))
      $budget=[DateTime]::UtcNow.AddSeconds(80)
      while (-not $process.HasExited) {
        if ([DateTime]::UtcNow -gt $budget) { throw "Probe did not settle: $arm." }
        $line=Get-Content -LiteralPath $phase -Raw -ErrorAction SilentlyContinue
        if ($line -match '^(\d+) (\d{2}-(maximize|minimize|taskbar|restore))$') {
          $time=[long]$Matches[1]; $name=$Matches[2]
          $before=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
          if ($before - $time -lt 850) {
            if (-not $captured.ContainsKey($name)) { $captured[$name]=[System.Collections.Generic.List[object]]::new() }
            $rows=$captured[$name]
            if ($rows.Count -eq 0 -or $before - $rows[$rows.Count-1].Start -ge 28) {
              $graphics.CopyFromScreen($display.Location,[System.Drawing.Point]::Empty,$display.Size)
              $after=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
              $rows.Add(@{A=$before-$time;B=$after-$time;Start=$before;Image=$surface.GetThumbnailImage($w,$h,$null,[IntPtr]::Zero)})
            }
          }
        }
        Start-Sleep -Milliseconds 7
      }
      if ($process.ExitCode -ne 0 -or -not (Test-Path -LiteralPath (Join-Path $dir 'done.txt'))) { throw "Probe $arm failed to finish." }
      if ($captured.Count -ne 24) { throw "Captured only $($captured.Count) of 24 native actions." }
      foreach ($name in $captured.Keys | Sort-Object) {
        $frames=$captured[$name]
        if ($frames.Count -lt 3) { throw "Insufficient visual samples: $arm $name." }
        $sheet=[System.Drawing.Bitmap]::new($w*3,[int][Math]::Ceiling($frames.Count/3.0)*($h+22))
        $g=[System.Drawing.Graphics]::FromImage($sheet)
        try {
          $g.Clear([System.Drawing.Color]::FromArgb(20,20,20))
          for ($i=0; $i -lt $frames.Count; $i++) {
            $x=($i % 3)*$w; $y=[int][Math]::Floor($i/3)*($h+22)
            $f=$frames[$i]
            $g.DrawImageUnscaled($f.Image,$x,$y+20)
            $g.DrawString("+$($f.A)..$($f.B) ms",[System.Drawing.SystemFonts]::DefaultFont,[System.Drawing.Brushes]::White,$x+4,$y+3)
          }
          $sheet.Save((Join-Path $dir "$name.jpg"),[System.Drawing.Imaging.ImageFormat]::Jpeg)
        } finally { $g.Dispose();$sheet.Dispose() }
      }
    } finally {
      if ($process -and -not $process.HasExited) { Stop-Process -InputObject $process -Force }
      foreach ($terminal in $hidden) { [void][NativeProbe]::ShowWindowAsync($terminal,8) }
      foreach ($rows in $captured.Values) { foreach ($row in $rows) {$row.Image.Dispose()} }
    }
  }
} finally {
  $graphics.Dispose()
  $surface.Dispose()
  [void][NativeProbe]::SystemParametersInfo(0x0049,8,[ref]$original,0)
}
