@echo off
setlocal
pushd "%~dp0" || exit /b 1
node demo.mjs
set "rc=%errorlevel%"
popd
if /I not "%~1"=="--no-pause" pause
exit /b %rc%
