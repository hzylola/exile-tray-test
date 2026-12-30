$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public class ExileTrayHost {
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr hWnd, out RECT lpRect);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr hWnd, ref POINT lpPoint);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vKey);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT lpPoint);
  [DllImport("user32.dll")] public static extern IntPtr GetDC(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern int ReleaseDC(IntPtr hWnd, IntPtr hDC);
  [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hWnd, IntPtr hdcBlt, uint nFlags);
  [DllImport("gdi32.dll")] public static extern bool StretchBlt(IntPtr hdcDest, int xDest, int yDest, int wDest, int hDest, IntPtr hdcSrc, int xSrc, int ySrc, int wSrc, int hSrc, int rop);
  [DllImport("gdi32.dll")] public static extern bool BitBlt(IntPtr hdcDest, int xDest, int yDest, int wDest, int hDest, IntPtr hdcSrc, int xSrc, int ySrc, int rop);
  [DllImport("gdi32.dll")] public static extern int SetStretchBltMode(IntPtr hdc, int mode);
  [DllImport("gdi32.dll")] public static extern bool SetViewportOrgEx(IntPtr hdc, int x, int y, IntPtr previous);
  public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
  public struct POINT { public int X; public int Y; }
}
"@

$dpiAware = $false
try {
  $dpiAware = [ExileTrayHost]::SetProcessDpiAwarenessContext([IntPtr](-4))
} catch {
  $dpiAware = $false
}
if (-not $dpiAware) {
  [void][ExileTrayHost]::SetProcessDPIAware()
}

function Write-Json($value) {
  [Console]::Out.WriteLine(($value | ConvertTo-Json -Compress))
  [Console]::Out.Flush()
}

function Capture-Window([string]$titleWanted, [string]$outPath) {
  $hwnd = [ExileTrayHost]::GetForegroundWindow()
  $sb = New-Object System.Text.StringBuilder 512
  [void][ExileTrayHost]::GetWindowText($hwnd, $sb, $sb.Capacity)
  $title = $sb.ToString()
  if ($title -ne $titleWanted) {
    return @{ ok = $false; error = "The game window is not focused." }
  }
  if ([ExileTrayHost]::IsIconic($hwnd)) {
    return @{ ok = $false; error = "The game window is minimized." }
  }

  $client = New-Object ExileTrayHost+RECT
  [void][ExileTrayHost]::GetClientRect($hwnd, [ref]$client)
  $origin = New-Object ExileTrayHost+POINT
  $origin.X = 0
  $origin.Y = 0
  [void][ExileTrayHost]::ClientToScreen($hwnd, [ref]$origin)
  $width = $client.Right - $client.Left
  $height = $client.Bottom - $client.Top
  if ($width -lt 320 -or $height -lt 240) {
    return @{ ok = $false; error = "The game window is too small to read." }
  }

  $bitmap = New-Object System.Drawing.Bitmap $width, $height
  $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
  try {
    # PrintWindow reads the game window itself, so the click-through overlay is
    # not in the capture and the desktop compositor is not stalled.
    $hdc = $graphics.GetHdc()
    $printed = $false
    try {
      $printed = [ExileTrayHost]::PrintWindow($hwnd, $hdc, 3)
    } finally {
      $graphics.ReleaseHdc($hdc)
    }
    if (-not $printed -or (Test-BlankBitmap $bitmap)) {
      $graphics.CopyFromScreen($origin.X, $origin.Y, 0, 0, (New-Object System.Drawing.Size $width, $height))
    }
    $bitmap.Save($outPath, [System.Drawing.Imaging.ImageFormat]::Png)
    $probePath = "$outPath.probe.png"
    $smallWidth = [Math]::Min(640, $width)
    $smallHeight = [Math]::Max(1, [int][Math]::Round($height * $smallWidth / $width))
    $small = New-Object System.Drawing.Bitmap $smallWidth, $smallHeight
    $smallGraphics = [System.Drawing.Graphics]::FromImage($small)
    try {
      $smallGraphics.DrawImage($bitmap, 0, 0, $smallWidth, $smallHeight)
      $small.Save($probePath, [System.Drawing.Imaging.ImageFormat]::Png)
    } finally {
      $smallGraphics.Dispose()
      $small.Dispose()
    }
  } finally {
    $graphics.Dispose()
    $bitmap.Dispose()
  }

  return @{
    ok = $true
    title = $title
    x = $origin.X
    y = $origin.Y
    width = $width
    height = $height
    dpiScale = (Get-DpiScale $hwnd)
    physical = $true
    path = $outPath
  }
}

