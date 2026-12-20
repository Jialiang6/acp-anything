param(
  [Parameter(Mandatory = $true)][long]$Hwnd,
  [ValidateSet("show", "hide", "foreground", "restore", "topmost", "move", "info")][string]$Action = "show",
  [int]$X = 0,
  [int]$Y = 0
)

Add-Type @"
using System;
using System.Runtime.InteropServices;
public class WinCtl {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr h, int n);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int idx);
}
"@

[WinCtl]::SetProcessDPIAware() | Out-Null
$h = [IntPtr]$Hwnd
switch ($Action) {
  "show" { [WinCtl]::ShowWindow($h, 9) | Out-Null }
  "hide" { [WinCtl]::ShowWindow($h, 0) | Out-Null }
  "foreground" { [WinCtl]::SetForegroundWindow($h) | Out-Null }
  "restore" {
    $SWP_NOSIZE = 0x0001; $SWP_NOMOVE = 0x0002; $SWP_NOZORDER = 0x0004; $SWP_SHOWWINDOW = 0x0040
    [WinCtl]::SetWindowPos($h, [IntPtr]::Zero, 0, 0, 0, 0, ($SWP_NOSIZE -bor $SWP_NOMOVE -bor $SWP_NOZORDER -bor $SWP_SHOWWINDOW)) | Out-Null
    [WinCtl]::ShowWindowAsync($h, 9) | Out-Null
    [WinCtl]::SetForegroundWindow($h) | Out-Null
  }
  "topmost" {
    $SWP_NOSIZE = 0x0001; $SWP_NOMOVE = 0x0002; $SWP_SHOWWINDOW = 0x0040
    [WinCtl]::SetWindowPos($h, [IntPtr](-1), 0, 0, 0, 0, ($SWP_NOSIZE -bor $SWP_NOMOVE -bor $SWP_SHOWWINDOW)) | Out-Null
  }
  "move" {
    $SWP_NOSIZE = 0x0001; $SWP_NOZORDER = 0x0004; $SWP_SHOWWINDOW = 0x0040
    [WinCtl]::ShowWindowAsync($h, 9) | Out-Null
    [WinCtl]::SetWindowPos($h, [IntPtr]::Zero, $X, $Y, 0, 0, ($SWP_NOSIZE -bor $SWP_NOZORDER -bor $SWP_SHOWWINDOW)) | Out-Null
  }
  "info" { }
}
Start-Sleep -Milliseconds 500
$style = [WinCtl]::GetWindowLong($h, -16)
Write-Output ("done {0} hwnd={1} valid={2} visible={3} iconic={4} style=0x{5:X8}" -f $Action, $Hwnd, [WinCtl]::IsWindow($h), [WinCtl]::IsWindowVisible($h), [WinCtl]::IsIconic($h), $style)
