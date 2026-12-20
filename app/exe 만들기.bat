@echo off
chcp 65001 >nul
echo 필요한 파이썬 패키지를 확인합니다...
py -3 -m pip install -q anthropic requests olefile pdfplumber pillow pyinstaller
py -3 "%~dp0build_exe.py"
echo.
pause
