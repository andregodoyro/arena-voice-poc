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
echo   ARENA VOICE POC - DIAGNOSTICO COMPLETO LOCAL SHOW MODE (CMD)
echo ============================================================================
echo [INFO] Repositorio: %REPO_ROOT%
echo.

rem 1. Carregar variaveis do .env (se existir) sem sobrescrever ambiente atual e sem imprimir valores
if exist "%ENV_FILE%" (
    echo [OK]   Arquivo .env localizado ^(secrets mascarados^).
    set /a PASS_COUNT+=1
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
    echo [WARN] Arquivo .env nao encontrado ^(usando defaults de appsettings.json e ambiente^).
    set /a WARN_COUNT+=1
)

if exist "%APPSETTINGS_FILE%" (
    echo [OK]   backend\appsettings.json localizado.
    set /a PASS_COUNT+=1
) else (
    echo [FAIL] backend\appsettings.json nao encontrado!
    set /a FAIL_COUNT+=1
)

echo.
echo [1] FERRAMENTAS PORTATEIS / PATH
echo ----------------------------------------------------------------------------
call :ResolveTool DOTNET_CMD dotnet DOTNET_EXE "%REPO_ROOT%\devtools\portable\dotnet\dotnet.exe" "%REPO_ROOT%\..\devtools\portable\dotnet\dotnet.exe"
call :ResolveTool NODE_CMD node NODE_EXE "%REPO_ROOT%\devtools\portable\node\node.exe" "%REPO_ROOT%\..\devtools\portable\node\node.exe"
call :ResolveTool NPM_CMD npm.cmd NPM_EXE "%REPO_ROOT%\devtools\portable\node\npm.cmd" "%REPO_ROOT%\..\devtools\portable\node\npm.cmd"
call :ResolveTool PSQL_CMD psql PSQL_EXE "%REPO_ROOT%\devtools\portable\pgsql\bin\psql.exe" "%REPO_ROOT%\..\devtools\portable\pgsql\bin\psql.exe"
call :ResolveTool PG_ISREADY_CMD pg_isready PG_ISREADY_EXE "%REPO_ROOT%\devtools\portable\pgsql\bin\pg_isready.exe" "%REPO_ROOT%\..\devtools\portable\pgsql\bin\pg_isready.exe"
call :ResolveTool CURL_CMD curl CURL_EXE "%SystemRoot%\System32\curl.exe" ""

call :ReportTool ".NET SDK (dotnet)" "%DOTNET_CMD%" required
call :ReportTool "Node.js (node)" "%NODE_CMD%" required
call :ReportTool "npm (npm.cmd)" "%NPM_CMD%" required
call :ReportTool "PostgreSQL psql" "%PSQL_CMD%" optional
call :ReportTool "PostgreSQL pg_isready" "%PG_ISREADY_CMD%" optional
call :ReportTool "cURL (curl)" "%CURL_CMD%" required

echo.
echo [2] SECRETS E CONFIGURACAO DE SEGURANCA (SOMENTE PRESENCA / VALIDADE)
echo ----------------------------------------------------------------------------
if defined JWT_SECRET (
    echo [OK]   JWT_SECRET presente ^(valor oculto^).
    set /a PASS_COUNT+=1
) else (
    echo [WARN] JWT_SECRET ausente no .env ^(usando fallback local de desenvolvimento^).
    set /a WARN_COUNT+=1
)

if defined ARENA_DEVICE_API_KEY (
    echo [OK]   ARENA_DEVICE_API_KEY presente ^(valor oculto^).
    set /a PASS_COUNT+=1
) else (
    echo [WARN] ARENA_DEVICE_API_KEY ausente no .env ^(necessaria se nao houver chave rotacionada no banco^).
    set /a WARN_COUNT+=1
)

if defined ARENA_ADMIN_PASSWORD (
    echo [OK]   ARENA_ADMIN_PASSWORD presente ^(valor oculto^).
    set /a PASS_COUNT+=1
) else (
    echo [WARN] ARENA_ADMIN_PASSWORD nao definida no .env ^(em dev usa fallback local; em Production aborta^).
    set /a WARN_COUNT+=1
)

echo.
echo [3] PORTAS, LAN IP E FIREWALL
echo ----------------------------------------------------------------------------
set "PG_PORT_UP=0"
set "BE_PORT_UP=0"
set "FE_PORT_UP=0"
call :CheckPort 5432 "PostgreSQL" PG_PORT_UP
call :CheckPort 5000 "Backend (.NET)" BE_PORT_UP
call :CheckPort 5173 "Frontend (Vite)" FE_PORT_UP

