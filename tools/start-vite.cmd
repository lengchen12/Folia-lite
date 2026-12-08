@echo off
chcp 65001 >nul
rem 只启动 vite 开发服务器（浏览器版），不起 Electron。
setlocal
set "REPO=%~dp0.."
set "RT=%REPO%\.runtime"
set "PATH=%RT%\node;%PATH%"
set "npm_config_cache=%RT%\npm-cache"
set "npm_config_prefix=%RT%\npm-global"
set "ELECTRON_RUN_AS_NODE="
cd /d "%REPO%"
call npm run dev
endlocal
