param([Parameter(Mandatory = $true)][string]$ServerDir)

$ErrorActionPreference = 'Stop'
$stateFile = Join-Path $ServerDir 'server.json'
$clients = Join-Path $ServerDir 'clients'
$ttl = [int]$env:PI_KAMI_LEASE_TTL_S

function Find-Owner($record) {
    if ($record.managedBy -ne $env:PI_KAMI_MANAGED_BY) { return }
    $owner = Get-Process -Id $record.pid -ErrorAction SilentlyContinue
    if ($owner -and [string]$owner.StartTime.ToUniversalTime().Ticks -eq $record.processStart) {
        return $owner
    }
}

$lock = [System.IO.File]::Open((Join-Path $ServerDir 'watchdog.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
try {
    while (Test-Path -LiteralPath $stateFile) {
        Start-Sleep -Seconds ([int]$env:PI_KAMI_WATCHDOG_POLL_S)
        $server = Find-Owner (Get-Content -Raw -LiteralPath $stateFile | ConvertFrom-Json)
        if (-not $server) { break }
        $active = $false
        foreach ($file in Get-ChildItem -LiteralPath $clients -Filter '*.json') {
            $lease = Get-Content -Raw -LiteralPath $file.FullName -ErrorAction SilentlyContinue | ConvertFrom-Json
            if ($lease.usesServer -and ((Get-Date) - $file.LastWriteTime).TotalSeconds -le $ttl -and (Find-Owner $lease)) {
                $active = $true
                break
            }
        }
        if ($active) { continue }
        if (Get-NetTCPConnection -LocalPort $env:PI_KAMI_SERVER_PORT -State Established -ErrorAction SilentlyContinue) { continue }
        if (-not $server.HasExited) {
            & taskkill.exe /PID $server.Id /T
            if (-not $server.WaitForExit(1000 * [int]$env:PI_KAMI_SHUTDOWN_GRACE_S)) {
                & taskkill.exe /PID $server.Id /T /F
            }
        }
        break
    }
} finally {
    $lock.Dispose()
}
