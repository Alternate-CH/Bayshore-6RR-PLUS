@echo off
title Bayshore Web Panel

echo Building the 6RR / 6RR+ server and the web panel...
call yarn tsc
if errorlevel 1 (
    echo.
    echo Build failed. Fix the errors above, then start this again.
    pause
    exit /b 1
)

if exist 5dxp\package.json (
    echo Building the 5DX+ server...
    pushd 5dxp
    call yarn tsc
    if errorlevel 1 echo 5DX+ build failed. The 5DX+ server may not start. See the errors above.
    popd
)
echo running the web server...
node dist/web.js
echo Website is online. Close this window to stop the server. Or just overcomplicate it by pressing CTRL + C
pause