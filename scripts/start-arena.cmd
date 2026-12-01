@echo off
setlocal enabledelayedexpansion

set "REPO_ROOT=%~dp0.."
for %%I in ("%REPO_ROOT%") do set "REPO_ROOT=%%~fI"
set "ENV_FILE=%REPO_ROOT%\.env"
set "RUNTIME_DIR=%TEMP%\arena-voice-runtime"
set "OPEN_BROWSER=0"
set "MODE_ARG="
set "RUN_CHECK=0"

for %%A in (%*) do (
    if /I "%%~A"=="--open" set "OPEN_BROWSER=1"
    if /I "%%~A"=="--local" set "MODE_ARG=local"
    if /I "%%~A"=="--cloud" set "MODE_ARG=cloud"
    if /I "%%~A"=="--check" set "RUN_CHECK=1"
)

if not exist "%RUNTIME_DIR%" mkdir "%RUNTIME_DIR%"

echo ============================================================================
echo   ARENA VOICE POC - INICIALIZACAO UNIFICADA LOCAL SHOW MODE (CMD)
echo ============================================================================
echo [INFO] Repositorio: %REPO_ROOT%

rem 1. Carregar .env se existir (sem sobrescrever variaveis ja definidas no ambiente)
if exist "%ENV_FILE%" (
    echo [INFO] Carregando configuracao de .env ^(valores secretos ocultos^).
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
    echo [WARN] Arquivo .env nao encontrado na raiz. Copie .env.example para .env para configurar secrets.
)

if defined MODE_ARG set "ARENA_SHOW_MODE=%MODE_ARG%"
if not defined ARENA_SHOW_MODE set "ARENA_SHOW_MODE=local"
if /I "%ARENA_SHOW_MODE%"=="local" set "VITE_SHOW_MODE=local"

echo [INFO] Modo de operacao: %ARENA_SHOW_MODE%

rem 2. Descobrir executaveis portateis ou no PATH
call :ResolveTool DOTNET_CMD dotnet DOTNET_EXE "%REPO_ROOT%\devtools\portable\dotnet\dotnet.exe" "%REPO_ROOT%\..\devtools\portable\dotnet\dotnet.exe"
call :ResolveTool NODE_CMD node NODE_EXE "%REPO_ROOT%\devtools\portable\node\node.exe" "%REPO_ROOT%\..\devtools\portable\node\node.exe"
call :ResolveTool NPM_CMD npm.cmd NPM_EXE "%REPO_ROOT%\devtools\portable\node\npm.cmd" "%REPO_ROOT%\..\devtools\portable\node\npm.cmd"
call :ResolveTool PG_ISREADY_CMD pg_isready PG_ISREADY_EXE "%REPO_ROOT%\devtools\portable\pgsql\bin\pg_isready.exe" "%REPO_ROOT%\..\devtools\portable\pgsql\bin\pg_isready.exe"
call :ResolveTool PG_CTL_CMD pg_ctl PG_CTL_EXE "%REPO_ROOT%\devtools\portable\pgsql\bin\pg_ctl.exe" "%REPO_ROOT%\..\devtools\portable\pgsql\bin\pg_ctl.exe"
call :ResolveTool CURL_CMD curl CURL_EXE "%SystemRoot%\System32\curl.exe" ""

if not defined DOTNET_CMD (
    echo [FAIL] .NET SDK nao encontrado. Execute scripts\check-arena.cmd.
    exit /b 1
)
if not defined NODE_CMD (
    echo [FAIL] Node.js nao encontrado. Execute scripts\check-arena.cmd.
    exit /b 1
)
if not defined NPM_CMD (
    echo [FAIL] npm.cmd nao encontrado. Execute scripts\check-arena.cmd.
    exit /b 1
)
if not defined CURL_CMD (
    echo [FAIL] curl.exe nao encontrado no sistema.
    exit /b 1
)

for %%D in ("%NODE_CMD%") do set "NODE_DIR=%%~dpD"
for %%D in ("%DOTNET_CMD%") do set "DOTNET_DIR=%%~dpD"
set "PATH=%NODE_DIR%;%DOTNET_DIR%;%PATH%"

rem 3. Validacao segura de secrets obrigatorios (nunca exibe valores)
if not defined JWT_SECRET (
    echo [WARN] JWT_SECRET nao definida no .env ^(backend usara fallback local de desenvolvimento^).
) else (
    echo [OK]   JWT_SECRET configurada.
)
if not defined ARENA_DEVICE_API_KEY (
    echo [WARN] ARENA_DEVICE_API_KEY nao definida no .env!
    echo        Se nao houver chave rotacionada no banco, os ESP32 receberao HTTP 401.
    echo        Configure ARENA_DEVICE_API_KEY no .env ou gere uma chave em /admin ^> Credenciais.
) else (
    echo [OK]   ARENA_DEVICE_API_KEY configurada.
)

