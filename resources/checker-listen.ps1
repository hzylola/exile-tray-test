param(
  [Parameter(Mandatory = $true)][string]$ProcessName
)

$ErrorActionPreference = "Stop"
$wanted = $ProcessName.Trim().ToLowerInvariant()
$pids = @()
try {
  $pids = @(Get-Process | Where-Object { ($_.ProcessName + ".exe").ToLowerInvariant() -eq $wanted } | ForEach-Object { $_.Id })
} catch {
  $pids = @()
}

$ports = New-Object System.Collections.Generic.List[int]
if ($pids.Count -gt 0) {
  $lines = netstat -ano -p tcp
  foreach ($line in $lines) {
    if ($line -notmatch "LISTENING") { continue }
    if ($line -notmatch "^\s*TCP\s+(\S+):(\d+)\s+\S+\s+LISTENING\s+(\d+)\s*$") { continue }
    $address = $Matches[1]
    $port = [int]$Matches[2]
    $ownerPid = [int]$Matches[3]
    if ($pids -notcontains $ownerPid) { continue }
    if ($address -ne "127.0.0.1" -and $address -ne "0.0.0.0" -and $address -ne "[::1]" -and $address -ne "::") { continue }
    if (-not $ports.Contains($port)) { $ports.Add($port) }
  }
}

$payload = @{
  ok = $true
  processName = $ProcessName
  pids = $pids
  ports = $ports
}
[Console]::Out.WriteLine(($payload | ConvertTo-Json -Compress -Depth 4))
