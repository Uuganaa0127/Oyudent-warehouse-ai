@echo off
setlocal
title Oyudent Warehouse - Connect GitHub
echo This optional step lets Warehouse read or back up learning on a trusted PC.
echo The GitHub account needs access to the private data repository.
echo Sign in only on the official GitHub website. Do not paste a token here.
echo.
cd /d "%SystemRoot%\System32"
set "GH=%ProgramFiles%\GitHub CLI\gh.exe"
if exist "%GH%" goto ready
set "GH=%LOCALAPPDATA%\Programs\GitHub CLI\gh.exe"
if exist "%GH%" goto ready
where.exe gh.exe >nul 2>nul
if errorlevel 1 goto install
set "GH=gh.exe"
goto ready
:install
echo GitHub CLI is missing. You can install it from https://cli.github.com/
where.exe winget.exe >nul 2>nul
if errorlevel 1 goto finish
choice /M "Install the official GitHub CLI with WinGet now"
if errorlevel 2 goto finish
winget.exe install --id GitHub.cli --exact --source winget
if errorlevel 1 goto finish
set "GH=%ProgramFiles%\GitHub CLI\gh.exe"
if exist "%GH%" goto ready
echo Reopen this helper once installation is complete.
goto finish
:ready
"%GH%" auth status --hostname github.com >nul 2>nul
if not errorlevel 1 goto verify
"%GH%" auth login --hostname github.com --web
if errorlevel 1 goto finish
:verify
"%GH%" api --hostname github.com repos/Uuganaa0127/Oyudent-warehouse-ai-data --jq "select(.private == true and .id == 1504602876 and .fork == false and .default_branch == \"main\") | .full_name" | findstr.exe /L /X /C:"Uuganaa0127/Oyudent-warehouse-ai-data" >nul
if errorlevel 1 (
 echo No matching private backup found. Check your GitHub account and access.
 goto finish
)
echo Connected. Restart Warehouse and open Learning - Transfer - Get from GitHub.
:finish
pause
endlocal

