#Requires -Version 7.0
[CmdletBinding()]
param([switch] $Bootstrap)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
if (-not $IsWindows) { throw 'Build the Windows installer on a Windows host.' }
$desktop = Split-Path -Parent $PSScriptRoot
$version = (Get-Content -Raw -LiteralPath "$desktop\package.json" | ConvertFrom-Json).version
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw 'Expected a numeric desktop release version.' }
foreach ($file in 'ProdSpan.exe', 'resources\app.asar') {
    if (-not (Test-Path -LiteralPath "$desktop\dist\ProdSpan-win32-x64\$file" -PathType Leaf)) {
        throw "Missing $file. Run npm run package:win -- x64 first."
    }
}

if ($Bootstrap) {
    # The GitHub Windows image does not include ISCC. Use the official release
    # in portable mode, confined to a fresh directory on the build machine.
    $tools = (New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid()))).FullName
    $setup = Join-Path $tools 'innosetup-6.7.4.exe'
    $url = 'https://github.com/jrsoftware/issrc/releases/download/is-6_7_4/innosetup-6.7.4.exe'
    $digest = 'a549929319f9120716677c685535ca4671e4b937b5fdc87e2585f32d8eb30e8c'
    Write-Host 'Downloading Inno Setup 6.7.4...'
    for ($attempt = 1; $attempt -le 3; $attempt++) {
        try {
            Invoke-WebRequest -Uri $url -OutFile $setup -TimeoutSec 120
            break
        } catch {
            if ($attempt -eq 3) { throw }
            Write-Warning "Inno Setup download attempt $attempt failed: $_"
            Start-Sleep -Seconds 3
        }
    }
    if ((Get-FileHash -LiteralPath $setup -Algorithm SHA256).Hash -ne $digest) {
        throw 'The compiler download failed the pinned SHA-256 check.'
    }
    Write-Host 'Extracting portable Inno Setup compiler...'
    $flags = '/PORTABLE=1 /CURRENTUSER /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /SP- /DIR="{0}\compiler"' -f $tools
    $setupOut = Join-Path $tools 'inno-setup.out.log'
    $setupErr = Join-Path $tools 'inno-setup.err.log'
    $process = Start-Process -FilePath $setup -ArgumentList $flags -RedirectStandardOutput $setupOut -RedirectStandardError $setupErr -NoNewWindow -PassThru
    if (-not $process.WaitForExit(120000)) {
        try { $process.Kill($true) } catch {}
        throw 'Inno Setup portable extraction timed out after 120 seconds.'
    }
    $process.WaitForExit()
    if ($process.ExitCode -ne 0) { throw "Compiler setup failed with code $($process.ExitCode)." }
    $compiler = Join-Path $tools 'compiler\ISCC.exe'
} else {
    $compiler = (Get-Command ISCC.exe -CommandType Application -ErrorAction Stop).Source
}

Write-Host "Compiling ProdSpan Windows installer v$version..."
$isccOut = Join-Path $env:TEMP ("prodspan-iscc-" + [guid]::NewGuid() + ".out.log")
$isccErr = Join-Path $env:TEMP ("prodspan-iscc-" + [guid]::NewGuid() + ".err.log")
$isccArgs = '/Qp "/DProductVersion={0}" "{1}\installer\windows.iss"' -f $version, $desktop
$iscc = Start-Process -FilePath $compiler -ArgumentList $isccArgs -RedirectStandardOutput $isccOut -RedirectStandardError $isccErr -NoNewWindow -PassThru
if (-not $iscc.WaitForExit(180000)) {
    try { $iscc.Kill($true) } catch {}
    if (Test-Path -LiteralPath $isccOut) { Get-Content -LiteralPath $isccOut | Write-Host }
    if (Test-Path -LiteralPath $isccErr) { Get-Content -LiteralPath $isccErr | Write-Host }
    throw 'Inno Setup compilation timed out after 180 seconds.'
}
$iscc.WaitForExit()
if (Test-Path -LiteralPath $isccOut) { Get-Content -LiteralPath $isccOut | Write-Host }
if (Test-Path -LiteralPath $isccErr) { Get-Content -LiteralPath $isccErr | Write-Host }
if ($iscc.ExitCode -ne 0) { throw "Inno Setup compilation failed with code $($iscc.ExitCode)." }
Remove-Item -LiteralPath $isccOut, $isccErr -Force -ErrorAction SilentlyContinue
Get-FileHash -Algorithm SHA256 -LiteralPath "$desktop\dist\ProdSpan-Windows-x64-Setup.exe"
