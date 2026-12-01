@echo off
call "%~dp0diagnose-arena.cmd" %*
exit /b %ERRORLEVEL%
