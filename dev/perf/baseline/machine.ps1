param()

# skills/perf-baseline/machine.ps1
# 性能基线预检要的机器信息，一次打印成一个 JSON 对象。
# 由 skills/perf-baseline/preflight.mjs 调用，不要直接跑。
#
# 这里只回答 Windows 自己知道、而 dev/perf/app 的 _setup.json 不记的那些：系统版本、显卡与驱动、
# 每块显卡当前的分辨率与刷新率、内存条、电源与电源方案、磁盘余量、当前负载、进程清单。
# CPU 型号 / 逻辑处理器 / 内存容量 / 显卡名由 dev/perf/win.ps1 -Action topology 回答
# （preflight.mjs 会调它），这样报出来的数与被测工装记进 _setup.json 的数是同一个来源、同一串字。
# 屏幕的真实模式从 gpu[] 里「报了分辨率的那个适配器」取：混合显卡的笔记本上屏幕挂在核显上，
# win.ps1 的 topology 认错了卡，会报出 "x @  Hz"。
#
# 负载要量得干净：先取两次进程 CPU 快照，中间采三次全机占用，再去做那些费时的 WMI 查询。
# 反过来先在进程表上花掉十几秒，量到的「空闲」里就全是本脚本自己。

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false } catch { }

function Write-Json([object]$value) {
    [Console]::Out.WriteLine(($value | ConvertTo-Json -Compress -Depth 8))
    [Console]::Out.Flush()
}

$logical = [Environment]::ProcessorCount

# ---------------------------------------------------------------------------------------------
# 负载：两次快照之间的每个进程占用，和这段时间里的全机占用
# ---------------------------------------------------------------------------------------------
function Get-CpuSnapshot {
    $map = @{}
    foreach ($process in (Get-Process -ErrorAction SilentlyContinue)) {
        $seconds = $null
        try { $seconds = $process.TotalProcessorTime.TotalSeconds } catch { continue }
        $map[[int]$process.Id] = [pscustomobject]@{
            cpuSeconds = $seconds
            wsMb = [math]::Round($process.WorkingSet64 / 1MB, 1)
        }
    }
    return $map
}

$snapshotA = Get-CpuSnapshot
$clock = [Diagnostics.Stopwatch]::StartNew()
$cpuSamples = @()
for ($index = 0; $index -lt 3; $index++) {
    $total = $null
    try { $total = Get-CimInstance Win32_PerfFormattedData_PerfOS_Processor -Filter "Name='_Total'" -ErrorAction Stop } catch { $total = $null }
    if ($total) { $cpuSamples += [double]$total.PercentProcessorTime }
    if ($index -lt 2) { Start-Sleep -Milliseconds 750 }
}
$clock.Stop()
$snapshotB = Get-CpuSnapshot
$elapsedSeconds = [Math]::Max($clock.Elapsed.TotalSeconds, 0.001)

$cpuPercent = $null
if ($cpuSamples.Count -gt 0) { $cpuPercent = [math]::Round(($cpuSamples | Measure-Object -Average).Average, 1) }

# 每个进程占「全部处理器」的百分比，与上面那个数是同一个口径（Task Manager 的 CPU 列也是这个口径）。
$cpuByPid = @{}
foreach ($processId in $snapshotB.Keys) {
    $before = $snapshotA[$processId]
    if (-not $before) { continue }
    $delta = [double]$snapshotB[$processId].cpuSeconds - [double]$before.cpuSeconds
    if ($delta -lt 0) { $delta = 0 }
    $cpuByPid[$processId] = [math]::Round($delta / $elapsedSeconds * 100 / $logical, 1)
}

# ---------------------------------------------------------------------------------------------
# 系统
# ---------------------------------------------------------------------------------------------
$os = Get-CimInstance Win32_OperatingSystem
$system = Get-CimInstance Win32_ComputerSystem

$osInfo = [pscustomobject]@{
    caption = [string]$os.Caption
    version = [string]$os.Version
    build = [string]$os.BuildNumber
    arch = [string]$os.OSArchitecture
    locale = (Get-Culture).Name
}

# ---------------------------------------------------------------------------------------------
# 显卡：名字、驱动版本、当前分辨率与刷新率。AdapterRAM 是驱动报的 32 位字段，显存大于 4 GB 时
# 会回绕成负数或错值，所以只在它看起来合理时才给，并标成「驱动报的」。
# ---------------------------------------------------------------------------------------------
$gpus = @(Get-CimInstance Win32_VideoController | ForEach-Object {
    $resolution = $null
    if ($_.CurrentHorizontalResolution) { $resolution = "$($_.CurrentHorizontalResolution)x$($_.CurrentVerticalResolution)" }
    $refreshHz = $null
    if ($_.CurrentRefreshRate) { $refreshHz = [int]$_.CurrentRefreshRate }
    $driverDate = $null
    if ($_.DriverDate) { $driverDate = ([datetime]$_.DriverDate).ToString('yyyy-MM-dd') }
    $vramMb = $null
    if ($_.AdapterRAM -gt 0 -and $_.AdapterRAM -lt 34359738368) { $vramMb = [math]::Round($_.AdapterRAM / 1MB) }
    [pscustomobject]@{
        name = [string]$_.Name
        driverVersion = [string]$_.DriverVersion
        driverDate = $driverDate
        resolution = $resolution
        refreshHz = $refreshHz
        bitsPerPixel = $_.CurrentBitsPerPixel
        vramMbFromDriver = $vramMb
        status = [string]$_.Status
    }
})

