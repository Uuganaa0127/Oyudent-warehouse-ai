@echo off
set "OY_NODE="
cd /d "%~dp0"
if exist "%ProgramFiles%\nodejs\node.exe" call :use "%ProgramFiles%\nodejs\node.exe"
if defined OY_NODE exit /b 0
for /f "delims=" %%N in ('where.exe node.exe 2^>nul') do if not defined OY_NODE call :use "%%N"
if defined OY_NODE exit /b 0
if exist "%~dp0runtime\node-v24.24.0.exe" goto verify
echo Preparing a local copy of Node.js 24 for this app from nodejs.org.
if not exist "%~dp0runtime" mkdir "%~dp0runtime"
"%SystemRoot%\System32\curl.exe" -q --proto "=https" --proto-redir "=https" --fail --location --retry 2 --output "%~dp0runtime\node-v24.24.0.part" "https://nodejs.org/dist/v24.24.0/win-x64/node.exe"
if errorlevel 1 goto missing
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -Command "$ErrorActionPreference='Stop'; if ((Get-FileHash -Algorithm SHA256 -LiteralPath '.\runtime\node-v24.24.0.part').Hash -ne '48d1892809ac34d21aed7b21b3fbf6d6a4273b34a6637215e02f2d8fcefcb38e') { exit 1 }; Move-Item -LiteralPath '.\runtime\node-v24.24.0.part' -Destination '.\runtime\node-v24.24.0.exe'"
if errorlevel 1 goto invalid
:verify
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -Command "if ((Get-FileHash -Algorithm SHA256 -LiteralPath '.\runtime\node-v24.24.0.exe').Hash -ne '48d1892809ac34d21aed7b21b3fbf6d6a4273b34a6637215e02f2d8fcefcb38e') { exit 1 }"
if errorlevel 1 goto invalid
call :use "%~dp0runtime\node-v24.24.0.exe"
if defined OY_NODE exit /b 0
goto missing
:invalid
echo The Node.js download did not pass verification. It was not started.
:missing
echo No suitable Node.js runtime found. Install Node.js 24 from https://nodejs.org/ and reopen this file.
exit /b 1
:use
"%~1" --input-type=module -e "if(typeof import.meta.main!=='boolean')process.exit(1)" >nul 2>nul
if not errorlevel 1 set "OY_NODE=%~1"
exit /b 0
