@echo off
cd /d "%~dp0"
set ELECTRON_RUN_AS_NODE=
call ".\node_modules\.bin\electron.cmd" .
if errorlevel 1 pause
