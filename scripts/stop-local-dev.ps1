# 只停止本项目的后端(node dist/main.js)与前端(vite)进程，不影响其他程序，也不停止数据库容器
$root = (Split-Path -Parent $PSScriptRoot).ToLower()
foreach ($port in @(3000, 5173)) {
  $conns = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
  foreach ($conn in $conns) {
    $pidValue = $conn.OwningProcess
    $proc = Get-CimInstance Win32_Process -Filter "ProcessId=$pidValue" -ErrorAction SilentlyContinue
    if (-not $proc) { continue }
    $cmd = "$($proc.CommandLine)".ToLower()
    $isOurs = ($cmd -like '*dist/main.js*') -or ($cmd -like '*vite*' -and $cmd -like "*$root*") -or ($cmd -like "*$root*main.js*")
    if ($isOurs) {
      Write-Host "停止端口 $port 的进程 PID=$pidValue ($($proc.Name))"
      Stop-Process -Id $pidValue -Force -ErrorAction SilentlyContinue
    } else {
      Write-Host "端口 $port 被非本项目进程占用（未处理）：PID=$pidValue $($proc.CommandLine)"
    }
  }
}
Write-Host '完成。数据库容器 mingxi-postgres-dev 保持运行（如需停止：docker stop mingxi-postgres-dev）。'
