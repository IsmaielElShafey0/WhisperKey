# The application calls this helper. Text stays in stdin/stdout, never in command lines.
#
# -Mode serve keeps one process alive and answers one JSON request per line, so
# the UI Automation assemblies and the native helper below are loaded once
# rather than on every step of a correction. The other modes answer a single
# request read from stdin, for debugging.
param([ValidateSet('read','find','select','paste','serve')][string]$Mode = 'serve', [string]$Hwnd)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding($false)
function Emit($value) {
  [Console]::Out.WriteLine(($value | ConvertTo-Json -Compress -Depth 8))
  [Console]::Out.Flush()
}
try {
  Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
  Add-Type -AssemblyName System.Windows.Forms
  Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class WhisperNative {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int key);
  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT {
    public ushort vk; public ushort scan; public uint flags; public uint time; public UIntPtr extra;
  }
  [StructLayout(LayoutKind.Explicit, Size=40)] public struct INPUT {
    [FieldOffset(0)] public uint type; [FieldOffset(8)] public KEYBDINPUT key;
  }
  [DllImport("user32.dll", SetLastError=true)] public static extern uint SendInput(uint n, INPUT[] input, int size);
  public static bool Paste() {
    INPUT[] input = new INPUT[4];
    for(int i=0;i<4;i++) input[i].type=1;
    input[0].key.vk=0x11; input[1].key.vk=0x56;
    input[2].key.vk=0x56; input[2].key.flags=2;
    input[3].key.vk=0x11; input[3].key.flags=2;
    return SendInput(4,input,40)==4;
  }
}
"@
} catch {
  Emit @{ok=$false;reason=$_.Exception.Message}
  exit 1
}
$Endpoint = [System.Windows.Automation.Text.TextPatternRangeEndpoint]
function CheckWindow {
  if ([WhisperNative]::GetForegroundWindow().ToInt64().ToString() -ne $script:Hwnd) { throw 'The destination window changed. Your text is ready to copy.' }
}
function Capture {
  CheckWindow
  $script:element = [System.Windows.Automation.AutomationElement]::FocusedElement
  if ($null -eq $script:element -or $script:element.Current.IsPassword) { throw 'This field cannot be used for dictation.' }
  $script:pattern = $script:element.GetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern)
  $doc = $script:pattern.DocumentRange
  $text = $doc.GetText(200001)
  if ($text.Length -gt 200000) { throw 'This document is too large to inspect safely. Use the dictation pad.' }
  $ranges = $script:pattern.GetSelection()
  if ($ranges.Count -ne 1) { throw 'Select one text range first.' }
  $range = $ranges[0]
  $prefix = $doc.Clone()
  $prefix.MoveEndpointByRange($Endpoint::End, $range, $Endpoint::Start)
  $start = $prefix.GetText(-1).Length
  $selected = $range.GetText(-1)
  $culture = ''
  try {
    $cultureId = $script:element.GetCurrentPropertyValue([System.Windows.Automation.AutomationElement]::CultureProperty)
    if ($cultureId -is [int] -and $cultureId -gt 0) { $culture = [System.Globalization.CultureInfo]::GetCultureInfo($cultureId).Name }
  } catch {}
  $editable = $script:element.Current.IsEnabled -and $script:element.Current.IsKeyboardFocusable
  try { $vp = $script:element.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern); if ($vp.Current.IsReadOnly) { $editable = $false } } catch {}
  CheckWindow
  return @{ hwnd=$script:Hwnd; runtimeId=($script:element.GetRuntimeId() -join '.'); text=$text; start=$start; end=($start+$selected.Length); selected=$selected; culture=$culture; editable=$editable }
}
function Validate($actual, $expected) {
  if ($actual.runtimeId -cne $expected.runtimeId -or $actual.text -cne $expected.text -or $actual.start -ne $expected.start -or $actual.end -ne $expected.end -or $actual.selected -cne $expected.selected) {
    throw 'The text or cursor changed. Select the destination again.'
  }
  if (-not $actual.editable) { throw 'This field is read-only. Use Copy instead.' }
}
function OffsetOf($range) {
  $prefix = $script:pattern.DocumentRange.Clone()
  $prefix.MoveEndpointByRange($Endpoint::End, $range, $Endpoint::Start)
  return $prefix.GetText(-1).Length
}
function Invoke-Request([string]$action, $request) {
  $before = Capture
  if ($action -eq 'read') { return @{ok=$true;snapshot=$before} }
  Validate $before $request.expected
  if ($action -eq 'find') {
    $needle = [string]$request.spoken
    if (-not $needle -or $needle.Length -gt 120) { return @{ok=$true;candidates=@()} }
    $search = $script:pattern.DocumentRange.Clone()
    # Not $matches: PowerShell overwrites that automatic variable on every -match.
    $hits = New-Object System.Collections.ArrayList
    for ($i = 0; $i -lt 2000; $i++) {
      $hit = $search.FindText($needle, $false, $true)
      if ($null -eq $hit) { break }
      $offset = OffsetOf $hit
      $raw = $hit.GetText(-1)
      # Keep word boundaries: a short word must not select part of a longer one.
      $leftOk = $offset -eq 0 -or -not ($before.text.Substring($offset - 1, 1) -match '[\p{L}\p{N}\p{M}_]')
      $end = $offset + $raw.Length
      $rightOk = $end -ge $before.text.Length -or -not ($before.text.Substring($end, 1) -match '[\p{L}\p{N}\p{M}_]')
      if ($leftOk -and $rightOk) {
        $contextStart = [Math]::Max(0, $offset - 35)
        $contextLength = [Math]::Min($before.text.Length - $contextStart, $raw.Length + 70)
        [void]$hits.Add(@{text=$needle;start=$offset;end=$end;score=1;context=$before.text.Substring($contextStart, $contextLength)})
      }
      $search.MoveEndpointByRange($Endpoint::Start, $hit, $Endpoint::End)
    }
    $ranked = @($hits | Sort-Object { [Math]::Abs($_.start - $before.start) } | Select-Object -First 8)
    return @{ok=$true;candidates=$ranked}
  }
  if ($action -eq 'select') {
    $candidate = $request.candidate
    $search = $script:pattern.DocumentRange.Clone()
    $target = $null
    for ($i = 0; $i -lt 2000; $i++) {
      $hit = $search.FindText([string]$candidate.text, $false, $true)
      if ($null -eq $hit) { break }
      if ((OffsetOf $hit) -eq $candidate.start) { $target = $hit; break }
      $search.MoveEndpointByRange($Endpoint::Start, $hit, $Endpoint::End)
    }
    if ($null -eq $target) { throw 'That occurrence could not be selected. Select it manually instead.' }
    CheckWindow
    $target.Select()
    $after = Capture
    $selectedRange = $script:pattern.GetSelection()[0]
    if ($target.CompareEndpoints($Endpoint::Start, $selectedRange, $Endpoint::Start) -ne 0 -or $target.CompareEndpoints($Endpoint::End, $selectedRange, $Endpoint::End) -ne 0) { throw 'The selection could not be verified. Select it manually.' }
    return @{ok=$true;snapshot=$after}
  }
  if ($action -ne 'paste') { throw "Unknown request: $action" }
  # Do not synthesize key-up events for keys the person is physically holding.
  $deadline = [DateTime]::UtcNow.AddSeconds(2)
  while (([WhisperNative]::GetAsyncKeyState(0x10) -band 0x8000) -or ([WhisperNative]::GetAsyncKeyState(0x11) -band 0x8000) -or ([WhisperNative]::GetAsyncKeyState(0x12) -band 0x8000)) {
    if ([DateTime]::UtcNow -gt $deadline) { throw 'Release Ctrl, Shift and Alt, then insert the result.' }
    Start-Sleep -Milliseconds 20
  }
  Validate (Capture) $request.expected
  CheckWindow
  if ([System.Windows.Forms.Clipboard]::GetText() -cne [string]$request.text) { throw 'The clipboard changed. Your result is ready to copy.' }
  if (-not [WhisperNative]::Paste()) { return @{ok=$false;sent=$true;verified=$false;reason='Windows could not confirm the paste. Check the destination before trying again.'} }
  $expectedText = $before.text.Substring(0, $before.start) + [string]$request.text + $before.text.Substring($before.end)
  $verified = $false; $after = $null
  for ($i = 0; $i -lt 10; $i++) {
    Start-Sleep -Milliseconds 70
    try {
      $after = Capture
      if ($after.runtimeId -ceq $before.runtimeId -and $after.text -ceq $expectedText) { $verified = $true; break }
    } catch { break }
  }
  return @{ok=$true;sent=$true;verified=$verified;snapshot=$after}
}
if ($Mode -eq 'serve') {
  Emit @{ready=$true}
  while ($true) {
    $line = [Console]::In.ReadLine()
    if ($null -eq $line) { break }
    if (-not $line.Trim()) { continue }
    $id = $null
    try {
      $message = $line | ConvertFrom-Json
      $id = $message.id
      $script:Hwnd = [string]$message.hwnd
      $result = Invoke-Request ([string]$message.mode) $message.data
      $result.id = $id
      Emit $result
    } catch {
      Emit @{id=$id;ok=$false;reason=$_.Exception.Message}
    }
  }
  exit 0
}
try {
  $script:Hwnd = $Hwnd
  $request = [Console]::In.ReadToEnd() | ConvertFrom-Json
  Emit (Invoke-Request $Mode $request)
} catch { Emit @{ok=$false;reason=$_.Exception.Message} }
