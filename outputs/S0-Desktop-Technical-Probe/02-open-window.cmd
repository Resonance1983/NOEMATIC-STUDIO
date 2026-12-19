@echo off
setlocal
cd /d "%~dp0"
echo Synthetic technical window. Close the window to end the test.
studio-s0-desktop-probe.exe
echo Exit code: %errorlevel%
pause
