#Requires -Version 7.0
# Run in a disposable Windows account after building the installer.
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
foreach ($path in (@($key, $appDir) + $shortcuts)) {
    if (Test-Path -LiteralPath $path) { throw "Use a clean Windows account. Already present: $path" }
}

function Invoke-ProdSpanSetup([string] $File, [string] $Step) {
    $logFile = '{0}\prodspan-{1}.log' -f $env:TEMP, $Step
    $outLog = '{0}\prodspan-{1}.out.log' -f $env:TEMP, $Step
    $errLog = '{0}\prodspan-{1}.err.log' -f $env:TEMP, $Step
    $arguments = '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /LOG="{0}"' -f $logFile
    Write-Host "Running Windows setup step: $Step"
    $process = Start-Process -FilePath $File -ArgumentList $arguments -RedirectStandardOutput $outLog -RedirectStandardError $errLog -NoNewWindow -PassThru
    if (-not $process.WaitForExit(180000)) {
        try { $process.Kill($true) } catch {}
        if (Test-Path -LiteralPath $logFile) {
            Write-Host "=== Tail of $logFile ==="
            Get-Content -LiteralPath $logFile -Tail 80 | Write-Host
        }
        throw "$Step timed out after 180 seconds."
    }
    $process.WaitForExit()
    if ($process.ExitCode -ne 0) {
        if (Test-Path -LiteralPath $logFile) {
            Write-Host "=== Tail of $logFile ==="
            Get-Content -LiteralPath $logFile -Tail 80 | Write-Host
        }
        throw "$Step failed with code $($process.ExitCode)."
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

function Test-ProdSpanLaunch([string] $Phase) {
    Write-Host "Running installed app launch test: $Phase"
    $outLog = Join-Path $env:TEMP ("prodspan-launch-$Phase-" + [guid]::NewGuid() + ".out.log")
    $errLog = Join-Path $env:TEMP ("prodspan-launch-$Phase-" + [guid]::NewGuid() + ".err.log")
    $argString = '"{0}" "{1}" "{2}" "{3}"' -f "$PSScriptRoot\installed-smoke.mjs", $exe, $profileDir, $Phase
    # Redirect stdio to files so neither node nor ProdSpan subprocesses can
    # inherit the CI runner's stdout/stderr pipe handles on Windows.
    $process = Start-Process -FilePath 'node' -ArgumentList $argString -RedirectStandardOutput $outLog -RedirectStandardError $errLog -NoNewWindow -PassThru
    try {
        if (-not $process.WaitForExit(240000)) {
            try { $process.Kill($true) } catch {}
            Get-Process -Name 'ProdSpan' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
            throw "Installed app launch test '$Phase' timed out after 240 seconds."
        }
        $process.WaitForExit()
        if ($process.ExitCode -ne 0) {
            throw "Installed app failed the $Phase launch test (exit $($process.ExitCode))."
        }
    } finally {
        if (Test-Path -LiteralPath $outLog) { Get-Content -LiteralPath $outLog | Write-Host }
        if (Test-Path -LiteralPath $errLog) { Get-Content -LiteralPath $errLog | Write-Host }
        Remove-Item -LiteralPath $outLog, $errLog -Force -ErrorAction SilentlyContinue
    }
}

$profileDir = Join-Path $env:TEMP ("prodspan-installed-" + [guid]::NewGuid())
try {
    Invoke-ProdSpanSetup $setup 'install'
    Assert-ProdSpanInstalled
    Test-ProdSpanLaunch 'first'
    Invoke-ProdSpanSetup $setup 'reinstall'
    Assert-ProdSpanInstalled
    Test-ProdSpanLaunch 'reopen'
    Invoke-ProdSpanSetup $uninstaller 'uninstall'
    foreach ($path in (@($key, $exe, $uninstaller, "$appDir\resources\app.asar") + $shortcuts)) {
        if (Test-Path -LiteralPath $path) { throw "Uninstall left an item behind: $path" }
    }
    if (-not (Test-Path -LiteralPath "$profileDir\workspace\postgres\PG_VERSION")) {
        throw 'The uninstaller removed local projects.'
    }
} finally {
    Get-Process -Name 'ProdSpan' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
    if (Test-Path -LiteralPath $profileDir) { Remove-Item -LiteralPath $profileDir -Recurse -Force -ErrorAction SilentlyContinue }
}
Write-Host 'Verified per-user install, both shortcuts, offline edits, persistence across reinstall and removal.'