rem 4. Descobrir IP LAN prioritario (Wi-Fi / Ethernet real, ignorando adaptadores virtuais e 169.254.x.x)
set "LAN_IP="
for /f "usebackq delims=" %%I in (`powershell -NoProfile -Command "$ips = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object { $_.IPAddress -ne '127.0.0.1' -and $_.IPAddress -notlike '169.254.*' -and $_.InterfaceAlias -notmatch 'vEthernet|WSL|Hyper-V|VirtualBox|VMware|Docker|Loopback' } | Sort-Object @{Expression={if($_.InterfaceAlias -match 'Wi-Fi|WLAN|Wireless'){0}elseif($_.InterfaceAlias -match 'Ethernet'){1}else{2}}}, InterfaceMetric; if($ips){ $ips[0].IPAddress }" 2^>nul`) do (
    if not defined LAN_IP set "LAN_IP=%%I"
)
if not defined LAN_IP (
    for /f "tokens=2 delims=:" %%I in ('ipconfig ^| findstr /R /C:"IPv4"') do (
        for /f "tokens=* delims= " %%J in ("%%I") do (
            if not defined LAN_IP set "LAN_IP=%%J"
        )
    )
)
if not defined LAN_IP set "LAN_IP=127.0.0.1"
echo [INFO] IP LAN detectado para ESP32 e tablets: %LAN_IP%

rem 5. PostgreSQL
set "EFF_STORAGE=postgres"
if defined ARENA_STORAGE set "EFF_STORAGE=%ARENA_STORAGE%"
if defined ARENA_STORAGE_ENGINE set "EFF_STORAGE=%ARENA_STORAGE_ENGINE%"

if /I "%EFF_STORAGE%"=="memory" (
    echo [INFO] Modo memoria ativo ^(%EFF_STORAGE%^). PostgreSQL nao sera iniciado.
) else (
    echo.
    echo [1/3] Verificando PostgreSQL ^(127.0.0.1:5432^)...
    set "PG_READY=0"
    if defined PG_ISREADY_CMD (
        "%PG_ISREADY_CMD%" -h 127.0.0.1 -p 5432 >nul 2>&1
        if !ERRORLEVEL! equ 0 set "PG_READY=1"
    )
    if "!PG_READY!"=="1" (
        echo [OK]   PostgreSQL ja esta em execucao.
    ) else (
        set "PG_DATA_DIR="
        if exist "%REPO_ROOT%\devtools\portable\pgsql\data" set "PG_DATA_DIR=%REPO_ROOT%\devtools\portable\pgsql\data"
        if not defined PG_DATA_DIR if exist "%REPO_ROOT%\..\devtools\portable\pgsql\data" set "PG_DATA_DIR=%REPO_ROOT%\..\devtools\portable\pgsql\data"
        if not defined PG_CTL_CMD (
            echo [FAIL] PostgreSQL offline e pg_ctl.exe nao encontrado!
            exit /b 1
        )
        if not defined PG_DATA_DIR (
            echo [FAIL] PostgreSQL offline e pasta data nao encontrada!
            exit /b 1
        )
        for %%P in ("!PG_DATA_DIR!\..") do set "PG_LOG=%%~fP\logfile.log"
        echo [INFO] Iniciando PostgreSQL Portable...
        "%PG_CTL_CMD%" -D "!PG_DATA_DIR!" -l "!PG_LOG!" start >nul 2>&1
        echo 1>"%RUNTIME_DIR%\postgres.started_by_arena"
        set /a PG_WAIT=0
        :WaitPgLoop
        if !PG_WAIT! geq 20 (
            echo [FAIL] Timeout aguardando PostgreSQL responder em 127.0.0.1:5432.
            exit /b 1
        )
        "%PG_ISREADY_CMD%" -h 127.0.0.1 -p 5432 >nul 2>&1
        if !ERRORLEVEL! equ 0 (
            echo [OK]   PostgreSQL pronto em 127.0.0.1:5432.
        ) else (
            set /a PG_WAIT+=1
            ping -n 2 127.0.0.1 >nul
            goto :WaitPgLoop
        )
    )
)