function Get-DpiScale([IntPtr]$hwnd) {
  $dpi = 96
  try { $dpi = [ExileTrayHost]::GetDpiForWindow($hwnd) } catch { $dpi = 96 }
  if ($dpi -lt 48) { $dpi = 96 }
  return [Math]::Round($dpi / 96, 3)
}

function Test-BlankBitmap($bitmap) {
  $hits = 0
  $samples = 0
  for ($y = 0; $y -lt $bitmap.Height; $y += [Math]::Max(1, [int]($bitmap.Height / 8))) {
    for ($x = 0; $x -lt $bitmap.Width; $x += [Math]::Max(1, [int]($bitmap.Width / 8))) {
      $pixel = $bitmap.GetPixel($x, $y)
      $samples += 1
      if (($pixel.R + $pixel.G + $pixel.B) -gt 12) { $hits += 1 }
    }
  }
  return $samples -gt 0 -and $hits -eq 0
}

function Capture-Region([string]$titleWanted, [string]$outPath, [int]$x, [int]$y, [int]$width, [int]$height) {
  $hwnd = [ExileTrayHost]::GetForegroundWindow()
  $sb = New-Object System.Text.StringBuilder 512
  [void][ExileTrayHost]::GetWindowText($hwnd, $sb, $sb.Capacity)
  $title = $sb.ToString()
  if ($title -ne $titleWanted) {
    return @{ ok = $false; error = "The game window is not focused." }
  }
  $client = New-Object ExileTrayHost+RECT
  [void][ExileTrayHost]::GetClientRect($hwnd, [ref]$client)
  $origin = New-Object ExileTrayHost+POINT
  $origin.X = 0
  $origin.Y = 0
  [void][ExileTrayHost]::ClientToScreen($hwnd, [ref]$origin)
  $clientWidth = $client.Right - $client.Left
  $clientHeight = $client.Bottom - $client.Top
  if ($x -lt 0 -or $y -lt 0 -or $width -lt 8 -or $height -lt 8 -or ($x + $width) -gt $clientWidth -or ($y + $height) -gt $clientHeight) {
    return @{ ok = $false; error = "The saved region is outside the game window." }
  }
  # Grab only the saved region. A full-window PrintWindow plus crop stalls the
  # game capture path and was measured at a few hundred milliseconds.
  $bitmap = New-Object System.Drawing.Bitmap $width, $height
  $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
  try {
    $hdcDest = $graphics.GetHdc()
    $hdcSrc = [ExileTrayHost]::GetDC($hwnd)
    try {
      [void][ExileTrayHost]::BitBlt($hdcDest, 0, 0, $width, $height, $hdcSrc, $x, $y, 0x00CC0020)
    } finally {
      $graphics.ReleaseHdc($hdcDest)
      [void][ExileTrayHost]::ReleaseDC($hwnd, $hdcSrc)
    }
    if (Test-BlankBitmap $bitmap) {
      $hdc = $graphics.GetHdc()
      try {
        [void][ExileTrayHost]::SetViewportOrgEx($hdc, -$x, -$y, [IntPtr]::Zero)
        [void][ExileTrayHost]::PrintWindow($hwnd, $hdc, 3)
        [void][ExileTrayHost]::SetViewportOrgEx($hdc, 0, 0, [IntPtr]::Zero)
      } finally {
        $graphics.ReleaseHdc($hdc)
      }
    }
    $bitmap.Save($outPath, [System.Drawing.Imaging.ImageFormat]::Png)
  } finally {
    $graphics.Dispose()
    $bitmap.Dispose()
  }
  return @{
    ok = $true
    title = $title
    x = $origin.X
    y = $origin.Y
    width = $clientWidth
    height = $clientHeight
    dpiScale = (Get-DpiScale $hwnd)
    physical = $true
    path = $outPath
  }
}