# ---------------------------------------------------------------------------------------------
# 内存条：容量、标称与当前频率（标称与当前不一致说明没跑在 XMP/EXPO 上，也值得记一笔）。
# ---------------------------------------------------------------------------------------------
$modules = @(Get-CimInstance Win32_PhysicalMemory | ForEach-Object {
    $part = $null
    if ($_.PartNumber) { $part = $_.PartNumber.Trim() }
    [pscustomobject]@{
        capacityGb = [math]::Round($_.Capacity / 1GB, 0)
        speedMhz = $_.Speed
        configuredMhz = $_.ConfiguredClockSpeed
        manufacturer = [string]$_.Manufacturer
        partNumber = $part
    }
})

$memory = [pscustomobject]@{
    totalGb = [math]::Round($system.TotalPhysicalMemory / 1GB, 1)
    modules = $modules
}

# ---------------------------------------------------------------------------------------------
# 电源：是否接着电源，以及当前电源方案（高性能 / 卓越性能才适合量基线）。
# 没有电池的台式机按「接着电源」算。
# ---------------------------------------------------------------------------------------------
$battery = @()
try { $battery = @(Get-CimInstance Win32_Battery -ErrorAction Stop) } catch { $battery = @() }

$onAc = $true
$batteryPercent = $null
if ($battery.Count -gt 0) {
    $onAc = (@($battery | Where-Object { $_.BatteryStatus -eq 2 }).Count -gt 0)
    $levels = @($battery | Where-Object { $null -ne $_.EstimatedChargeRemaining } | ForEach-Object { [int]$_.EstimatedChargeRemaining })
    if ($levels.Count -gt 0) { $batteryPercent = ($levels | Measure-Object -Minimum).Minimum }
}

$scheme = $null
try {
    $schemeText = (powercfg /getactivescheme 2>$null | Out-String).Trim()
    if ($schemeText -match '([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})\s*\(([^)]*)\)') {
        $scheme = [pscustomobject]@{ guid = $Matches[1]; name = $Matches[2] }
    }
} catch { $scheme = $null }

$power = [pscustomobject]@{
    onAc = $onAc
    batteryPercent = $batteryPercent
    activeScheme = $scheme
}

# ---------------------------------------------------------------------------------------------
# 磁盘：每块固定盘的余量。一次基线在 dev/perf/.build/app/ 下要 ~400 MB，曲库 248 MB。
# ---------------------------------------------------------------------------------------------
$drives = @(Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | ForEach-Object {
    $free = $null
    $size = $null
    if ($_.FreeSpace) { $free = [math]::Round($_.FreeSpace / 1GB, 1) }
    if ($_.Size) { $size = [math]::Round($_.Size / 1GB, 1) }
    [pscustomobject]@{ drive = [string]$_.DeviceID; freeGb = $free; totalGb = $size }
})

# 显示缩放：96 = 100%，120 = 125%，144 = 150%。换缩放会改变实际渲染像素，值得记下来。
$scalingPercent = $null
try {
    $appliedDpi = (Get-ItemProperty 'HKCU:\Control Panel\Desktop\WindowMetrics' -Name AppliedDPI -ErrorAction Stop).AppliedDPI
    if ($appliedDpi) { $scalingPercent = [math]::Round([double]$appliedDpi / 96 * 100) }
} catch { $scalingPercent = $null }

# ---------------------------------------------------------------------------------------------
# 进程清单：名字、父进程、命令行（用来认 dev server / 测试 / 别的测量进程）、占用、内存。
# ---------------------------------------------------------------------------------------------
$processes = @()
Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId, Name, CommandLine | ForEach-Object {
    $line = ''
    if ($_.CommandLine) { $line = [string]$_.CommandLine }
    if ($line.Length -gt 400) { $line = $line.Substring(0, 400) }
    $id = [int]$_.ProcessId
    $cpu = $null
    if ($cpuByPid.ContainsKey($id)) { $cpu = $cpuByPid[$id] }
    $ws = $null
    if ($snapshotB.ContainsKey($id)) { $ws = $snapshotB[$id].wsMb }
    $processes += [pscustomobject]@{
        pid = $id
        parentPid = [int]$_.ParentProcessId
        name = [string]$_.Name
        commandLine = $line
        cpuPercent = $cpu
        wsMb = $ws
    }
}

# 显卡 3D 引擎占用（所有进程合计）。有些系统没有这个 WMI 类，那就报 null，不猜。
$gpu3dPercent = $null
try {
    $engines = @(Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine -ErrorAction Stop |
        Where-Object { $_.Name -like '*engtype_3D*' })
    if ($engines.Count -gt 0) {
        $gpu3dPercent = [math]::Round((($engines | Measure-Object -Property UtilizationPercentage -Sum).Sum), 1)
    } else {
        $gpu3dPercent = 0
    }
} catch { $gpu3dPercent = $null }

Write-Json ([pscustomobject]@{
    collectedAt = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss zzz')
    os = $osInfo
    gpu = $gpus
    memory = $memory
    power = $power
    storage = $drives
    displayScalingPercent = $scalingPercent
    load = [pscustomobject]@{
        cpuPercent = $cpuPercent
        gpu3dPercent = $gpu3dPercent
        logicalProcessors = $logical
        sampledSeconds = [math]::Round($elapsedSeconds, 1)
        processes = $processes
    }
})
