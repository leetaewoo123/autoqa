@echo off
rem 테스트 대시보드 실행: 더블클릭하면 서버를 띄우고 브라우저를 연다 (종료는 이 창을 닫거나 Ctrl+C)
chcp 65001 > nul
cd /d "%~dp0"
start "" http://localhost:3000
npm run dashboard
pause
