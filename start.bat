@echo off
cd /d "%~dp0"
if not exist node_modules call npm install
start "" http://localhost:3000/host.html
node server.js
pause
