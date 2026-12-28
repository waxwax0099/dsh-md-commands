@echo off
rem === FILE MUST STAY GBK/ANSI(936) ENCODED + CRLF. DO NOT SAVE AS UTF-8 ===
setlocal EnableExtensions
title dsh-md-commands npm 发布

rem ─── 说明 ───
rem  由 publish.bat（cmd /k 启动器）拉起：无论成功、失败还是脚本异常，
rem  窗口都不会自动关闭，结束后停在命令行提示符，读完结果直接关窗即可。
rem  每次发布结果同时追加写入同目录 publish-log.txt。

cd /d "%~dp0"
set "LOG=%~dp0publish-log.txt"

set "REGISTRY=https://registry.npmjs.org/"
set "DRYRUN="
if /i "%~1"=="--dry-run" set "DRYRUN=--dry-run"

echo ==============================================
echo   dsh-md-commands 一键发布
echo   目标源: %REGISTRY%
if defined DRYRUN echo   模式  : 预演 --dry-run，不会真正发布
echo ==============================================
echo.

rem ── 1/5 node 可用性 ──
where node >nul 2>&1
if errorlevel 1 (
    echo [错误] 未找到 node。请确认 Node.js 已安装并在 PATH 中。
    exit /b 1
)

rem ── 2/5 包身份校验 ──
if not exist "package.json" (
    echo [错误] 本脚本必须与插件 package.json 同级放置，
    echo        即放在 dsh-md-commands 子目录内，而不是仓库外层目录。
    exit /b 1
)
set "PKG_NAME="
set "PKG_VER="
for /f "usebackq delims=" %%v in (`node -e "console.log(require('./package.json').name)"`) do set "PKG_NAME=%%v"
for /f "usebackq delims=" %%v in (`node -e "console.log(require('./package.json').version)"`) do set "PKG_VER=%%v"
if /i not "%PKG_NAME%"=="dsh-md-commands" (
    echo [错误] 当前目录的包是 %PKG_NAME%，不是 dsh-md-commands。
    exit /b 1
)

rem ── 3/5 private 标记检查 ──
set "IS_PRIVATE="
for /f "usebackq delims=" %%v in (`node -e "console.log(require('./package.json').private === true)"`) do set "IS_PRIVATE=%%v"
if /i "%IS_PRIVATE%"=="true" (
    echo [错误] package.json 含 private:true，npm 会拒绝发布。
    exit /b 1
)

rem ── 4/5 官方源登录检查 ──
set "NPM_USER="
for /f "usebackq delims=" %%v in (`npm whoami --registry %REGISTRY% 2^>nul`) do set "NPM_USER=%%v"
if defined NPM_USER (
    echo [检查通过] 官方源已登录: %NPM_USER%
) else (
    if defined DRYRUN (
        echo [提示] 未登录官方源，预演模式继续。
    ) else (
        echo [错误] 未登录 npm 官方源。请先执行:
        echo     npm login --registry=%REGISTRY%
        exit /b 1
    )
)

rem ── 5/5 确认并发布 ──
echo.
echo ------------------------------------------------
echo   即将发布: %PKG_NAME%@%PKG_VER% %DRYRUN%
echo   目标源  : %REGISTRY%
echo   提示    : 若 npm 要求认证，按它的提示按回车打开浏览器完成
echo             FIDO2 认证；认证后同一进程会自动继续发布，请耐心等待。
echo ------------------------------------------------
echo 按任意键开始，或直接关闭本窗口取消...
pause >nul

echo.
>>"%LOG%" echo [%date% %time%] === start %PKG_NAME%@%PKG_VER% %DRYRUN% ===
npm publish --registry=%REGISTRY% %DRYRUN%
set "EC=%errorlevel%"
>>"%LOG%" echo [%date% %time%] npm publish exit=%EC%
echo.
echo npm 退出码: %EC%  ^(已写入 publish-log.txt^)
if "%EC%"=="0" goto :ok

echo ----------------------------------------------
echo [失败] 发布未完成，退出码 %EC%。常见原因:
echo   1. EOTP/浏览器认证中断 —— 重跑 publish.bat 再走一遍认证。
echo   2. E409 版本已存在 —— 先在 package.json 里升级 version。
echo   3. 网络超时 —— 官方源在国内可能需要代理。
echo   4. ENEEDAUTH —— 登录失效，重新 npm login --registry=%REGISTRY%
exit /b %EC%

:ok
if defined DRYRUN (
    echo [预演完成] 未真正发布。确认无误后再正式发布。
) else (
    echo ==============================================
    echo   [成功] %PKG_NAME%@%PKG_VER% 已发布到 npm 官方源！
    echo ==============================================
    echo   验证: https://registry.npmjs.org/%PKG_NAME%
    echo   页面: https://www.npmjs.com/package/%PKG_NAME%
)
exit /b 0