function Probe-Window([string]$titleWanted, [string]$outPath, [int]$maxWidth) {
  $hwnd = [ExileTrayHost]::GetForegroundWindow()
  $sb = New-Object System.Text.StringBuilder 512
  [void][ExileTrayHost]::GetWindowText($hwnd, $sb, $sb.Capacity)
  $title = $sb.ToString()
  if ($title -ne $titleWanted) {
    return @{ ok = $false; error = "The game window is not focused." }
  }
  if ([ExileTrayHost]::IsIconic($hwnd)) {
    return @{ ok = $false; error = "The game window is minimized." }
  }
  $client = New-Object ExileTrayHost+RECT
  [void][ExileTrayHost]::GetClientRect($hwnd, [ref]$client)
  $origin = New-Object ExileTrayHost+POINT
  $origin.X = 0
  $origin.Y = 0
  [void][ExileTrayHost]::ClientToScreen($hwnd, [ref]$origin)
  $width = $client.Right - $client.Left
  $height = $client.Bottom - $client.Top
  if ($width -lt 320 -or $height -lt 240) {
    return @{ ok = $false; error = "The game window is too small to read." }
  }
  $smallWidth = [Math]::Min($maxWidth, $width)
  $smallHeight = [Math]::Max(1, [int][Math]::Round($height * $smallWidth / $width))
  $small = New-Object System.Drawing.Bitmap $smallWidth, $smallHeight
  $graphics = [System.Drawing.Graphics]::FromImage($small)
  $full = New-Object System.Drawing.Bitmap $width, $height
  $fullGraphics = [System.Drawing.Graphics]::FromImage($full)
  $hdc = $fullGraphics.GetHdc()
  $printed = $false
  try {
    $printed = [ExileTrayHost]::PrintWindow($hwnd, $hdc, 3)
  } finally {
    $fullGraphics.ReleaseHdc($hdc)
  }
  try {
    if ($printed -and -not (Test-BlankBitmap $full)) {
      $graphics.DrawImage($full, 0, 0, $smallWidth, $smallHeight)
    } else {
      $hdcDest = $graphics.GetHdc()
      $hdcSrc = [ExileTrayHost]::GetDC([IntPtr]::Zero)
      try {
        [void][ExileTrayHost]::SetStretchBltMode($hdcDest, 4)
        [void][ExileTrayHost]::StretchBlt($hdcDest, 0, 0, $smallWidth, $smallHeight, $hdcSrc, $origin.X, $origin.Y, $width, $height, 0x00CC0020)
      } finally {
        $graphics.ReleaseHdc($hdcDest)
        [void][ExileTrayHost]::ReleaseDC([IntPtr]::Zero, $hdcSrc)
      }
    }
  } finally {
    $graphics.Dispose()
    $fullGraphics.Dispose()
    $full.Dispose()
  }
  try {
    $small.Save($outPath, [System.Drawing.Imaging.ImageFormat]::Png)
  } finally {
    $small.Dispose()
  }
  return @{
    ok = $true
    title = $title
    x = $origin.X
    y = $origin.Y
    width = $width
    height = $height
    dpiScale = (Get-DpiScale $hwnd)
    physical = $true
    path = $outPath
  }
}

Write-Json @{ ok = $true; ready = $true }

while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  if (-not $line.Trim()) { continue }
  try {
    $command = $line | ConvertFrom-Json
  } catch {
    Write-Json @{ ok = $false; error = "The host command was not valid JSON." }
    continue
  }
  if ($command.cmd -eq "quit") { break }
  if ($command.cmd -eq "poll") {
    $escape = ([ExileTrayHost]::GetAsyncKeyState(0x1B) -band 0x8000) -ne 0
    $leftState = [ExileTrayHost]::GetAsyncKeyState(0x01)
    $left = ($leftState -band 0x8000) -ne 0
    # The low bit stays set after a click until this poll reads it, so a short
    # press is not lost between 80 ms samples.
    $leftPressed = ($leftState -band 0x0001) -ne 0
    $cursor = New-Object ExileTrayHost+POINT
    [void][ExileTrayHost]::GetCursorPos([ref]$cursor)
    Write-Json @{ ok = $true; escape = $escape; left = $left; leftPressed = $leftPressed; x = $cursor.X; y = $cursor.Y }
    continue
  }
  if ($command.cmd -eq "capture") {
    try {
      Write-Json (Capture-Window ([string]$command.title) ([string]$command.path))
    } catch {
      Write-Json @{ ok = $false; error = $_.Exception.Message }
    }
    continue
  }
  if ($command.cmd -eq "region") {
    try {
      Write-Json (Capture-Region ([string]$command.title) ([string]$command.path) ([int]$command.x) ([int]$command.y) ([int]$command.width) ([int]$command.height))
    } catch {
      Write-Json @{ ok = $false; error = $_.Exception.Message }
    }
    continue
  }
  if ($command.cmd -eq "probe") {
    try {
      Write-Json (Probe-Window ([string]$command.title) ([string]$command.path) ([int]$command.maxWidth))
    } catch {
      Write-Json @{ ok = $false; error = $_.Exception.Message }
    }
    continue
  }
  Write-Json @{ ok = $false; error = "Unknown host command." }
}
