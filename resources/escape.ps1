$ErrorActionPreference = "Stop"
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class ExileTrayKeys {
  [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vKey);
}
"@

# Report Escape without swallowing it, so the game still receives the key.
$down = ([ExileTrayKeys]::GetAsyncKeyState(0x1B) -band 0x8000) -ne 0
@{ escape = $down } | ConvertTo-Json -Compress
