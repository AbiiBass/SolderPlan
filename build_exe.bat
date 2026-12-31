@echo off
rem Builds dist\SolderPlan\SolderPlan.exe (run this on Windows; PyInstaller cannot cross-compile).
setlocal
cd /d "%~dp0"
set PY=python
where python >nul 2>&1 || set PY=py -3
if not exist ".venv\Scripts\python.exe" %PY% -m venv .venv
call ".venv\Scripts\activate.bat"
python -m pip install --quiet -r requirements.txt pyinstaller || (pause & exit /b 1)
pyinstaller --noconfirm --clean --onedir --name SolderPlan --add-data "templates;templates" --add-data "static;static" app.py || (pause & exit /b 1)
echo.
echo Done. Run dist\SolderPlan\SolderPlan.exe  (projects are saved in dist\SolderPlan\data)
echo Zip the whole dist\SolderPlan folder to share it.
pause
