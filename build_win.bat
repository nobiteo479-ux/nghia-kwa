@echo off
chcp 65001 >nul
echo ============================================
echo   DONG GOI PHAN MEM NGHIA KWA
echo ============================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [LOI] Chua cai Node.js! Vui long tai Node.js 20 LTS tai https://nodejs.org
  pause
  exit /b 1
)

echo [1/3] Dang cai dat thu vien (npm install)...
call npm install
if errorlevel 1 (
  echo [LOI] Cai dat thu vien that bai!
  pause
  exit /b 1
)

echo [2/3] Dang bien dich SQLite cho Electron (npm run rebuild)...
call npm run rebuild
if errorlevel 1 (
  echo [LOI] Bien dich SQLite that bai!
  pause
  exit /b 1
)

echo [3/3] Dang dong goi bo cai Windows .exe (npm run build:win)...
call npm run build:win
if errorlevel 1 (
  echo [LOI] Dong goi .exe that bai!
  pause
  exit /b 1
)

echo.
echo [THANH CONG] File cai dat .exe da san sang trong thu muc "dist"!
start "" "%~dp0dist"
pause
