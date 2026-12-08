@echo off
chcp 65001 >nul
rem 一键启动桌面版开发环境：vite（端口 3000）+ Electron。
rem 双击本文件即可；Ctrl+C 结束。
setlocal
set "REPO=%~dp0.."
set "RT=%REPO%\.runtime"
set "PATH=%RT%\node;%PATH%"
set "npm_config_cache=%RT%\npm-cache"
set "npm_config_prefix=%RT%\npm-global"
set "ELECTRON_CACHE=%RT%\electron-cache"
set "ELECTRON_BUILDER_CACHE=%RT%\electron-builder-cache"
set "PLAYWRIGHT_BROWSERS_PATH=%RT%\playwright"
set "ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/"
rem 宿主/扩展可能设了这个，它会让 electron.exe 只当 node 用，启动时必然崩溃
set "ELECTRON_RUN_AS_NODE="
cd /d "%REPO%"

if not exist "node_modules\electron\dist\electron.exe" (
    echo [x] 依赖未安装或 electron 缺失，先双击 tools\install.cmd
    exit /b 1
)

echo 启动中……（先等 vite 起在 http://localhost:3000，然后 Electron 窗口出现）
call npm run dev:electron
endlocal