set "LAN_IP="
for /f "usebackq delims=" %%I in (`powershell -NoProfile -Command "$ips = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object { $_.IPAddress -ne '127.0.0.1' -and $_.IPAddress -notlike '169.254.*' -and $_.InterfaceAlias -notmatch 'vEthernet|WSL|Hyper-V|VirtualBox|VMware|Docker|Loopback' } | Sort-Object @{Expression={if($_.InterfaceAlias -match 'Wi-Fi|WLAN|Wireless'){0}elseif($_.InterfaceAlias -match 'Ethernet'){1}else{2}}}, InterfaceMetric; if($ips){ $ips[0].IPAddress }" 2^>nul`) do (
    if not defined LAN_IP set "LAN_IP=%%I"
)
if defined LAN_IP (
    echo [OK]   LAN IP principal: %LAN_IP%
    set /a PASS_COUNT+=1
) else (
    echo [WARN] Nenhuma interface LAN IPv4 ativa detectada ^(Wi-Fi/Ethernet desconectado?^).
    set /a WARN_COUNT+=1
)

netsh advfirewall firewall show rule name="Arena Voice Backend" >nul 2>&1
if !ERRORLEVEL! equ 0 (
    echo [OK]   Firewall "Arena Voice Backend" ^(5000 TCP^) liberado.
    set /a PASS_COUNT+=1
) else (
    echo [WARN] Regra Firewall "Arena Voice Backend" ^(5000 TCP^) ausente ^(ESP32 podem ser bloqueados na LAN^).
    set /a WARN_COUNT+=1
)

netsh advfirewall firewall show rule name="Arena Voice Frontend" >nul 2>&1
if !ERRORLEVEL! equ 0 (
    echo [OK]   Firewall "Arena Voice Frontend" ^(5173 TCP^) liberado.
    set /a PASS_COUNT+=1
) else (
    echo [WARN] Regra Firewall "Arena Voice Frontend" ^(5173 TCP^) ausente ^(tablets na LAN podem ser bloqueados^).
    set /a WARN_COUNT+=1
)

echo.
echo [4] POSTGRESQL
echo ----------------------------------------------------------------------------
if defined PG_ISREADY_CMD (
    "%PG_ISREADY_CMD%" -h 127.0.0.1 -p 5432 >nul 2>&1
    if !ERRORLEVEL! equ 0 (
        echo [OK]   PostgreSQL aceitando conexoes em 127.0.0.1:5432.
        set /a PASS_COUNT+=1
        if defined PSQL_CMD (
            if not defined PGPASSWORD set "PGPASSWORD=postgres"
            "%PSQL_CMD%" -U postgres -h 127.0.0.1 -p 5432 -d arena_voice -tAc "SELECT 1;" >nul 2>&1
            if !ERRORLEVEL! equ 0 (
                echo [OK]   Banco 'arena_voice' acessivel.
                set /a PASS_COUNT+=1
                "%PSQL_CMD%" -U postgres -h 127.0.0.1 -p 5432 -d arena_voice -tAc "SELECT count(*) FROM users WHERE role = 'Admin' AND is_active = true;" > "%TEMP%\arena_q.tmp" 2>nul
                set /p ADM_COUNT=<"%TEMP%\arena_q.tmp"
                del /q "%TEMP%\arena_q.tmp" 2>nul
                if "!ADM_COUNT!"=="0" (
                    echo [FAIL] Nenhum Admin ativo no banco! Execute scripts\admin-bootstrap.cmd
                    set /a FAIL_COUNT+=1
                ) else (
                    echo [OK]   Admins ativos no banco: !ADM_COUNT!
                    set /a PASS_COUNT+=1
                )
            ) else (
                echo [FAIL] Nao foi possivel conectar ao banco 'arena_voice'.
                set /a FAIL_COUNT+=1
            )
        )
    ) else (
        echo [WARN] PostgreSQL offline em 127.0.0.1:5432.
        set /a WARN_COUNT+=1
    )
)

