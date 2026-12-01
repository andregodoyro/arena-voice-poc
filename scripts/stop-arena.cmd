@echo off
setlocal enabledelayedexpansion

set "REPO_ROOT=%~dp0.."
for %%I in ("%REPO_ROOT%") do set "REPO_ROOT=%%~fI"
set "ENV_FILE=%REPO_ROOT%\.env"
set "RUNTIME_DIR=%TEMP%\arena-voice-runtime"

echo ============================================================================
echo   ARENA VOICE POC - ENCERRAMENTO SEGURO (WINDOWS CMD)
echo ============================================================================

if exist "%ENV_FILE%" (
    for /f "usebackq eol=# tokens=1,* delims==" %%A in ("%ENV_FILE%") do (
        set "K=%%~A"
        set "V=%%~B"
        for /f "tokens=* delims= " %%K in ("!K!") do set "K=%%K"
        if not "!K!"=="" (
            set "V=!V:"=!"
            if "!V:~0,1!"=="'" if "!V:~-1!"=="'" set "V=!V:~1,-1!"
            if not defined !K! set "!K!=!V!"
        )
    )
)

rem 1. Encerrar Frontend apenas se iniciado pela automacao
if exist "%RUNTIME_DIR%\frontend.started" (
    echo [INFO] Encerrando Frontend iniciado pelo start-arena.cmd...
    if exist "%RUNTIME_DIR%\frontend.pid" (
        set /p FE_PID=<"%RUNTIME_DIR%\frontend.pid"
        if defined FE_PID taskkill /PID !FE_PID! /T /F >nul 2>&1
        del /q "%RUNTIME_DIR%\frontend.pid" 2>nul
    )
    taskkill /FI "WINDOWTITLE eq ArenaVoice-Frontend*" /T /F >nul 2>&1
    del /q "%RUNTIME_DIR%\frontend.started" 2>nul
    echo [OK]   Frontend encerrado.
) else (
    echo [INFO] Frontend nao possui sessao registrada por start-arena.cmd; mantido intacto.
)

rem 2. Encerrar Backend apenas se iniciado pela automacao
if exist "%RUNTIME_DIR%\backend.started" (
    echo [INFO] Encerrando Backend iniciado pelo start-arena.cmd...
    if exist "%RUNTIME_DIR%\backend.pid" (
        set /p BE_PID=<"%RUNTIME_DIR%\backend.pid"
        if defined BE_PID taskkill /PID !BE_PID! /T /F >nul 2>&1
        del /q "%RUNTIME_DIR%\backend.pid" 2>nul
    )
    taskkill /FI "WINDOWTITLE eq ArenaVoice-Backend*" /T /F >nul 2>&1
    del /q "%RUNTIME_DIR%\backend.started" 2>nul
    echo [OK]   Backend encerrado.
) else (
    echo [INFO] Backend nao possui sessao registrada por start-arena.cmd; mantido intacto.
)

rem 3. Encerrar PostgreSQL apenas se foi iniciado por start-arena.cmd
if exist "%RUNTIME_DIR%\postgres.started_by_arena" (
    call :ResolveTool PG_CTL_CMD pg_ctl PG_CTL_EXE "%REPO_ROOT%\devtools\portable\pgsql\bin\pg_ctl.exe" "%REPO_ROOT%\..\devtools\portable\pgsql\bin\pg_ctl.exe"
    set "PG_DATA_DIR="
    if exist "%REPO_ROOT%\devtools\portable\pgsql\data" set "PG_DATA_DIR=%REPO_ROOT%\devtools\portable\pgsql\data"
    if not defined PG_DATA_DIR if exist "%REPO_ROOT%\..\devtools\portable\pgsql\data" set "PG_DATA_DIR=%REPO_ROOT%\..\devtools\portable\pgsql\data"

    if defined PG_CTL_CMD if defined PG_DATA_DIR (
        echo [INFO] Encerrando PostgreSQL Portable iniciado pela automacao...
        "!PG_CTL_CMD!" -D "!PG_DATA_DIR!" stop -m fast >nul 2>&1
        echo [OK]   PostgreSQL encerrado com seguranca.
    ) else (
        echo [WARN] pg_ctl.exe ou pasta data nao localizada para parar o PostgreSQL.
    )
    del /q "%RUNTIME_DIR%\postgres.started_by_arena" 2>nul
) else (
    echo [INFO] PostgreSQL nao foi iniciado por start-arena.cmd; mantido intacto.
)

echo ============================================================================
echo   ENCERRAMENTO CONCLUIDO.
echo ============================================================================
exit /b 0

:ResolveTool
set "_OUT_VAR=%~1"
set "_BIN_NAME=%~2"
set "_ENV_VAR=%~3"
set "_CAND1=%~4"
set "_CAND2=%~5"
set "_FOUND="

if defined %_ENV_VAR% (
    call set "_ENV_VAL=%%%_ENV_VAR%%%"
    if exist "!_ENV_VAL!" set "_FOUND=!_ENV_VAL!"
)
if not defined _FOUND if not "%_CAND1%"=="" if exist "%_CAND1%" (
    for %%F in ("%_CAND1%") do set "_FOUND=%%~fF"
)
if not defined _FOUND if not "%_CAND2%"=="" if exist "%_CAND2%" (
    for %%F in ("%_CAND2%") do set "_FOUND=%%~fF"
)
if not defined _FOUND (
    for /f "delims=" %%W in ('where %_BIN_NAME% 2^>nul') do (
        if not defined _FOUND set "_FOUND=%%W"
    )
)
set "%_OUT_VAR%=%_FOUND%"
exit /b 0
