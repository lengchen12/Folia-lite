# folia-lite 项目自带运行时（相当于 Python 的 .venv）
#
# 用法（PowerShell，注意前面的点，表示在当前会话生效）：
#     . .\tools\env.ps1
#
# 之后 node / npm / npx 都指向 .runtime\node，缓存与 Electron 下载都落在 .runtime 下，
# 不会往 C 盘写东西。删掉 .runtime 目录即可回到"未安装环境"的状态。

$repo = Split-Path -Parent $PSScriptRoot
$runtime = Join-Path $repo '.runtime'
$nodeDir = Join-Path $runtime 'node'

if (-not (Test-Path (Join-Path $nodeDir 'node.exe'))) {
    Write-Error "找不到 $nodeDir\node.exe。先运行 tools\install.cmd 安装运行时。"
    return
}

$env:PATH = "$nodeDir;$env:PATH"

# 有些宿主环境（VS Code 扩展、CI runner、agent 运行时）会设置这个变量，
# 它会让 electron.exe 变成"只当 node 用"，表现为
#   TypeError: Cannot read properties of undefined (reading 'registerSchemesAsPrivileged')
# 启动桌面版前必须清掉。
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue

# 宿主环境还会带去 npm 的缓存与 store 设置（例如 npm_config_store_dir 是 pnpm 的习惯，
# npm 会为它打印 "Unknown env config" 警告）。全部让位给项目自己的值。
Remove-Item Env:npm_config_store_dir -ErrorAction SilentlyContinue
Remove-Item Env:npm_config_registry -ErrorAction SilentlyContinue

$env:npm_config_cache = Join-Path $runtime 'npm-cache'
$env:npm_config_prefix = Join-Path $runtime 'npm-global'
$env:ELECTRON_CACHE = Join-Path $runtime 'electron-cache'
$env:ELECTRON_BUILDER_CACHE = Join-Path $runtime 'electron-builder-cache'
$env:PLAYWRIGHT_BROWSERS_PATH = Join-Path $runtime 'playwright'
$env:ELECTRON_MIRROR = 'https://npmmirror.com/mirrors/electron/'

foreach ($d in 'npm-cache', 'npm-global', 'electron-cache', 'electron-builder-cache') {
    New-Item -ItemType Directory -Force -Path (Join-Path $runtime $d) | Out-Null
}

Write-Host "folia-lite 环境已激活：$(& node -v) / npm $(& npm -v)"
