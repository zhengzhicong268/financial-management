# 明晰财务：本地一键启动 PostgreSQL(Docker) + 后端 API(3000) + 前端(5173)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$serverDir = Join-Path $root 'server'
$dockerCandidates = @('E:\Docker\Docker\resources\bin', (Join-Path $env:ProgramFiles 'Docker\Docker\resources\bin'))
foreach ($dockerBin in $dockerCandidates) { if ($dockerBin -and (Test-Path $dockerBin)) { $env:Path = "$dockerBin;$env:Path"; break } }

Write-Host '=== 1/5 检查依赖与 .env ===' -ForegroundColor Cyan
if (-not (Test-Path (Join-Path $root 'node_modules'))) {
  Push-Location $root; npm ci; Pop-Location
}
if (-not (Test-Path (Join-Path $serverDir 'node_modules'))) {
  Push-Location $serverDir; npm ci; Pop-Location
}
$envFile = Join-Path $serverDir '.env'
if (-not (Test-Path $envFile)) {
  $token = ([guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N'))
  (Get-Content (Join-Path $serverDir '.env.example') -Raw -Encoding UTF8).Replace('replace-with-at-least-32-random-characters', $token) | Set-Content $envFile -Encoding UTF8
}

Write-Host '=== 2/5 启动 Docker PostgreSQL 容器 ===' -ForegroundColor Cyan
Push-Location $serverDir
docker compose up -d postgres
$healthy = $false
for ($i = 0; $i -lt 40; $i++) {
  $status = docker inspect -f '{{.State.Health.Status}}' mingxi-postgres-dev 2>$null
  if ($status -eq 'healthy') { $healthy = $true; break }
  Start-Sleep -Seconds 2
}
if (-not $healthy) { Pop-Location; throw 'PostgreSQL 容器未在预期时间内变为 healthy' }

$exists = docker exec mingxi-postgres-dev psql -U mingxi -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='mingxi_dev'"
if (($exists | Out-String).Trim() -ne '1') {
  docker exec mingxi-postgres-dev createdb -U mingxi mingxi_dev
}

Write-Host '=== 3/5 数据库迁移、后端构建与种子数据 ===' -ForegroundColor Cyan
npx prisma migrate deploy
npm run build
npm run seed:dev
Pop-Location

Write-Host '=== 4/5 打开后端 API 与前端窗口 ===' -ForegroundColor Cyan
$apiCmd = "`$host.ui.RawUI.WindowTitle='Mingxi-API-3000'; Set-Location '$serverDir'; npm run start"
$webCmd = "`$host.ui.RawUI.WindowTitle='Mingxi-Web-5173'; Set-Location '$root'; npm run dev -- --port 5173 --host 0.0.0.0 --strictPort"
Start-Process powershell -ArgumentList '-NoExit', '-Command', $apiCmd | Out-Null
Start-Sleep -Seconds 2
Start-Process powershell -ArgumentList '-NoExit', '-Command', $webCmd | Out-Null

Write-Host '=== 5/5 完成 ===' -ForegroundColor Green
Write-Host '前端地址：http://localhost:5173 （同一局域网手机也可访问本机局域网 IP:5173）'
Write-Host '后端接口：http://127.0.0.1:3000/api/v1/health/ready'
Write-Host '本地测试账号（密码均为 Mingxi123456）：admin / boss / finance / hr / employee'
Write-Host '停止方法：直接关闭新弹出的两个窗口，或双击 stop-mingxi.bat。'
