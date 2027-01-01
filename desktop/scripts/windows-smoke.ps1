#Requires -Version 7.0
# Run in a disposable Windows account after building the installer.
[CmdletBinding()]
param(
    [ValidateSet('all', 'install', 'first', 'reinstall', 'reopen', 'uninstall')]
    [string] $Phase = 'all',
    [string] $ProfileDir = ''
)

$ErrorActionPreference = 'Stop'
if (-not $IsWindows) { throw 'The installer smoke test needs Windows.' }
$desktop = Split-Path -Parent $PSScriptRoot
$version = (Get-Content -Raw -LiteralPath "$desktop\package.json" | ConvertFrom-Json).version
$setup = "$desktop\dist\ProdSpan-Windows-x64-Setup.exe"
$appDir = "$env:LOCALAPPDATA\Programs\ProdSpan"
$exe = "$appDir\ProdSpan.exe"
$uninstaller = "$appDir\unins000.exe"
$key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\app.prodspan.desktop_is1'
$shortcuts = @(
    (Join-Path ([Environment]::GetFolderPath('Programs')) 'ProdSpan.lnk')
    (Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'ProdSpan.lnk')
)

function Assert-CleanWindowsAccount {
    foreach ($path in (@($key, $appDir) + $shortcuts)) {
        if (Test-Path -LiteralPath $path) { throw "Use a clean Windows account. Already present: $path" }
    }
}

function Invoke-ProdSpanSetup([string] $File, [string] $Step) {
    $logFile = '{0}\prodspan-{1}.log' -f $env:TEMP, $Step
    $outLog = '{0}\prodspan-{1}.out.log' -f $env:TEMP, $Step
    $errLog = '{0}\prodspan-{1}.err.log' -f $env:TEMP, $Step
    # Skip Windows Restart Manager on installer runs in headless CI (ProdSpan.exe
    # has already exited cleanly) so RmShutdown cannot stall or kill the runner.
    $extra = if ($Step -eq 'uninstall') { '' } else { '/SP- /NOCLOSEAPPLICATIONS /NORESTARTAPPLICATIONS ' }
    $arguments = '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART {0}/LOG="{1}"' -f $extra, $logFile
    Write-Host "Running Windows setup step: $Step"
    $process = Start-Process -FilePath $File -ArgumentList $arguments -RedirectStandardOutput $outLog -RedirectStandardError $errLog -NoNewWindow -PassThru
    $null = $process.Handle
    if (-not $process.WaitForExit(180000)) {
        try { $process.Kill($true) } catch {}
        if (Test-Path -LiteralPath $logFile) {
            Write-Host "=== Tail of $logFile ==="
            Get-Content -LiteralPath $logFile -Tail 80 | Write-Host
        }
        throw "$Step timed out after 180 seconds."
    }
    $exitCode = $process.ExitCode
    if ($exitCode -ne 0) {
        if (Test-Path -LiteralPath $logFile) {
            Write-Host "=== Tail of $logFile ==="
            Get-Content -LiteralPath $logFile -Tail 80 | Write-Host
        }
        throw "$Step failed with code $exitCode."
    }
    Remove-Item -LiteralPath $outLog, $errLog -Force -ErrorAction SilentlyContinue
}

function Assert-ProdSpanInstalled {
    $registration = Get-ItemProperty -LiteralPath $key
    if ($registration.DisplayVersion -ne $version -or $registration.UninstallString.Trim('"') -ne $uninstaller) {
        throw 'Windows did not register the expected per-user version and uninstaller.'
    }
    $shell = New-Object -ComObject WScript.Shell
    foreach ($shortcut in $shortcuts) {
        if (-not (Test-Path -LiteralPath $shortcut) -or $shell.CreateShortcut($shortcut).TargetPath -ne $exe) {
            throw "Missing or incorrect shortcut: $shortcut"
        }
    }
    foreach ($file in 'ProdSpan.exe', 'resources\app.asar') {
        $expected = (Get-FileHash -LiteralPath "$desktop\dist\ProdSpan-win32-x64\$file").Hash
        if ((Get-FileHash -LiteralPath "$appDir\$file").Hash -ne $expected) {
            throw "Installed $file differs from the tested package."
        }
    }
    foreach ($file in 'ProdSpan-LICENSE.txt', 'ProdSpan-NOTICE.txt', 'Inter-LICENSE.txt', 'LICENSE', 'LICENSES.chromium.html') {
        if ((Get-Item -LiteralPath "$appDir\$file").Length -eq 0) { throw "Missing $file." }
    }
}

