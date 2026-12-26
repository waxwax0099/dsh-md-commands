@echo off
setlocal EnableExtensions
chcp 65001 >nul

rem Install dsh-md-commands into a DSH profile as a linked plugin bundle.
rem Usage: install.bat [profile-name]   (default: web)

set "PROFILE=%~1"
if not defined PROFILE set "PROFILE=web"

set "SCRIPT_DIR=%~dp0"
set "PLUGIN_DIR=%SCRIPT_DIR%dsh-md-commands"

if not exist "%PLUGIN_DIR%\package.json" (
  echo [ERROR] Plugin package not found: "%PLUGIN_DIR%\package.json"
  goto :fail
)

set "DSH_HOME_DIR=%DSH_HOME%"
if not defined DSH_HOME_DIR set "DSH_HOME_DIR=%USERPROFILE%\.dsh"
set "PROFILE_DIR=%DSH_HOME_DIR%\profiles\%PROFILE%"

set "DSH_CMD="
if exist "%APPDATA%\npm\dsh.cmd" set "DSH_CMD=%APPDATA%\npm\dsh.cmd"
if not defined DSH_CMD for /f "delims=" %%I in ('where dsh.cmd 2^>nul') do if not defined DSH_CMD set "DSH_CMD=%%I"
if not defined DSH_CMD (
  echo [ERROR] dsh command was not found. Install DeepSeek Harness first.
  goto :fail
)

where node.exe >nul 2>&1
if errorlevel 1 (
  echo [ERROR] node command was not found. Install Node.js first.
  goto :fail
)

set "PLUGIN_NAME="
for /f "delims=" %%N in ('node -e "console.log(require(process.argv[1]).name)" "%PLUGIN_DIR%\package.json"') do set "PLUGIN_NAME=%%N"
if not defined PLUGIN_NAME (
  echo [ERROR] Could not read the plugin package name from package.json.
  goto :fail
)

set "PLUGIN_DIR_FWD=%PLUGIN_DIR:\=/%"

echo Installing "%PLUGIN_NAME%" into DSH profile "%PROFILE%" ...
call "%DSH_CMD%" plugin --profile "%PROFILE%" add "link:%PLUGIN_DIR_FWD%"
if errorlevel 1 (
  echo [ERROR] dsh plugin add failed.
  goto :fail
)

if not exist "%PROFILE_DIR%\package.json" (
  echo [ERROR] Profile package.json was not created: "%PROFILE_DIR%\package.json"
  goto :fail
)

node -e "const fs=require('fs');const p=process.argv[1];const n=process.argv[2];const j=JSON.parse(fs.readFileSync(p,'utf8'));j.dsh=j.dsh||{};j.dsh.profile=j.dsh.profile||{};const b=Array.isArray(j.dsh.profile.bundles)?j.dsh.profile.bundles:[];if(!b.includes(n)){const i=b.indexOf('@deepseek-ai/dsh-base');b.splice(i>=0?i+1:b.length,0,n);j.dsh.profile.bundles=b;fs.writeFileSync(p,JSON.stringify(j,null,2)+'\n');console.log('Registered bundle: '+n);}else{console.log('Bundle already registered: '+n);}" "%PROFILE_DIR%\package.json" "%PLUGIN_NAME%"
if errorlevel 1 (
  echo [ERROR] Could not register the plugin bundle in "%PROFILE_DIR%\package.json".
  goto :fail
)

set "PLUGIN_NAME_PATH=%PLUGIN_NAME:/=\%"
if not exist "%PROFILE_DIR%\node_modules\%PLUGIN_NAME_PATH%\package.json" (
  echo [ERROR] Install finished but the linked package is missing from node_modules.
  goto :fail
)

echo.
echo Installed "%PLUGIN_NAME%" into DSH profile "%PROFILE%".
echo   Profile: %PROFILE_DIR%
echo   Plugin : %PLUGIN_DIR%
echo.
echo Refresh the DSH Web UI page. If the plugin is not visible, restart the profile.
set "EXIT_CODE=0"
goto :done

:fail
set "EXIT_CODE=1"

:done
if "%~1"=="" pause
exit /b %EXIT_CODE%
