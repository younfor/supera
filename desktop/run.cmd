@echo off
setlocal
cd /d "%~dp0"
go run . --source
if errorlevel 1 pause
