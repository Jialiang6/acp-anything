param(
  [string]$ProcessName = "QQ",
  [int]$ProcessId = 0,
  [long]$Hwnd = 0,
  [int]$MaxDepth = 6,
  [int]$Limit = 400,
  [switch]$RawView
)

[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

$root = [System.Windows.Automation.AutomationElement]::RootElement
$wins = $root.FindAll([System.Windows.Automation.TreeScope]::Children, [System.Windows.Automation.Condition]::TrueCondition)
$script:idx = 0
$script:count = 0
$walker = if ($RawView) {
  [System.Windows.Automation.TreeWalker]::RawViewWalker
} else {
  [System.Windows.Automation.TreeWalker]::ControlViewWalker
}

function Dump-Element($el, [int]$depth) {
  if ($script:count -ge $Limit) { return }
  $script:count++
  $script:idx++
  $cur = $el.Current
  $type = $cur.ControlType.ProgrammaticName -replace '^ControlType\.', ''
  $name = ($cur.Name -replace "`r|`n", ' ')
  if ($name.Length -gt 80) { $name = $name.Substring(0, 80) + '...' }
  $rect = $cur.BoundingRectangle
  $rectText = if ($rect.IsEmpty) { 'empty' } else { "$([int]$rect.X),$([int]$rect.Y),$([int]$rect.Width)x$([int]$rect.Height)" }
  $line = ('{0}#{1} {2} name="{3}" id="{4}" class="{5}" rect={6}' -f ('  ' * $depth), $script:idx, $type, $name, $cur.AutomationId, $cur.ClassName, $rectText)
  Write-Output $line
  if ($depth -ge $MaxDepth) { return }
  try {
    $child = $walker.GetFirstChild($el)
    while ($child -ne $null) {
      Dump-Element $child ($depth + 1)
      $child = $walker.GetNextSibling($child)
    }
  } catch {
    Write-Output (('  ' * ($depth + 1)) + '! ' + $_.Exception.Message)
  }
}

if ($Hwnd -ne 0) {
  $w = [System.Windows.Automation.AutomationElement]::FromHandle([IntPtr]$Hwnd)
  Write-Output "=== HWND $Hwnd ==="
  Dump-Element $w 0
  exit 0
}

foreach ($w in $wins) {
  $pidOfWin = 0
  try { $pidOfWin = $w.Current.ProcessId } catch { continue }
  $proc = $null
  if ($ProcessId -gt 0) {
    if ($pidOfWin -ne $ProcessId) { continue }
  } else {
    try { $proc = Get-Process -Id $pidOfWin -ErrorAction Stop } catch { continue }
    if ($proc.ProcessName -ne $ProcessName) { continue }
  }
  $script:idx = 0
  Write-Output "=== WINDOW pid=$pidOfWin ==="
  Dump-Element $w 0
}
