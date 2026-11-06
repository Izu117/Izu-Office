@echo off
setlocal
python -B "%~dp0imao.py" %*
exit /b %ERRORLEVEL%
