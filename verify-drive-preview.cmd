@echo off
setlocal
pushd "%~dp0" || exit /b 1
where node >nul 2>nul || (
    echo Node.js is required.
    set "result=1"
    goto done
)
if not exist "artifacts\chrome-extension\manifest.json" (
    echo The candidate package is missing. Run npm run package:extension first.
    set "result=1"
    goto done
)
call npm run drive:verify
set "result=%errorlevel%"
:done
popd
if not "%NEXUS_NO_PAUSE%"=="1" pause
exit /b %result%
