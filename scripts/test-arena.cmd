@echo off
setlocal enabledelayedexpansion

set "REPO_ROOT=%~dp0.."
for %%I in ("%REPO_ROOT%") do set "REPO_ROOT=%%~fI"
set "ENV_FILE=%REPO_ROOT%\.env"

set /a STEP_PASS=0
set /a STEP_FAIL=0
set /a STEP_SKIP=0

echo ============================================================================
echo   ARENA VOICE POC - SUITE AUTOMATIZADA DE DIAGNOSTICO E TESTES (CMD)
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

call :ResolveTool DOTNET_CMD dotnet DOTNET_EXE "%REPO_ROOT%\devtools\portable\dotnet\dotnet.exe" "%REPO_ROOT%\..\devtools\portable\dotnet\dotnet.exe"
call :ResolveTool NODE_CMD node NODE_EXE "%REPO_ROOT%\devtools\portable\node\node.exe" "%REPO_ROOT%\..\devtools\portable\node\node.exe"
call :ResolveTool NPM_CMD npm.cmd NPM_EXE "%REPO_ROOT%\devtools\portable\node\npm.cmd" "%REPO_ROOT%\..\devtools\portable\node\npm.cmd"
call :ResolveTool PG_ISREADY_CMD pg_isready PG_ISREADY_EXE "%REPO_ROOT%\devtools\portable\pgsql\bin\pg_isready.exe" "%REPO_ROOT%\..\devtools\portable\pgsql\bin\pg_isready.exe"
call :ResolveTool CURL_CMD curl CURL_EXE "%SystemRoot%\System32\curl.exe" ""

if not defined DOTNET_CMD (
    echo [FAIL] dotnet.exe nao encontrado!
    exit /b 1
)
if not defined NODE_CMD (
    echo [FAIL] node.exe nao encontrado!
    exit /b 1
)
if not defined NPM_CMD (
    echo [FAIL] npm.cmd nao encontrado!
    exit /b 1
)

for %%D in ("%NODE_CMD%") do set "NODE_DIR=%%~dpD"
for %%D in ("%DOTNET_CMD%") do set "DOTNET_DIR=%%~dpD"
set "PATH=%NODE_DIR%;%DOTNET_DIR%;%PATH%"
if not defined ARENA_DEVICE_API_KEY set "ARENA_DEVICE_API_KEY=test-device-key"

echo.
echo [1/8] Backend Build ^(dotnet build --no-restore^)...
"%DOTNET_CMD%" build "%REPO_ROOT%\backend\ArenaVoicePocBackend.csproj" --no-restore
if !ERRORLEVEL! equ 0 (
    echo [PASS] Backend Build concluido sem erros.
    set /a STEP_PASS+=1
) else (
    echo [FAIL] Backend Build falhou!
    set /a STEP_FAIL+=1
)

echo.
echo [2/8] Frontend Build ^(vite build^)...
call "%NPM_CMD%" --prefix "%REPO_ROOT%\frontend" run build
if !ERRORLEVEL! equ 0 (
    echo [PASS] Frontend Build concluido sem erros.
    set /a STEP_PASS+=1
) else (
    echo [FAIL] Frontend Build falhou!
    set /a STEP_FAIL+=1
)

echo.
echo [3/8] Suite 5D.1 - Sound Catalog ^& Sound Map...
"%NODE_CMD%" "%REPO_ROOT%\tests\test-sound-map.cjs"
if !ERRORLEVEL! equ 0 (
    echo [PASS] test-sound-map.cjs aprovado.
    set /a STEP_PASS+=1
) else (
    echo [FAIL] test-sound-map.cjs falhou!
    set /a STEP_FAIL+=1
)

echo.
echo [4/8] Suite 5D.2 - AudioEngine...
"%NODE_CMD%" "%REPO_ROOT%\tests\test-audio-engine.cjs"
if !ERRORLEVEL! equ 0 (
    echo [PASS] test-audio-engine.cjs aprovado.
    set /a STEP_PASS+=1
) else (
    echo [FAIL] test-audio-engine.cjs falhou!
    set /a STEP_FAIL+=1
)

