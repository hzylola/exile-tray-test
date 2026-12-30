$ErrorActionPreference = "SilentlyContinue"

function Read-UninstallKey([string]$path) {
  if (-not (Test-Path $path)) { return @() }
  $rows = @()
  Get-ChildItem $path | ForEach-Object {
    $item = Get-ItemProperty $_.PSPath
    if ($item.DisplayName) {
      $rows += @{
        displayName = [string]$item.DisplayName
        installLocation = [string]$item.InstallLocation
        displayIcon = [string]$item.DisplayIcon
        uninstallString = [string]$item.UninstallString
      }
    }
  }
  return $rows
}

function Read-Shortcuts([string]$folder) {
  if (-not $folder -or -not (Test-Path $folder)) { return @() }
  $shell = New-Object -ComObject WScript.Shell
  $rows = @()
  Get-ChildItem -Path $folder -Filter *.lnk -Recurse | ForEach-Object {
    try {
      $target = $shell.CreateShortcut($_.FullName).TargetPath
      if ($target) {
        $rows += @{
          name = $_.Name
          target = [string]$target
        }
      }
    } catch {
    }
  }
  return $rows
}

$uninstall = @()
$uninstall += Read-UninstallKey "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall"
$uninstall += Read-UninstallKey "HKCU:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall"
$uninstall += Read-UninstallKey "HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall"
$uninstall += Read-UninstallKey "HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall"

$userProgramFiles = ""
try {
  $raw = (Get-ItemProperty "HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders").UserProgramFiles
  if ($raw) { $userProgramFiles = [Environment]::ExpandEnvironmentVariables([string]$raw) }
} catch {
}
if (-not $userProgramFiles -and $env:LOCALAPPDATA) {
  $userProgramFiles = Join-Path $env:LOCALAPPDATA "Programs"
}

$shortcuts = @()
$shortcuts += Read-Shortcuts (Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs")
$shortcuts += Read-Shortcuts (Join-Path $env:ProgramData "Microsoft\Windows\Start Menu\Programs")
$shortcuts += Read-Shortcuts ([Environment]::GetFolderPath("Desktop"))
$shortcuts += Read-Shortcuts (Join-Path $env:PUBLIC "Desktop")

$payload = @{
  uninstall = $uninstall
  shortcuts = $shortcuts
  userProgramFiles = $userProgramFiles
}
[Console]::Out.WriteLine(($payload | ConvertTo-Json -Compress -Depth 5))
