# win-pixel kit

Reusable Windows pixel/OCR/input primitives for adapters that have to drive a
GUI-only Windows client.

- `runner.ts`: `runWindowsPixelScript(script, args, options)` runs a script from
  `scripts/` through `powershell.exe` (override with `ACP_POWERSHELL`). All
  scripts call `SetProcessDPIAware()` so coordinates are physical pixels.
- `scripts/enum-windows.ps1 -ProcessName <name>`: enumerate top-level windows.
- `scripts/capture-window.ps1 -Hwnd <dec> -OutFile <png> -PrintWindow`: capture a
  window (uses `PW_RENDERFULLCONTENT`).
- `scripts/ocr.ps1 -ImagePath <png> -Json [-Language zh-Hans]`: Windows OCR with
  per-line `{x,y,w,h,text}` output.
- `scripts/input.ps1 -Action send|paste|click|key|hotkey|combo|wheel|focus ...`:
  DPI-aware input simulation (`send` needs `-Sta` for clipboard access).

Calibration scripts that are operator-only (`window-control.ps1`, `uia-dump.ps1`)
remain under `re-tools/win/`; see `re-tools/README.md`.

Adapters that use this kit should still own their profile parsing, window
selection, OCR message grouping, and sender classification — those encode the
target application's UI conventions and are not generic.
