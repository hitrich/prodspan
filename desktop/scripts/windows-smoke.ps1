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
    $arguments = '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /LOG="{0}\prodspan-{1}.log"' -f $env:TEMP, $Step
    $process = Start-Process -FilePath $File -ArgumentList $arguments -PassThru -Wait
    if ($process.ExitCode -ne 0) { throw "$Step failed with code $($process.ExitCode)." }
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
}

Invoke-ProdSpanSetup $setup 'install'
Assert-ProdSpanInstalled
# Exercise the installed, fused executable with a separate user profile.
$profileDir = Join-Path $env:TEMP ("prodspan-installed-" + [guid]::NewGuid())
$app = Start-Process -FilePath $exe -ArgumentList ('--user-data-dir="{0}"' -f $profileDir) -PassThru
try {
    $deadline = [DateTime]::UtcNow.AddSeconds(45)
    do {
        Start-Sleep -Milliseconds 250
        $app.Refresh()
        if ($app.HasExited) { throw "The installed app exited with code $($app.ExitCode)." }
    } while ($app.MainWindowTitle -ne 'ProdSpan' -and [DateTime]::UtcNow -lt $deadline)
    if ($app.MainWindowTitle -ne 'ProdSpan') { throw 'The installed app did not open its welcome window.' }
} finally {
    if (-not $app.HasExited) {
        [void] $app.CloseMainWindow()
        if (-not $app.WaitForExit(15000)) { throw 'The installed app did not close normally.' }
    }
}

Invoke-ProdSpanSetup $setup 'reinstall'
Assert-ProdSpanInstalled
Invoke-ProdSpanSetup $uninstaller 'uninstall'
foreach ($path in (@($key, $exe, $uninstaller, "$appDir\resources\app.asar") + $shortcuts)) {
    if (Test-Path -LiteralPath $path) { throw "Uninstall left an item behind: $path" }
}
Write-Host 'Verified per-user install, both shortcuts, app launch, reinstall and removal.'
