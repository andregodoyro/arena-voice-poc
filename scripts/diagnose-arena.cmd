@echo off
setlocal enabledelayedexpansion

set "REPO_ROOT=%~dp0.."
for %%I in ("%REPO_ROOT%") do set "REPO_ROOT=%%~fI"
set "ENV_FILE=%REPO_ROOT%\.env"
set "APPSETTINGS_FILE=%REPO_ROOT%\backend\appsettings.json"

set /a PASS_COUNT=0
set /a WARN_COUNT=0
set /a FAIL_COUNT=0

echo ============================================================================
echo   ARENA VOICE POC - DIAGNOSTICO DO AMBIENTE LOCAL (WINDOWS CMD)
echo ============================================================================
echo [INFO] Repositorio: %REPO_ROOT%
echo.

rem ----------------------------------------------------------------------------
rem 1. Carregar variaveis do .env (se existir) sem sobrescrever ambiente atual
rem ----------------------------------------------------------------------------
if exist "%ENV_FILE%" (
    echo [INFO] Arquivo .env encontrado em %ENV_FILE%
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
) else (
    echo [WARN] Arquivo .env nao encontrado. Usando defaults de backend\appsettings.json e ambiente do sistema.
    set /a WARN_COUNT+=1
)

if exist "%APPSETTINGS_FILE%" (
    echo [PASS] backend\appsettings.json localizado.
    set /a PASS_COUNT+=1
) else (
    echo [FAIL] backend\appsettings.json nao encontrado!
    set /a FAIL_COUNT+=1
)

echo.
echo [1] DESCOBERTA DE FERRAMENTAS (PATH / PORTABLE)
echo ----------------------------------------------------------------------------
call :ResolveTool DOTNET_CMD dotnet DOTNET_EXE "%REPO_ROOT%\devtools\portable\dotnet\dotnet.exe" "%REPO_ROOT%\..\devtools\portable\dotnet\dotnet.exe"
call :ResolveTool NODE_CMD node NODE_EXE "%REPO_ROOT%\devtools\portable\node\node.exe" "%REPO_ROOT%\..\devtools\portable\node\node.exe"
call :ResolveTool NPM_CMD npm.cmd NPM_EXE "%REPO_ROOT%\devtools\portable\node\npm.cmd" "%REPO_ROOT%\..\devtools\portable\node\npm.cmd"
call :ResolveTool GIT_CMD git GIT_EXE "%REPO_ROOT%\devtools\portable\git\cmd\git.exe" "%REPO_ROOT%\..\devtools\portable\git\cmd\git.exe"
call :ResolveTool PSQL_CMD psql PSQL_EXE "%REPO_ROOT%\devtools\portable\pgsql\bin\psql.exe" "%REPO_ROOT%\..\devtools\portable\pgsql\bin\psql.exe"
call :ResolveTool PG_ISREADY_CMD pg_isready PG_ISREADY_EXE "%REPO_ROOT%\devtools\portable\pgsql\bin\pg_isready.exe" "%REPO_ROOT%\..\devtools\portable\pgsql\bin\pg_isready.exe"
call :ResolveTool PG_CTL_CMD pg_ctl PG_CTL_EXE "%REPO_ROOT%\devtools\portable\pgsql\bin\pg_ctl.exe" "%REPO_ROOT%\..\devtools\portable\pgsql\bin\pg_ctl.exe"
call :ResolveTool CURL_CMD curl CURL_EXE "%SystemRoot%\System32\curl.exe" ""

call :ReportTool ".NET SDK (dotnet)" "%DOTNET_CMD%" required
call :ReportTool "Node.js (node)" "%NODE_CMD%" required
call :ReportTool "npm (npm.cmd)" "%NPM_CMD%" required
call :ReportTool "Git (git)" "%GIT_CMD%" optional
call :ReportTool "PostgreSQL psql" "%PSQL_CMD%" optional
call :ReportTool "PostgreSQL pg_isready" "%PG_ISREADY_CMD%" optional
call :ReportTool "PostgreSQL pg_ctl" "%PG_CTL_CMD%" optional
call :ReportTool "cURL (curl)" "%CURL_CMD%" required

