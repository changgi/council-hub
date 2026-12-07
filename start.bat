@echo off
chcp 65001 > nul
title Council Hub v9.5
cd /d "%~dp0backend"

if not exist ".env" (
    if exist ".env.example" (
        copy ".env.example" ".env" > nul
        echo API key required. Opening .env for editing...
        notepad .env
        pause
    )
)

echo Checking dependencies...
python -c "import fastapi, anthropic" 2>nul || (
    echo Installing... this may take a minute.
    pip install -r requirements.txt
)

if not exist "..\frontend\dist" (
    echo Building frontend... this may take a minute.
    pushd "..\frontend"
    call npm install --no-audit --no-fund
    call npm run build
    popd
)

echo.
echo  Starting Council Hub...
echo  Browser will open automatically.
echo  To stop: press Ctrl+C
echo.
python main.py
pause
