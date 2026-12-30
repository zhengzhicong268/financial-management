# 可选工具：把每日自动备份注册为 Windows 计划任务（需要用户自己手动运行本脚本才会注册，不会自动执行）。
# 用法（在项目根目录 PowerShell 中运行）：
#   powershell -ExecutionPolicy Bypass -File .\scripts\register-daily-backup.ps1 -Time "03:00"
# 卸载任务：Unregister-ScheduledTask -TaskName "MingxiDailyBackup" -Confirm:$false
param(
  [string]$Time = "03:00",
  [string]$TaskName = "MingxiDailyBackup",
  [string]$BackupDir = ""
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$nodeCmd = (Get-Command node -ErrorAction Stop).Source
$scriptPath = Join-Path $root 'scripts\backup-local.mjs'
if ($Time -notmatch '^\d{2}:\d{2}$') { throw 'Time 格式须为 HH:mm（24 小时制），例如 03:00' }

$argList = "`"$scriptPath`""
if ($BackupDir) { $argList += " --out `"$BackupDir`"" }

$action = New-ScheduledTaskAction -Execute $nodeCmd -Argument $argList -WorkingDirectory $root
$trigger = New-ScheduledTaskTrigger -Daily -At $Time
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Description '明晰财务每日自动备份 PostgreSQL 与原始发票附件' -Force | Out-Null
Write-Host "已注册 Windows 每日备份计划任务：$TaskName（每天 $Time 运行）" -ForegroundColor Green
Write-Host "手动试跑一次：Start-ScheduledTask -TaskName '$TaskName'"
Write-Host "卸载任务：Unregister-ScheduledTask -TaskName '$TaskName' -Confirm:`$false"