if defined GIT_CMD (
    "%GIT_CMD%" -C "%REPO_ROOT%" rev-parse --abbrev-ref HEAD > "%TEMP%\arena_git.tmp" 2>nul
    if !ERRORLEVEL! equ 0 set /p GIT_BRANCH=<"%TEMP%\arena_git.tmp"
    del /q "%TEMP%\arena_git.tmp" 2>nul
    if defined GIT_BRANCH (
        echo [INFO] Branch Git ativa: !GIT_BRANCH!
    )
)

echo.
echo [2] PRECEDENCIA DE CONFIGURACAO E CREDENCIAIS (MASCARADAS)
echo ----------------------------------------------------------------------------
set "EFF_STORAGE=postgres"
if defined ARENA_STORAGE set "EFF_STORAGE=%ARENA_STORAGE%"
if defined ARENA_STORAGE_ENGINE set "EFF_STORAGE=%ARENA_STORAGE_ENGINE%"
echo [INFO] StorageEngine efetivo: %EFF_STORAGE%

set "CONN_SOURCE=backend\appsettings.json (ArenaPersistence:ConnectionString)"
set "EFF_CONN=Host=localhost;Port=5432;Database=arena_voice;Username=postgres;Password=***;"
if defined ArenaPersistence__ConnectionString (
    set "CONN_SOURCE=Variavel de Ambiente: ArenaPersistence__ConnectionString"
    set "EFF_CONN=(definida via env ArenaPersistence__ConnectionString - senha oculta)"
)
if defined DATABASE_URL (
    set "CONN_SOURCE=Variavel de Ambiente: DATABASE_URL (maior precedencia)"
    set "EFF_CONN=(definida via env DATABASE_URL - credenciais ocultas)"
)
echo [INFO] Fonte de conexao PostgreSQL: %CONN_SOURCE%
echo [INFO] String efetiva (mascarada): %EFF_CONN%

if defined JWT_SECRET (
    echo [PASS] JWT_SECRET definida no ambiente/.env ^(comprimento protegido^).
    set /a PASS_COUNT+=1
) else (
    echo [WARN] JWT_SECRET nao definida no ambiente/.env ^(backend usara fallback de desenvolvimento^).
    set /a WARN_COUNT+=1
)

if defined ARENA_DEVICE_API_KEY (
    echo [PASS] ARENA_DEVICE_API_KEY definida ^(***mascarada***^).
    set /a PASS_COUNT+=1
) else (
    echo [WARN] ARENA_DEVICE_API_KEY nao definida ^(requisicoes ESP32 com X-Device-Key retornarao 401^).
    set /a WARN_COUNT+=1
)

echo.
echo [3] PORTAS E PROCESSOS ATIVOS
echo ----------------------------------------------------------------------------
set "PG_PORT_UP=0"
set "BE_PORT_UP=0"
set "FE_PORT_UP=0"

call :CheckPort 5432 "PostgreSQL" PG_PORT_UP
call :CheckPort 5000 "Backend (.NET)" BE_PORT_UP
call :CheckPort 5173 "Frontend (Vite)" FE_PORT_UP

echo.
echo [4] BANCO DE DADOS POSTGRESQL E MIGRATIONS EF CORE
echo ----------------------------------------------------------------------------
set "PG_DATA_DIR="
if exist "%REPO_ROOT%\devtools\portable\pgsql\data" set "PG_DATA_DIR=%REPO_ROOT%\devtools\portable\pgsql\data"
if not defined PG_DATA_DIR if exist "%REPO_ROOT%\..\devtools\portable\pgsql\data" set "PG_DATA_DIR=%REPO_ROOT%\..\devtools\portable\pgsql\data"
if defined PG_DATA_DIR (
    for %%D in ("%PG_DATA_DIR%") do set "PG_DATA_DIR=%%~fD"
    echo [INFO] Cluster PostgreSQL Portable detectado: !PG_DATA_DIR!
) else (
    echo [INFO] Nenhum cluster PostgreSQL Portable local detectado em devtools\portable\pgsql\data.
)

