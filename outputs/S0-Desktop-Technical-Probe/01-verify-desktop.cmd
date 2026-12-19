@echo off
setlocal
cd /d "%~dp0"
echo Studio Core S0 - synthetic technical probe only
echo Checking Node and SQLite...
studio-s0-desktop-probe.exe --core-only
if errorlevel 1 goto failed
echo Checking window, tray, IPC and automatic exit (up to 45 seconds)...
powershell.exe -NoProfile -Command "$ErrorActionPreference='Stop'; $started=Get-Date; $watch=[Diagnostics.Stopwatch]::StartNew(); $p=Start-Process -FilePath (Join-Path (Get-Location) 'studio-s0-desktop-probe.exe') -ArgumentList '--probe-and-close' -PassThru -RedirectStandardOutput 'desktop-stdout.txt' -RedirectStandardError 'desktop-stderr.txt'; if(-not $p.WaitForExit(45000)){Stop-Process -Id $p.Id -ErrorAction SilentlyContinue; Write-Output 'FAIL: GUI timeout'; exit 1}; $watch.Stop(); Get-Content 'desktop-stderr.txt'; if($p.ExitCode -ne 0){Write-Output ('FAIL: GUI exit '+$p.ExitCode); exit 1}; if(-not (Test-Path 'probe-result.json')){Write-Output 'FAIL: missing IPC result'; exit 1}; if((Get-Item 'probe-result.json').LastWriteTime -lt $started){Write-Output 'FAIL: stale IPC result'; exit 1}; $result=Get-Content 'probe-result.json' -Raw | ConvertFrom-Json; if($result.sqlite -ne 'ok'){Write-Output 'FAIL: SQLite response'; exit 1}; Get-Content 'probe-result.json'; Write-Output ('PASS: GUI IPC and exit in '+$watch.ElapsedMilliseconds+' ms')"
if errorlevel 1 goto failed
pause
exit /b 0
:failed
echo Please retain desktop-stderr.txt and show the result to Codex.
pause
exit /b 1
