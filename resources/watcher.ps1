$ErrorActionPreference = "Stop"
Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public class ExileTrayWin {
  public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
}
"@

function Get-Title([IntPtr]$hwnd) {
  $sb = New-Object System.Text.StringBuilder 512
  [void][ExileTrayWin]::GetWindowText($hwnd, $sb, $sb.Capacity)
  return $sb.ToString()
}

while ($true) {
  $windows = New-Object System.Collections.Generic.List[object]
  $callback = [ExileTrayWin+EnumProc]{
    param([IntPtr]$hwnd, [IntPtr]$lparam)
    $title = Get-Title $hwnd
    if ($title) {
      $windows.Add(@{
        title = $title
        visible = [ExileTrayWin]::IsWindowVisible($hwnd)
      })
    }
    return $true
  }
  [void][ExileTrayWin]::EnumWindows($callback, [IntPtr]::Zero)

  $fg = [ExileTrayWin]::GetForegroundWindow()
  $foreground = $null
  if ($fg -ne [IntPtr]::Zero) { $foreground = Get-Title $fg }

  $processes = @()
  try {
    $processes = @(Get-Process | ForEach-Object {
      $name = $_.ProcessName + ".exe"
      $path = $null
      if ($_.ProcessName -eq "Awakened PoE Trade" -or $_.ProcessName -eq "Exiled Exchange 2") {
        try { $path = $_.Path } catch { $path = $null }
      }
      @{ name = $name; path = $path }
    })
  } catch {
    $processes = @()
  }

  $payload = @{
    foregroundTitle = $foreground
    windows = $windows
    processes = $processes
  }
  [Console]::Out.WriteLine(($payload | ConvertTo-Json -Compress -Depth 4))
  [Console]::Out.Flush()
  Start-Sleep -Milliseconds 800
}