if defined PG_ISREADY_CMD (
    "%PG_ISREADY_CMD%" -h 127.0.0.1 -p 5432 >nul 2>&1
    if !ERRORLEVEL! equ 0 (
        echo [PASS] pg_isready confirmou PostgreSQL aceitando conexoes em 127.0.0.1:5432.
        set /a PASS_COUNT+=1
        if defined PSQL_CMD (
            if not defined PGPASSWORD set "PGPASSWORD=postgres"
            "%PSQL_CMD%" -U postgres -h 127.0.0.1 -p 5432 -d arena_voice -tAc "SELECT 1;" >nul 2>&1
            if !ERRORLEVEL! equ 0 (
                echo [PASS] Conexao autenticada ao banco 'arena_voice' bem-sucedida.
                set /a PASS_COUNT+=1
                "%PSQL_CMD%" -U postgres -h 127.0.0.1 -p 5432 -d arena_voice -tAc "SELECT count(*) FROM \"__EFMigrationsHistory\";" > "%TEMP%\arena_q.tmp" 2>nul
                set /p MIG_COUNT=<"%TEMP%\arena_q.tmp"
                "%PSQL_CMD%" -U postgres -h 127.0.0.1 -p 5432 -d arena_voice -tAc "SELECT count(*) FROM users;" > "%TEMP%\arena_q.tmp" 2>nul
                set /p USR_COUNT=<"%TEMP%\arena_q.tmp"
                "%PSQL_CMD%" -U postgres -h 127.0.0.1 -p 5432 -d arena_voice -tAc "SELECT count(*) FROM sound_library;" > "%TEMP%\arena_q.tmp" 2>nul
                set /p SND_COUNT=<"%TEMP%\arena_q.tmp"
                "%PSQL_CMD%" -U postgres -h 127.0.0.1 -p 5432 -d arena_voice -tAc "SELECT count(*) FROM sound_event_mappings;" > "%TEMP%\arena_q.tmp" 2>nul
                set /p MAP_COUNT=<"%TEMP%\arena_q.tmp"
                "%PSQL_CMD%" -U postgres -h 127.0.0.1 -p 5432 -d arena_voice -tAc "SELECT count(*) FROM device_registrations;" > "%TEMP%\arena_q.tmp" 2>nul
                set /p DEV_COUNT=<"%TEMP%\arena_q.tmp"
                del /q "%TEMP%\arena_q.tmp" 2>nul
                echo [INFO] Migrations EF aplicadas: !MIG_COUNT!
                echo [INFO] Usuarios: !USR_COUNT! ^| SoundLibrary: !SND_COUNT! ^| SoundMappings: !MAP_COUNT! ^| ESP32 Devices: !DEV_COUNT!
            ) else (
                echo [FAIL] PostgreSQL respondeu, mas nao foi possivel conectar ao banco 'arena_voice' com usuario postgres.
                set /a FAIL_COUNT+=1
            )
        )
    ) else (
        echo [WARN] PostgreSQL offline em 127.0.0.1:5432. Execute scripts\start-arena.cmd para iniciar.
        set /a WARN_COUNT+=1
    )
) else (
    echo [WARN] pg_isready nao disponivel para validar o PostgreSQL.
    set /a WARN_COUNT+=1
)