rem 6. Backend (.NET — escuta em 0.0.0.0:5000 e aplica migrations automaticamente)
echo.
echo [2/3] Verificando Backend ^(.NET - porta 5000^)...
if not defined BACKEND_HOST set "BACKEND_HOST=0.0.0.0"
set "BE_UP=0"
for /f "tokens=5" %%P in ('netstat -ano 2^>nul ^| findstr /R /C:":5000 .*LISTENING"') do set "BE_UP=1"
if "!BE_UP!"=="1" (
    echo [INFO] Porta 5000 ja esta em uso. Verificando /health...
    "%CURL_CMD%" -fsS --max-time 3 http://127.0.0.1:5000/health >nul 2>&1
    if !ERRORLEVEL! equ 0 (
        echo [OK]   Backend ja esta ativo e saudavel ^(nao duplicado^).
    ) else (
        echo [FAIL] Porta 5000 ocupada por processo que nao responde /health!
        exit /b 1
    )
) else (
    echo [INFO] Iniciando Backend em segundo plano ^(migrations automaticas no boot^)...
    start "ArenaVoice-Backend" /MIN cmd /c ""%DOTNET_CMD%" run --project "%REPO_ROOT%\backend\ArenaVoicePocBackend.csproj" --no-restore > "%RUNTIME_DIR%\backend.log" 2>&1"
    echo 5000>"%RUNTIME_DIR%\backend.started"
    set /a BE_WAIT=0
    :WaitBeLoop
    if !BE_WAIT! geq 45 (
        echo [FAIL] Timeout aguardando Backend responder /health. Veja log: %RUNTIME_DIR%\backend.log
        exit /b 1
    )
    "%CURL_CMD%" -fsS --max-time 2 http://127.0.0.1:5000/health >nul 2>&1
    if !ERRORLEVEL! equ 0 (
        for /f "tokens=5" %%P in ('netstat -ano 2^>nul ^| findstr /R /C:":5000 .*LISTENING"') do (
            echo %%P>"%RUNTIME_DIR%\backend.pid"
        )
        echo [OK]   Backend saudavel em http://127.0.0.1:5000/health
    ) else (
        set /a BE_WAIT+=1
        ping -n 2 127.0.0.1 >nul
        goto :WaitBeLoop
    )
)

rem 7. Frontend (Vite — escuta em todas as interfaces na porta 5173)
echo.
echo [3/3] Verificando Frontend ^(Vite - porta 5173^)...
set "FE_UP=0"
for /f "tokens=5" %%P in ('netstat -ano 2^>nul ^| findstr /R /C:":5173 .*LISTENING"') do set "FE_UP=1"
if "!FE_UP!"=="1" (
    echo [OK]   Frontend ja esta ativo na porta 5173 ^(nao duplicado^).
) else (
    echo [INFO] Iniciando Frontend Vite em segundo plano ^(VITE_SHOW_MODE=%VITE_SHOW_MODE%^)...
    if /I "%ARENA_SHOW_MODE%"=="local" (
        set "VITE_BACKEND_URL=http://%LAN_IP%:5000"
    )
    start "ArenaVoice-Frontend" /MIN cmd /c "call "%NPM_CMD%" --prefix "%REPO_ROOT%\frontend" run dev > "%RUNTIME_DIR%\frontend.log" 2>&1"
    echo 5173>"%RUNTIME_DIR%\frontend.started"
    set /a FE_WAIT=0
    :WaitFeLoop
    if !FE_WAIT! geq 30 (
        echo [FAIL] Timeout aguardando Frontend responder na porta 5173. Veja log: %RUNTIME_DIR%\frontend.log
        exit /b 1
    )
    "%CURL_CMD%" -fsS --max-time 2 http://localhost:5173/ >nul 2>&1
    if !ERRORLEVEL! equ 0 (
        for /f "tokens=5" %%P in ('netstat -ano 2^>nul ^| findstr /R /C:":5173 .*LISTENING"') do (
            echo %%P>"%RUNTIME_DIR%\frontend.pid"
        )
        echo [OK]   Frontend pronto em http://localhost:5173
    ) else (
        set /a FE_WAIT+=1
        ping -n 2 127.0.0.1 >nul
        goto :WaitFeLoop
    )
)

echo.
echo ============================================================================
echo   ARENA VOICE POC INICIADA COM SUCESSO ^(Modo: %ARENA_SHOW_MODE%^)
echo ============================================================================
echo   Telao / Stage ^(Notebook^):   http://localhost:5173/stage
echo   Cockpit Operador:           http://localhost:5173/operator
echo   Central Admin / Seguranca:  http://localhost:5173/admin
echo   Acesso LAN ^(Tablets/PCs^):   http://%LAN_IP%:5173
echo   Backend Health Check:       http://127.0.0.1:5000/health
echo   Backend LAN ^(para ESP32^):   http://%LAN_IP%:5000
echo   Backend mDNS ^(para ESP32^):  http://arena-voice.local:5000
echo   SignalR Hub LAN:            http://%LAN_IP%:5000/hubs/arena-poc
echo   Logs em:                    %RUNTIME_DIR%
echo   Diagnostico completo:       scripts\check-arena.cmd
echo   Para encerrar com seguranca: scripts\stop-arena.cmd
echo ============================================================================

if "%RUN_CHECK%"=="1" call "%REPO_ROOT%\scripts\check-arena.cmd"
if "%OPEN_BROWSER%"=="1" start "" http://localhost:5173/operator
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
