@echo off
setlocal
title Oyudent - Local translator setup
if not "%~2"=="" goto :usage
set "OY_SIZE="
if /i "%~1"=="8b" set "OY_SIZE=8b"
if /i "%~1"=="4b" set "OY_SIZE=4b"
if not "%~1"=="" if not defined OY_SIZE goto :usage
if not exist "%~dp0Find-Node.cmd" (
 echo Extract the entire ZIP first. Open Setup-Translator.cmd from the extracted folder.
 pause
 exit /b 1
)
call "%~dp0Find-Node.cmd"
if errorlevel 1 goto :no_node
if not defined OY_NODE goto :no_node
if not defined OY_SIZE echo Automatic setup selects Qwen3 8B at 11 GiB VRAM or above, otherwise 4B.
echo First download requires internet and about 7 GB free for 8B or 4 GB for 4B.
echo Existing models are kept. You can switch with Setup-Translator.cmd 4b or Setup-Translator.cmd 8b.
"%OY_NODE%" "%~dp0translator.mjs" --install %OY_SIZE%
if errorlevel 1 goto :failed
echo.
echo Setup complete. Close and restart the product agent to load the translator.
echo You can then translate product descriptions on this PC.
pause
exit /b 0
:usage
echo Usage: Setup-Translator.cmd [4b or 8b]
echo Omit the size to select automatically.
exit /b 1
:no_node
echo Node.js 22 or newer is required. Check Find-Node.cmd.
:failed
echo Setup did not finish. Check the message above and run setup again.
pause
exit /b 1