echo.
echo [5] HEALTH CHECKS HTTP (BACKEND E FRONTEND)
echo ----------------------------------------------------------------------------
if "%BE_PORT_UP%"=="1" (
    if defined CURL_CMD (
        "%CURL_CMD%" -fsS --max-time 3 http://127.0.0.1:5000/health >nul 2>&1
        if !ERRORLEVEL! equ 0 (
            echo [PASS] Backend /health respondeu HTTP 200 OK ^(http://127.0.0.1:5000/health^).
            set /a PASS_COUNT+=1
        ) else (
            echo [FAIL] Porta 5000 esta aberta, mas /health nao respondeu 200 OK.
            set /a FAIL_COUNT+=1
        )
        "%CURL_CMD%" -fsS --max-time 3 http://127.0.0.1:5000/api/devices/status > "%TEMP%\arena_devstatus.tmp" 2>nul
        if !ERRORLEVEL! equ 0 (
            set /p DEV_STATUS_JSON=<"%TEMP%\arena_devstatus.tmp"
            del /q "%TEMP%\arena_devstatus.tmp" 2>nul
            echo [PASS] Device/ShowMode /api/devices/status: !DEV_STATUS_JSON!
            set /a PASS_COUNT+=1
        )
    )
) else (
    echo [INFO] Backend offline na porta 5000 ^(normal se a aplicacao nao foi iniciada^).
)

if "%FE_PORT_UP%"=="1" (
    if defined CURL_CMD (
        "%CURL_CMD%" -fsS --max-time 3 http://localhost:5173/ >nul 2>&1
        if !ERRORLEVEL! equ 0 (
            echo [PASS] Frontend Vite respondeu HTTP 200 OK ^(http://localhost:5173^).
            set /a PASS_COUNT+=1
        ) else (
            echo [WARN] Porta 5173 aberta, mas Vite nao respondeu HTTP 200.
            set /a WARN_COUNT+=1
        )
    )
) else (
    echo [INFO] Frontend offline na porta 5173 ^(normal se a aplicacao nao foi iniciada^).
)

echo.
echo [6] REDE LAN, WI-FI ^& FIREWALL ^(LOCAL SHOW MODE^)
echo ----------------------------------------------------------------------------
if defined ARENA_SHOW_MODE (
    echo [INFO] ARENA_SHOW_MODE=%ARENA_SHOW_MODE%
) else (
    echo [INFO] ARENA_SHOW_MODE=cloud ^(padrao; use --local no start-arena.cmd para modo LAN^)
)
for /f "tokens=2 delims=:" %%I in ('ipconfig ^| findstr /R /C:"IPv4"') do (
    for /f "tokens=* delims= " %%J in ("%%I") do echo [INFO] Interface IPv4 LAN: %%J
)
netsh wlan show interfaces 2>nul | findstr /I /C:"SSID" /C:"State" /C:"Estado" /C:"Radio"
netsh advfirewall firewall show rule name="Arena Voice Backend" >nul 2>&1
if !ERRORLEVEL! equ 0 (
    echo [PASS] Regra Firewall "Arena Voice Backend" ^(5000 TCP^) configurada.
    set /a PASS_COUNT+=1
) else (
    echo [WARN] Regra Firewall "Arena Voice Backend" ^(5000 TCP^) nao encontrada ^(necessaria para ESP32 na LAN^).
    set /a WARN_COUNT+=1
)
netsh advfirewall firewall show rule name="Arena Voice Frontend" >nul 2>&1
if !ERRORLEVEL! equ 0 (
    echo [PASS] Regra Firewall "Arena Voice Frontend" ^(5173 TCP^) configurada.
    set /a PASS_COUNT+=1
) else (
    echo [WARN] Regra Firewall "Arena Voice Frontend" ^(5173 TCP^) nao encontrada.
    set /a WARN_COUNT+=1
)

echo.
echo ============================================================================
echo   RESUMO DO DIAGNOSTICO: %PASS_COUNT% PASS ^| %WARN_COUNT% WARN ^| %FAIL_COUNT% FAIL
echo ============================================================================

if %FAIL_COUNT% gtr 0 exit /b 1
exit /b 0

rem ============================================================================
rem FUNCOES AUXILIARES
rem ============================================================================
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

:ReportTool
set "_LABEL=%~1"
set "_PATH=%~2"
set "_MODE=%~3"
if not "!_PATH!"=="" (
    echo [PASS] !_LABEL!: !_PATH!
    set /a PASS_COUNT+=1
) else (
    if "!_MODE!"=="required" (
        echo [FAIL] !_LABEL! nao encontrado no PATH ou devtools\portable!
        set /a FAIL_COUNT+=1
    ) else (
        echo [WARN] !_LABEL! nao encontrado ^(opcional^).
        set /a WARN_COUNT+=1
    )
)
exit /b 0

:CheckPort
set "_PORT=%~1"
set "_NAME=%~2"
set "_OUT_FLAG=%~3"
set "_PID="
for /f "tokens=5" %%P in ('netstat -ano 2^>nul ^| findstr /R /C:":%_PORT% .*LISTENING"') do (
    if not defined _PID set "_PID=%%P"
)
if defined _PID (
    echo [PASS] Porta %_PORT% ^(!_NAME!^) em escuta ^(PID: !_PID!^).
    set "%_OUT_FLAG%=1"
    set /a PASS_COUNT+=1
) else (
    echo [INFO] Porta %_PORT% ^(!_NAME!^) livre.
    set "%_OUT_FLAG%=0"
)
exit /b 0