echo.
echo [5/8] Suite 5D.4/5D.6 - ExperienceEventBus ^& Audio Integration...
"%NODE_CMD%" "%REPO_ROOT%\tests\test-experience-audio-integration.cjs"
if !ERRORLEVEL! equ 0 (
    echo [PASS] test-experience-audio-integration.cjs aprovado.
    set /a STEP_PASS+=1
) else (
    echo [FAIL] test-experience-audio-integration.cjs falhou!
    set /a STEP_FAIL+=1
)

echo.
echo [6/8] Suite Local Show Mode - Offline Resource Audit...
"%NODE_CMD%" "%REPO_ROOT%\tests\test-offline-audit.cjs"
if !ERRORLEVEL! equ 0 (
    echo [PASS] test-offline-audit.cjs aprovado.
    set /a STEP_PASS+=1
) else (
    echo [FAIL] test-offline-audit.cjs falhou!
    set /a STEP_FAIL+=1
)

echo.
echo [7/8] Suite Fase 5E - Plateia 3D, GLB e EventBus...
"%NODE_CMD%" "%REPO_ROOT%\tests\test-phase5e-audience.cjs"
if !ERRORLEVEL! equ 0 (
    echo [PASS] test-phase5e-audience.cjs aprovado.
    set /a STEP_PASS+=1
) else (
    echo [FAIL] test-phase5e-audience.cjs falhou!
    set /a STEP_FAIL+=1
)

echo.
echo [8/8] Suites Live Backend ^(5D.3, 5D.7, Device Management, Local Mode ^& Simulador ESP32^)...
set "BE_ALIVE=0"
if defined CURL_CMD (
    "%CURL_CMD%" -fsS --max-time 2 http://127.0.0.1:5000/health >nul 2>&1
    if !ERRORLEVEL! equ 0 set "BE_ALIVE=1"
)

if "!BE_ALIVE!"=="1" (
    set "ARENA_API_URL=http://127.0.0.1:5000"
    set "BACKEND_URL=http://127.0.0.1:5000"
    "%NODE_CMD%" "%REPO_ROOT%\tests\test-sound-library-backend.cjs"
    if !ERRORLEVEL! equ 0 (
        echo [PASS] test-sound-library-backend.cjs aprovado.
        set /a STEP_PASS+=1
    ) else (
        echo [FAIL] test-sound-library-backend.cjs falhou!
        set /a STEP_FAIL+=1
    )

    "%NODE_CMD%" "%REPO_ROOT%\tests\test-full-show-rehearsal.cjs"
    if !ERRORLEVEL! equ 0 (
        echo [PASS] test-full-show-rehearsal.cjs aprovado.
        set /a STEP_PASS+=1
    ) else (
        echo [FAIL] test-full-show-rehearsal.cjs falhou!
        set /a STEP_FAIL+=1
    )

    "%NODE_CMD%" "%REPO_ROOT%\tests\test-device-management.cjs"
    if !ERRORLEVEL! equ 0 (
        echo [PASS] test-device-management.cjs aprovado.
        set /a STEP_PASS+=1
    ) else (
        echo [FAIL] test-device-management.cjs falhou!
        set /a STEP_FAIL+=1
    )

    "%NODE_CMD%" "%REPO_ROOT%\tests\test-local-mode-integration.cjs"
    if !ERRORLEVEL! equ 0 (
        echo [PASS] test-local-mode-integration.cjs aprovado.
        set /a STEP_PASS+=1
    ) else (
        echo [FAIL] test-local-mode-integration.cjs falhou!
        set /a STEP_FAIL+=1
    )

    "%NODE_CMD%" "%REPO_ROOT%\tests\simulate-esp32-devices.js" http://127.0.0.1:5000
    if !ERRORLEVEL! equ 0 (
        echo [PASS] simulate-esp32-devices.js aprovado.
        set /a STEP_PASS+=1
    ) else (
        echo [FAIL] simulate-esp32-devices.js falhou!
        set /a STEP_FAIL+=1
    )
) else (
    echo [WARN] Backend offline em http://127.0.0.1:5000. Suites Live puladas.
    echo [INFO] Execute scripts\start-arena.cmd e rode novamente scripts\test-arena.cmd para validar E2E.
    set /a STEP_SKIP+=5
)

echo.
echo ============================================================================
echo   RESUMO DOS TESTES: %STEP_PASS% PASS ^| %STEP_SKIP% SKIP ^| %STEP_FAIL% FAIL
echo ============================================================================

if %STEP_FAIL% gtr 0 exit /b 1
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