echo.
echo [5] BACKEND, FRONTEND, SIGNALR E ACESSIBILIDADE LAN
echo ----------------------------------------------------------------------------
if "%BE_PORT_UP%"=="1" (
    "%CURL_CMD%" -fsS --max-time 3 http://127.0.0.1:5000/health >nul 2>&1
    if !ERRORLEVEL! equ 0 (
        echo [OK]   Backend /health respondeu HTTP 200 ^(localhost^).
        set /a PASS_COUNT+=1
    ) else (
        echo [FAIL] Porta 5000 aberta, mas /health falhou!
        set /a FAIL_COUNT+=1
    )

    if defined LAN_IP (
        "%CURL_CMD%" -fsS --max-time 3 http://%LAN_IP%:5000/health >nul 2>&1
        if !ERRORLEVEL! equ 0 (
            echo [OK]   Backend acessivel pelo IP LAN http://%LAN_IP%:5000/health
            set /a PASS_COUNT+=1
        ) else (
            echo [FAIL] Backend nao acessivel pelo IP LAN http://%LAN_IP%:5000/health
            set /a FAIL_COUNT+=1
        )
    )

    "%CURL_CMD%" -fsS --max-time 3 -X POST "http://127.0.0.1:5000/hubs/arena-poc/negotiate?negotiateVersion=1" >nul 2>&1
    if !ERRORLEVEL! equ 0 (
        echo [OK]   SignalR negotiate OK em http://127.0.0.1:5000/hubs/arena-poc
        set /a PASS_COUNT+=1
    ) else (
        echo [FAIL] SignalR negotiate falhou em /hubs/arena-poc!
        set /a FAIL_COUNT+=1
    )
) else (
    echo [WARN] Backend offline na porta 5000.
    set /a WARN_COUNT+=1
)

if "%FE_PORT_UP%"=="1" (
    "%CURL_CMD%" -fsS --max-time 3 http://localhost:5173/ >nul 2>&1
    if !ERRORLEVEL! equ 0 (
        echo [OK]   Frontend Vite respondeu HTTP 200 ^(http://localhost:5173^).
        set /a PASS_COUNT+=1
    ) else (
        echo [FAIL] Porta 5173 aberta, mas Frontend nao respondeu!
        set /a FAIL_COUNT+=1
    )
) else (
    echo [WARN] Frontend offline na porta 5173.
    set /a WARN_COUNT+=1
)

echo.
echo [6] FIRMWARE ESP32 E ASSETS OFFLINE ESSENCIAIS
echo ----------------------------------------------------------------------------
if exist "%REPO_ROOT%\firmware\ArenaNetworkManager.h" (
    echo [OK]   Firmware atualizado: firmware\ArenaNetworkManager.h presente.
    set /a PASS_COUNT+=1
) else (
    echo [FAIL] firmware\ArenaNetworkManager.h ausente!
    set /a FAIL_COUNT+=1
)

if exist "%REPO_ROOT%\firmware\NetworkManager.h" (
    echo [FAIL] Header legado firmware\NetworkManager.h ainda existe ^(conflito ESP32 Core 3.x^)!
    set /a FAIL_COUNT+=1
)

if exist "%REPO_ROOT%\firmware\config_secrets.h" (
    echo [OK]   firmware\config_secrets.h configurado localmente.
    set /a PASS_COUNT+=1
) else (
    echo [WARN] firmware\config_secrets.h ausente. Execute scripts\provision-esp32.cmd antes de gravar os ESP32.
    set /a WARN_COUNT+=1
)

if exist "%REPO_ROOT%\frontend\public\models\robot-crowd.glb" (
    echo [OK]   Asset 3D offline presente ^(robot-crowd.glb^).
    set /a PASS_COUNT+=1
) else (
    echo [FAIL] Asset robot-crowd.glb ausente!
    set /a FAIL_COUNT+=1
)

if exist "%REPO_ROOT%\frontend\public\fonts\Inter-Regular.woff2" (
    echo [OK]   Fontes .woff2 offline presentes em frontend\public\fonts\.
    set /a PASS_COUNT+=1
) else (
    echo [WARN] Fontes .woff2 nao encontradas em frontend\public\fonts\ ^(usando fallback de fonte do sistema^).
    set /a WARN_COUNT+=1
)

echo.
echo ============================================================================
echo   RESUMO DIAGNOSTICO: %PASS_COUNT% OK ^| %WARN_COUNT% WARN ^| %FAIL_COUNT% FAIL
echo ============================================================================

if %FAIL_COUNT% gtr 0 exit /b 1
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

:ReportTool
set "_LABEL=%~1"
set "_PATH=%~2"
set "_MODE=%~3"
if not "!_PATH!"=="" (
    echo [OK]   !_LABEL!: !_PATH!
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
    echo [OK]   Porta %_PORT% ^(!_NAME!^) em escuta ^(PID: !_PID!^).
    set "%_OUT_FLAG%=1"
    set /a PASS_COUNT+=1
) else (
    echo [INFO] Porta %_PORT% ^(!_NAME!^) livre.
    set "%_OUT_FLAG%=0"
)
exit /b 0
