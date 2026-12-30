@echo off
chcp 65001 >nul
title 明晰财务 - 一键本地备份
cd /d "%~dp0"
echo 正在备份 PostgreSQL 数据库与原始发票附件到 backups 目录...
node scripts\backup-local.mjs %*
echo.
pause
