@echo off
chcp 65001 >nul
title КВН Трансферы — Саратовская область
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js не найден. Установите Node.js 22.5 или новее: https://nodejs.org
  pause
  exit /b 1
)

echo Запускаю сервер КВН Трансферы...
start "" "http://localhost:3000"
node server.js
pause
