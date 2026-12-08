@echo off
chcp 65001 >nul
rem folia-lite 首次安装：下载依赖（含 Electron 二进制）。
rem 所有缓存都写进 .runtime\，不碰 C 盘。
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
set "ELECTRON_RUN_AS_NODE="
cd /d "%REPO%"

if not exist "%RT%\node\node.exe" (
    echo [x] 找不到 %RT%\node\node.exe
    echo     先把 Node 24 便携版解压到 .runtime\node\，见 docs\dev-environment.md
    exit /b 1
)

node -v
if errorlevel 1 exit /b 1

echo.
echo [1/2] 安装依赖（npm ci，可能需要几分钟）...
call npm ci --no-audit --no-fund
if errorlevel 1 (
    echo [x] 依赖安装失败，见上方输出
    exit /b 1
)

echo.
echo [2/2] 预热 Electron：npm ci 已经把 electron 二进制下载到 .runtime\electron-cache
node -e "console.log('electron 包版本:', require('./node_modules/electron/package.json').version)"
if exist "node_modules\electron\dist\electron.exe" (echo [ok] electron.exe 已就绪) else (echo [!] 没有 node_modules\electron\dist\electron.exe，试试重新运行本脚本)

echo.
echo 安装完成。双击 tools\start-dev.cmd 或者运行 npm run dev:electron 启动。
endlocal
