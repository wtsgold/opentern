# Exercise the real installer only inside a fresh disposable directory.
param(
    [Parameter(Mandatory)][string]$Package,
    [Parameter(Mandatory)][string]$PythonExecutable
)
$ErrorActionPreference = 'Stop'
$tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')
$qaRoot = Join-Path $tempRoot ('.opentern-install-test-' + [Guid]::NewGuid().ToString('N'))
$app = Join-Path $qaRoot 'app'
$data = Join-Path $qaRoot 'workspace'
$shortcut = Join-Path $qaRoot 'wantotrading test.lnk'
$arguments = @{
    Package=$Package; InstallDirectory=$app; DataDirectory=$data
    PythonExecutable=$PythonExecutable; TempDirectory=(Join-Path $qaRoot 'temp'); Shortcuts=@($shortcut)
}
$installer = Join-Path $PSScriptRoot 'install-windows-package.ps1'
try {
    New-Item -ItemType Directory -Force -Path $data | Out-Null
    $sentinel = Join-Path $data 'untouched.txt'
    [IO.File]::WriteAllText($sentinel, 'workspace untouched')
    & $installer @arguments
    $exe = Join-Path $app 'opentern.exe'
    $first = (Get-FileHash -LiteralPath $exe).Hash
    & $installer @arguments
    if ((Get-FileHash -LiteralPath $exe).Hash -ne $first) { throw 'Repeated install changed executable' }
    $appId = (Get-Content -LiteralPath (Join-Path $PSScriptRoot '../packaging/windows/app-id.txt') -Raw).Trim()
    if ([ShortcutIdentity]::Read($shortcut) -ne $appId) { throw 'Shortcut identity mismatch' }
    # A different previous file proves rollback restores bytes, rather than
    # merely leaving the new executable in place after a later failure.
    [IO.File]::AppendAllText($exe, 'rollback sentinel')
    $previous = (Get-FileHash -LiteralPath $exe).Hash
    $blocked = Join-Path $qaRoot 'blocked-parent'
    [IO.File]::WriteAllText($blocked, 'file prevents shortcut-directory creation')
    $arguments.Shortcuts = @((Join-Path $blocked 'invalid.lnk'))
    $rejected = $false
    try { & $installer @arguments } catch { $rejected = $true }
    if (!$rejected -or (Get-FileHash -LiteralPath $exe).Hash -ne $previous) { throw 'Rollback failed' }
    if ([IO.File]::ReadAllText($sentinel) -ne 'workspace untouched') { throw 'Workspace changed' }
    Write-Host 'PASS: repeat installation, shortcut identity/icon, rollback, workspace preservation'
} finally {
    $resolved = [IO.Path]::GetFullPath($qaRoot)
    if ($resolved.StartsWith($tempRoot + '\.opentern-install-test-', [StringComparison]::OrdinalIgnoreCase) -and
        (Test-Path -LiteralPath $resolved)) { Remove-Item -LiteralPath $resolved -Recurse -Force }
}
