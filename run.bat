@echo off
setlocal
cd /d "%~dp0"
title SolderPlan

set PY=python
where python >nul 2>&1 || set PY=py -3
%PY% --version >nul 2>&1 || (
  echo Python 3.9 or newer is required. Install it from https://www.python.org/downloads/
  echo Tick "Add python.exe to PATH" in the installer, then run this file again.
  pause & exit /b 1
)

if not exist ".venv\Scripts\python.exe" (
  echo Creating a private Python environment, one-off...
  %PY% -m venv .venv || (echo Could not create the environment. & pause & exit /b 1)
)
call ".venv\Scripts\activate.bat"
python -m pip install --quiet --disable-pip-version-check -r requirements.txt || (echo Could not install requirements. & pause & exit /b 1)
python app.py
pause
