param([string]$ProcessName = "QQ")

[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type @"
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public class WinEnum {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lParam);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT r);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder sb, int max);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr hWnd, StringBuilder sb, int max);
  public static List<string> List(uint wantPid) {
    var res = new List<string>();
    EnumWindows((h, l) => {
      uint pid; GetWindowThreadProcessId(h, out pid);
      if (wantPid == 0 || pid == wantPid) {
        var t = new StringBuilder(256); GetWindowText(h, t, 256);
        var c = new StringBuilder(256); GetClassName(h, c, 256);
        RECT r; GetWindowRect(h, out r);
        int w = r.Right - r.Left; int ht = r.Bottom - r.Top;
        res.Add(string.Format("hwnd=0x{0:X} pid={1} visible={2} iconic={3} class=[{4}] rect={5},{6},{7},{8} title=[{9}]",
          h.ToInt64(), pid, IsWindowVisible(h), IsIconic(h), c, r.Left, r.Top, w, ht, t));
      }
      return true;
    }, IntPtr.Zero);
    return res;
  }
}
"@

$null = [WinEnum]::SetProcessDPIAware()

$pids = @()
if ($ProcessName -eq "*") { $pids = @(0) }
else { $pids = @(Get-Process $ProcessName -ErrorAction SilentlyContinue | ForEach-Object { $_.Id }) }
foreach ($p in $pids) {
  Write-Output "=== pid=$p ==="
  [WinEnum]::List([uint32]$p) | ForEach-Object { Write-Output $_ }
}
