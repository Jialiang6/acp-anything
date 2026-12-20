param(
  [Parameter(Mandatory = $true)][ValidateSet("send", "paste", "click", "key", "hotkey", "combo", "wheel", "focus")][string]$Action,
  [long]$Hwnd = 0,
  [int]$X = 0,
  [int]$Y = 0,
  [string]$Text = "",
  [int]$Vk = 0,
  [int]$Modifier = 0x11,
  [int]$Modifier2 = 0x12,
  [int]$Delta = -120,
  [int]$DelayMs = 120
)

[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class WinInput {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extra);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);

  public static void FocusWindow(IntPtr h) {
    if (IsIconic(h) || !IsWindowVisible(h)) ShowWindow(h, 9);
    SetWindowPos(h, new IntPtr(-1), 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0040);
    IntPtr fg = GetForegroundWindow();
    uint pid;
    uint fgThread = GetWindowThreadProcessId(fg, out pid);
    uint curThread = GetCurrentThreadId();
    AttachThreadInput(curThread, fgThread, true);
    SetForegroundWindow(h);
    AttachThreadInput(curThread, fgThread, false);
  }

  public static void Click(int x, int y) {
    SetCursorPos(x, y);
    mouse_event(0x0002, 0, 0, 0, UIntPtr.Zero);
    mouse_event(0x0004, 0, 0, 0, UIntPtr.Zero);
  }

  public static void Wheel(int x, int y, int delta) {
    SetCursorPos(x, y);
    mouse_event(0x0800, 0, 0, unchecked((uint)delta), UIntPtr.Zero);
  }

  public static void KeyCombo(byte modifier, byte key) {
    keybd_event(modifier, 0, 0, UIntPtr.Zero);
    keybd_event(key, 0, 0, UIntPtr.Zero);
    keybd_event(key, 0, 2, UIntPtr.Zero);
    keybd_event(modifier, 0, 2, UIntPtr.Zero);
  }

  public static void KeyCombo3(byte m1, byte m2, byte key) {
    keybd_event(m1, 0, 0, UIntPtr.Zero);
    keybd_event(m2, 0, 0, UIntPtr.Zero);
    keybd_event(key, 0, 0, UIntPtr.Zero);
    keybd_event(key, 0, 2, UIntPtr.Zero);
    keybd_event(m2, 0, 2, UIntPtr.Zero);
    keybd_event(m1, 0, 2, UIntPtr.Zero);
  }

  public static void KeyTap(byte key) {
    keybd_event(key, 0, 0, UIntPtr.Zero);
    keybd_event(key, 0, 2, UIntPtr.Zero);
  }
}
"@

[WinInput]::SetProcessDPIAware() | Out-Null

function Focus-Target {
  if ($Hwnd -ne 0) {
    [WinInput]::FocusWindow([IntPtr]$Hwnd)
    Start-Sleep -Milliseconds $DelayMs
  }
}

switch ($Action) {
  "focus" {
    Focus-Target
    Write-Output "focused"
  }
  "click" {
    Focus-Target
    [WinInput]::Click($X, $Y)
    Start-Sleep -Milliseconds $DelayMs
    Write-Output "clicked"
  }
  "key" {
    Focus-Target
    if ($Vk -gt 0) { [WinInput]::KeyTap([byte]$Vk) }
    Start-Sleep -Milliseconds $DelayMs
    Write-Output "key"
  }
  "hotkey" {
    Focus-Target
    [WinInput]::KeyCombo([byte]$Modifier, [byte]$Vk)
    Start-Sleep -Milliseconds $DelayMs
    Write-Output "hotkey"
  }
  "combo" {
    [WinInput]::KeyCombo3([byte]$Modifier, [byte]$Modifier2, [byte]$Vk)
    Start-Sleep -Milliseconds $DelayMs
    Write-Output "combo"
  }
  "wheel" {
    Focus-Target
    [WinInput]::Wheel($X, $Y, $Delta)
    Start-Sleep -Milliseconds $DelayMs
    Write-Output "wheel"
  }
  "paste" {
    Focus-Target
    [System.Windows.Forms.Clipboard]::SetText($Text)
    Start-Sleep -Milliseconds 80
    [WinInput]::KeyCombo(0x11, 0x56)
    Start-Sleep -Milliseconds $DelayMs
    Write-Output "pasted"
  }
  "send" {
    Focus-Target
    [WinInput]::Click($X, $Y)
    Start-Sleep -Milliseconds $DelayMs
    [System.Windows.Forms.Clipboard]::SetText($Text)
    Start-Sleep -Milliseconds 80
    [WinInput]::KeyCombo(0x11, 0x56)
    Start-Sleep -Milliseconds $DelayMs
    [WinInput]::KeyTap(0x0D)
    Start-Sleep -Milliseconds $DelayMs
    Write-Output "sent"
  }
}
