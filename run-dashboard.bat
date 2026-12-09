@echo off
rem 테스트 대시보드 실행: 더블클릭하면 서버를 띄우고 브라우저를 연다 (종료는 이 창을 닫거나 Ctrl+C)
chcp 65001 > nul
cd /d "%~dp0"

rem .env에 DASHBOARD_PORT가 있으면 그 포트를, 없으면 3100을 쓴다
set DASHBOARD_PORT=3100
if exist .env for /f "usebackq tokens=1,* delims==" %%a in (".env") do if /i "%%a"=="DASHBOARD_PORT" set DASHBOARD_PORT=%%b

rem 서버가 뜬 뒤에 브라우저를 열도록 2초 뒤에 연다
start "" cmd /c "timeout /t 2 /nobreak > nul & start http://localhost:%DASHBOARD_PORT%"
npm run dashboard
pause
