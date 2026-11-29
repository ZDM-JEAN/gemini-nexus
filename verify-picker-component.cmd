@echo off
setlocal
pushd "%~dp0" || exit /b 1
node scripts/build-picker-component.mjs
if errorlevel 1 goto failed
node scripts/drive-preview-browser-check.mjs --picker-only
if errorlevel 1 goto failed
echo PASS: local Picker and mixed-source send. No Google login or API keys.
set "result=0"
goto done
:failed
set "result=1"
:done
popd
if not "%NEXUS_NO_PAUSE%"=="1" pause
exit /b %result%
