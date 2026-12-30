$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public class ExileTrayCapture {
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr hWnd, out RECT lpRect);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr hWnd, ref POINT lpPoint);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
  public struct POINT { public int X; public int Y; }
}
"@

# Per-monitor DPI awareness keeps client coordinates in physical pixels on every monitor.
$dpiAware = $false
try {
  $dpiAware = [ExileTrayCapture]::SetProcessDpiAwarenessContext([IntPtr](-4))
} catch {
  $dpiAware = $false
}
if (-not $dpiAware) {
  [void][ExileTrayCapture]::SetProcessDPIAware()
}

$titleWanted = $args[0]
$outPath = $args[1]
if (-not $titleWanted -or -not $outPath) {
  throw "Usage: capture.ps1 <window title> <png path>"
}

$hwnd = [ExileTrayCapture]::GetForegroundWindow()
$sb = New-Object System.Text.StringBuilder 512
[void][ExileTrayCapture]::GetWindowText($hwnd, $sb, $sb.Capacity)
$title = $sb.ToString()
if ($title -ne $titleWanted) {
  @{ ok = $false; error = "The game window is not focused." } | ConvertTo-Json -Compress
  exit 2
}
if ([ExileTrayCapture]::IsIconic($hwnd)) {
  @{ ok = $false; error = "The game window is minimized." } | ConvertTo-Json -Compress
  exit 3
}

$client = New-Object ExileTrayCapture+RECT
[void][ExileTrayCapture]::GetClientRect($hwnd, [ref]$client)
$origin = New-Object ExileTrayCapture+POINT
$origin.X = 0
$origin.Y = 0
[void][ExileTrayCapture]::ClientToScreen($hwnd, [ref]$origin)
$width = $client.Right - $client.Left
$height = $client.Bottom - $client.Top
if ($width -lt 320 -or $height -lt 240) {
  @{ ok = $false; error = "The game window is too small to read." } | ConvertTo-Json -Compress
  exit 4
}

$bitmap = New-Object System.Drawing.Bitmap $width, $height
$graphics = [System.Drawing.Graphics]::FromImage($bitmap)
try {
  # One screen read of the game client area, in physical pixels, including a second monitor.
  $graphics.CopyFromScreen($origin.X, $origin.Y, 0, 0, (New-Object System.Drawing.Size $width, $height))
  $bitmap.Save($outPath, [System.Drawing.Imaging.ImageFormat]::Png)
} finally {
  $graphics.Dispose()
  $bitmap.Dispose()
}

@{
  ok = $true
  title = $title
  x = $origin.X
  y = $origin.Y
  width = $width
  height = $height
  physical = $true
  path = $outPath
} | ConvertTo-Json -Compress
