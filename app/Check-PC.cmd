@echo off
setlocal
cd /d "%~dp0"
if not exist "%~dp0Find-Node.cmd" (
 echo Extract the entire ZIP before running Check-PC.cmd.
 goto done
)
call "%~dp0Find-Node.cmd"
if errorlevel 1 goto done
"%OY_NODE%" "%~dp0gpu.mjs"
:done
pause