function Test-ProdSpanLaunch([string] $LaunchPhase, [string] $TargetProfileDir) {
    Write-Host "Running installed app launch test: $LaunchPhase"
    $outLog = Join-Path $env:TEMP ("prodspan-launch-$LaunchPhase-" + [guid]::NewGuid() + ".out.log")
    $errLog = Join-Path $env:TEMP ("prodspan-launch-$LaunchPhase-" + [guid]::NewGuid() + ".err.log")
    $argString = '"{0}" "{1}" "{2}" "{3}"' -f "$PSScriptRoot\installed-smoke.mjs", $exe, $TargetProfileDir, $LaunchPhase
    # Redirect stdio to files so neither node nor ProdSpan subprocesses can
    # inherit the CI runner's stdout/stderr pipe handles on Windows.
    $process = Start-Process -FilePath 'node' -ArgumentList $argString -RedirectStandardOutput $outLog -RedirectStandardError $errLog -NoNewWindow -PassThru
    $null = $process.Handle
    try {
        if (-not $process.WaitForExit(240000)) {
            try { $process.Kill($true) } catch {}
            Get-Process -Name 'ProdSpan' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
            throw "Installed app launch test '$LaunchPhase' timed out after 240 seconds."
        }
        $exitCode = $process.ExitCode
        if ($exitCode -ne 0) {
            throw "Installed app failed the $LaunchPhase launch test (exit $exitCode)."
        }
    } finally {
        if (Test-Path -LiteralPath $outLog) { Get-Content -LiteralPath $outLog | Write-Host }
        if (Test-Path -LiteralPath $errLog) { Get-Content -LiteralPath $errLog | Write-Host }
        Remove-Item -LiteralPath $outLog, $errLog -Force -ErrorAction SilentlyContinue
    }
}

function Assert-ProdSpanUninstalled([string] $TargetProfileDir) {
    $expectedGone = @($key, $exe, $uninstaller, "$appDir\resources\app.asar") + $shortcuts
    # Inno Setup's unins000.exe spawns a temp helper to delete itself after the
    # main uninstaller process exits, so allow a brief settle window.
    $deadline = (Get-Date).AddSeconds(15)
    while ((Get-Date) -lt $deadline) {
        $remaining = @($expectedGone | Where-Object { Test-Path -LiteralPath $_ })
        if ($remaining.Count -eq 0) { break }
        Start-Sleep -Milliseconds 250
    }
    foreach ($path in $expectedGone) {
        if (Test-Path -LiteralPath $path) { throw "Uninstall left an item behind: $path" }
    }
    if (-not (Test-Path -LiteralPath "$TargetProfileDir\workspace\postgres\PG_VERSION")) {
        throw 'The uninstaller removed local projects.'
    }
}

$activeProfile = if ($ProfileDir) { $ProfileDir } else { Join-Path $env:TEMP ("prodspan-installed-" + [guid]::NewGuid()) }
if ($Phase -eq 'all') {
    try {
        Assert-CleanWindowsAccount
        Invoke-ProdSpanSetup $setup 'install'
        Assert-ProdSpanInstalled
        Test-ProdSpanLaunch 'first' $activeProfile
        Invoke-ProdSpanSetup $setup 'reinstall'
        Assert-ProdSpanInstalled
        Test-ProdSpanLaunch 'reopen' $activeProfile
        Invoke-ProdSpanSetup $uninstaller 'uninstall'
        Assert-ProdSpanUninstalled $activeProfile
    } finally {
        Get-Process -Name 'ProdSpan' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
        if (Test-Path -LiteralPath $activeProfile) { Remove-Item -LiteralPath $activeProfile -Recurse -Force -ErrorAction SilentlyContinue }
    }
    Write-Host 'Verified per-user install, both shortcuts, offline edits, persistence across reinstall and removal.'
} elseif ($Phase -eq 'install') {
    Assert-CleanWindowsAccount
    Invoke-ProdSpanSetup $setup 'install'
    Assert-ProdSpanInstalled
    Write-Host 'Verified per-user Windows install and shortcuts.'
} elseif ($Phase -eq 'first') {
    Test-ProdSpanLaunch 'first' $activeProfile
    Write-Host 'Verified first offline launch of installed Windows app.'
} elseif ($Phase -eq 'reinstall') {
    Invoke-ProdSpanSetup $setup 'reinstall'
    Assert-ProdSpanInstalled
    Write-Host 'Verified Windows reinstall over existing installation.'
} elseif ($Phase -eq 'reopen') {
    Test-ProdSpanLaunch 'reopen' $activeProfile
    Write-Host 'Verified reopen and persistence after Windows reinstall.'
} elseif ($Phase -eq 'uninstall') {
    try {
        Invoke-ProdSpanSetup $uninstaller 'uninstall'
        Assert-ProdSpanUninstalled $activeProfile
    } finally {
        Get-Process -Name 'ProdSpan' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
        if (Test-Path -LiteralPath $activeProfile) { Remove-Item -LiteralPath $activeProfile -Recurse -Force -ErrorAction SilentlyContinue }
    }
    Write-Host 'Verified Windows uninstall and preserved local profile.'
}
