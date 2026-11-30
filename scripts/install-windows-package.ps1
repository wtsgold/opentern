# Install an already verified archive unchanged, with direct, identified shortcuts.
# Machine paths are parameters; user workspaces and indicator folders are never copied.
param(
    [Parameter(Mandatory)][string]$Package,
    [Parameter(Mandatory)][string]$InstallDirectory,
    [Parameter(Mandatory)][string]$DataDirectory,
    [Parameter(Mandatory)][string]$PythonExecutable,
    [Parameter(Mandatory)][string]$TempDirectory,
    [string[]]$Shortcuts = @()
)
$ErrorActionPreference = 'Stop'
foreach ($path in @($Package, $InstallDirectory, $DataDirectory, $PythonExecutable, $TempDirectory) + $Shortcuts) {
    if (![IO.Path]::IsPathRooted($path) -or $path.Contains('"')) { throw 'Use absolute paths without quotation marks' }
}
if (!(Test-Path -LiteralPath $PythonExecutable -PathType Leaf)) { throw 'Python executable is missing' }
$InstallDirectory = [IO.Path]::GetFullPath($InstallDirectory).TrimEnd('\')
if ($InstallDirectory -eq [IO.Path]::GetPathRoot($InstallDirectory).TrimEnd('\')) { throw 'Install into an application folder' }
$exe = Join-Path $InstallDirectory 'Opentern.exe'
function Installed-Processes {
    Get-Process -ErrorAction SilentlyContinue | Where-Object {
        $_.Path -and [IO.Path]::GetDirectoryName($_.Path) -eq $InstallDirectory -and
        [IO.Path]::GetFileName($_.Path) -match '^Opentern(?:-[a-f0-9]{16})?\.exe$'
    }
}
$running = Installed-Processes | Where-Object { $_.MainWindowHandle -ne 0 }
if ($running) { throw 'Close Opentern normally before installing; no running process was stopped' }
foreach ($link in $Shortcuts) {
    if ([IO.Path]::GetExtension($link) -ne '.lnk') { throw 'Shortcut paths must end in .lnk' }
}
if (!('ShortcutIdentity' -as [type])) {
    Add-Type -Path (Join-Path $PSScriptRoot '../packaging/windows/ShortcutIdentity.cs')
}
New-Item -ItemType Directory -Force -Path $InstallDirectory, $TempDirectory | Out-Null
$installLock = [IO.File]::Open((Join-Path $InstallDirectory '.install.lock'), [IO.FileMode]::OpenOrCreate, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None)
$stage = Join-Path $InstallDirectory ('.stage-' + [Guid]::NewGuid().ToString('N'))
$backup = Join-Path $InstallDirectory ('backups/' + [Guid]::NewGuid().ToString('N'))
$changes = [Collections.Generic.List[object]]::new()
$workspaceLock = $null
function Backup-Target([string]$Target) {
    New-Item -ItemType Directory -Force -Path $backup | Out-Null
    $saved = Join-Path $backup ($changes.Count.ToString() + '.bak')
    $existed = Test-Path -LiteralPath $Target
    if ($existed) { Copy-Item -LiteralPath $Target -Destination $saved }
    $changes.Add(@{ Target=$Target; Saved=$saved; Existed=$existed })
    [IO.File]::WriteAllText((Join-Path $backup 'restore.json'), ($changes.ToArray() | ConvertTo-Json -Depth 4))
}
try {
    & $PythonExecutable (Join-Path $PSScriptRoot 'windows_package.py') verify $Package --extract $stage | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Package verification failed; existing installation was not replaced' }
    $manifest = Get-Content -LiteralPath (Join-Path $stage 'manifest.json') -Raw | ConvertFrom-Json
    # Explorer caches icons by executable path. A content-addressed target
    # avoids stale icons without clearing the user's global shell caches.
    $launchExe = Join-Path $InstallDirectory ('Opentern-' + $manifest.sha256.'opentern.exe'.Substring(0,16) + '.exe')
    $report = Join-Path $stage 'verification.json'
    $verify = Start-Process -FilePath (Join-Path $stage 'opentern.exe') -ArgumentList @('--verify-package', ('"' + $report + '"')) -WindowStyle Hidden -PassThru
    if (!$verify.WaitForExit(45000)) {
        $verify.Kill() # Only our own isolated, hidden verification process.
        $verify.WaitForExit()
        throw 'Package self-check did not finish; existing installation was not replaced'
    }
    if ($verify.ExitCode -ne 0 -or !(Test-Path -LiteralPath $report)) { throw 'Package self-check failed' }
    $result = Get-Content -LiteralPath $report -Raw | ConvertFrom-Json
    if ($result.app_id -ne $manifest.app_id -or !$result.taskbar_icon -or !$result.titlebar_icon) { throw 'Window identity/icon verification failed' }
    # Use the application's own handover protocol. The background alert worker
    # exits normally when app.lock is held; no setting or alert is edited.
    if (Test-Path -LiteralPath $DataDirectory -PathType Container) {
        $workspaceLock = [IO.File]::Open((Join-Path $DataDirectory 'app.lock'), [IO.FileMode]::OpenOrCreate, [IO.FileAccess]::Write, [IO.FileShare]::ReadWrite)
        $workspaceLock.Lock(0, [long]::MaxValue)
    }
    $remaining = @(Installed-Processes)
    foreach ($process in $remaining) {
        if ($process.MainWindowHandle -ne 0 -or !$process.WaitForExit(15000)) {
            throw 'Opentern is still using the executable; existing installation was not replaced'
        }
    }
    $iconName = 'opentern-icon-' + $manifest.sha256.'opentern.ico'.Substring(0,16) + '.ico'
    $icon = Join-Path $InstallDirectory $iconName
    foreach ($name in @('opentern.exe','opentern.ico','LICENSE.txt','README.md','THIRD-PARTY-LICENSES.txt','manifest.json')) {
        $target = Join-Path $InstallDirectory $name
        Backup-Target $target
        Copy-Item -LiteralPath (Join-Path $stage $name) -Destination $target -Force
    }
    Backup-Target $launchExe
    Copy-Item -LiteralPath (Join-Path $stage 'opentern.exe') -Destination $launchExe -Force
    Backup-Target $icon
    Copy-Item -LiteralPath (Join-Path $stage 'opentern.ico') -Destination $icon -Force
    $runtime = Join-Path $InstallDirectory 'opentern-runtime.json'
    Backup-Target $runtime
    # Write BOM-free UTF-8 on both PowerShell 5 and 7.
    [IO.File]::WriteAllText($runtime, (@{ python=$PythonExecutable; temp_dir=$TempDirectory } | ConvertTo-Json))
    $shell = New-Object -ComObject WScript.Shell
    foreach ($link in $Shortcuts) {
        Backup-Target $link
        $parent = Split-Path -Parent $link
        New-Item -ItemType Directory -Force -Path $parent | Out-Null
        $shortcut = $shell.CreateShortcut($link)
        $shortcut.TargetPath = $launchExe
        $shortcut.Arguments = '--data-dir "' + $DataDirectory + '"'
        $shortcut.WorkingDirectory = $InstallDirectory
        $shortcut.IconLocation = $icon + ',0'
        $shortcut.WindowStyle = 1
        $shortcut.Save()
        [ShortcutIdentity]::Write($link, $manifest.app_id)
        $readback = $shell.CreateShortcut($link)
        if ($readback.TargetPath -ne $launchExe -or $readback.IconLocation -ne ($icon + ',0') -or
            $readback.Arguments -ne $shortcut.Arguments -or [ShortcutIdentity]::Read($link) -ne $manifest.app_id) {
            throw 'Installed shortcut verification failed'
        }
        [ShortcutIdentity]::Notify($link)
    }
    if ((Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash.ToLowerInvariant() -ne $manifest.sha256.'opentern.exe') {
        throw 'Installed executable differs from packaged executable'
    }
    if ((Get-FileHash -LiteralPath $launchExe -Algorithm SHA256).Hash.ToLowerInvariant() -ne $manifest.sha256.'opentern.exe') {
        throw 'Shortcut executable differs from packaged executable'
    }
    Write-Host "Installed verified package unchanged. Backups: $backup"
} catch {
    for ($i = $changes.Count - 1; $i -ge 0; $i--) {
        $change = $changes[$i]
        if ($change.Existed) { Copy-Item -LiteralPath $change.Saved -Destination $change.Target -Force }
        elseif (Test-Path -LiteralPath $change.Target) { Remove-Item -LiteralPath $change.Target }
    }
    throw
} finally {
    # Only this invocation's freshly generated staging directory can be removed.
    try {
        if ([IO.Path]::GetFullPath($stage).StartsWith($InstallDirectory + '\.stage-', [StringComparison]::OrdinalIgnoreCase) -and
            (Test-Path -LiteralPath $stage)) { Remove-Item -LiteralPath $stage -Recurse -Force }
    } finally {
        if ($workspaceLock) { $workspaceLock.Dispose() }
        $installLock.Dispose()
    }
}
