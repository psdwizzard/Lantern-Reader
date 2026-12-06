@echo off
rem Pocket Read Aloud: one-command launcher for the local TTS server (Windows).
rem First run creates .venv and installs dependencies; later runs just start the server.
rem
rem Env overrides:
rem   VOICES_DIR  folder of reference .wav clips (default: server\voices)
rem   HOST        127.0.0.1 (this computer only) or 0.0.0.0 (reachable on your network). Default 127.0.0.1
rem   PORT        default 8020
rem   WARM_VOICE  voice to pre-load at startup (default: first voice alphabetically)
rem   PREPARE_VOICES  1 (default) prepares every voice in the background; 0 turns it off
setlocal
cd /d "%~dp0"
set "ROOT=%CD%"

rem -- Python ------------------------------------------------------------------
if exist ".venv\Scripts\python.exe" goto deps

set "PY="
py -3.12 -c "import sys" >nul 2>&1 && set "PY=py -3.12"
if not defined PY python -c "import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)" >nul 2>&1 && set "PY=python"
if not defined PY (
    echo Python 3.10 or newer was not found. Install it from https://www.python.org/downloads/
    echo and tick "Add python.exe to PATH" during setup, then run this again.
    exit /b 1
)
echo Creating .venv with %PY% ...
%PY% -m venv .venv || (echo Could not create .venv. & exit /b 1)
if exist ".venv\.deps-installed" del ".venv\.deps-installed"

:deps
if exist ".venv\.deps-installed" goto login
echo Installing dependencies (first run downloads PyTorch, a few minutes) ...
".venv\Scripts\python.exe" -m pip install --upgrade --quiet pip
".venv\Scripts\python.exe" -m pip install --quiet -r server\requirements.txt || (echo Dependency install failed. & exit /b 1)
type nul > ".venv\.deps-installed"

rem -- Hugging Face login (the voice-cloning weights are gated) ----------------
:login
if exist ".venv\Scripts\hf.exe" (
    ".venv\Scripts\hf.exe" auth whoami >nul 2>&1 || (
        echo.
        echo Note: you don't seem to be logged in to Hugging Face.
        echo   Voice cloning needs the gated Pocket TTS weights:
        echo   1. Accept the terms at https://huggingface.co/kyutai/pocket-tts
        echo   2. Run: .venv\Scripts\hf.exe auth login
        echo.
    )
)

rem -- Config ------------------------------------------------------------------
rem Personal settings live in local.env (not committed), e.g.  VOICES_DIR=C:\path\to\voices
if exist "%ROOT%\local.env" for /f "usebackq eol=# tokens=1,* delims==" %%A in ("%ROOT%\local.env") do set "%%A=%%B"
if not defined VOICES_DIR set "VOICES_DIR=%ROOT%\server\voices"
if not exist "%ROOT%\server\voices" mkdir "%ROOT%\server\voices"
if not defined HOST set "HOST=127.0.0.1"
if not defined PORT set "PORT=8020"
echo Voices: %VOICES_DIR%
echo Starting Pocket Read Aloud server on http://%HOST%:%PORT%  (Ctrl+C to stop)

cd server
"..\.venv\Scripts\python.exe" -m uvicorn app:app --host %HOST% --port %PORT% --log-level warning
if errorlevel 1 (
    echo.
    echo If the server stopped with an error, common fixes:
    echo   - Model download / "loaded WITHOUT voice cloning": accept the terms at
    echo     https://huggingface.co/kyutai/pocket-tts, then run: .venv\Scripts\hf.exe auth login
    echo   - "address already in use": something else is on port %PORT%. Stop it, or an older
    echo     copy of this server. The extension's Direct mode always talks to port 8020.
    exit /b 1
)
endlocal
