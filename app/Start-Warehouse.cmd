@echo off
setlocal
title Warehouse - local agent
cd /d "%~dp0"
if not exist "%~dp0Find-Node.cmd" goto zip
if not exist "%~dp0warehouse.mjs" goto zip
call "%~dp0Find-Node.cmd"
if errorlevel 1 goto failed
"%OY_NODE%" "%~dp0warehouse.mjs" --open
if errorlevel 1 goto failed
exit /b 0
:zip
echo Windows opened one file without the rest of the app.
echo Right-click the ZIP in Downloads, choose Extract All, then open
echo Start-Warehouse.cmd from the extracted folder next to Find-Node.cmd.
echo Or use the single-file Oyudent-Warehouse-Agent-v2.exe.
:failed
pause
exit /b 1
