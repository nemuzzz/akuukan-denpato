@echo off
cd /d "%~dp0"
python build.py
if errorlevel 1 goto failed
echo Open http://127.0.0.1:8768 in your browser.
python server.py
:failed
pause
