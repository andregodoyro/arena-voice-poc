@echo off
setlocal enabledelayedexpansion

set "REPO_ROOT=%~dp0.."
for %%I in ("%REPO_ROOT%") do set "REPO_ROOT=%%~fI"
set "FW_DIR=%REPO_ROOT%\firmware"
set "ENV_FILE=%REPO_ROOT%\.env"
set "SKETCH_DIR=%USERPROFILE%\Documents\sketch"

echo ============================================================================
echo   ARENA VOICE POC - PROVISIONAMENTO LOCAL DE ESP32 (config_secrets.h)
echo ============================================================================
echo [INFO] Gera firmware\config_secrets.h (nao versionado no Git) para uma cadeira
echo        de 1 a 5 e sincroniza opcionalmente com %SKETCH_DIR%.
echo.

rem Carregar ARENA_DEVICE_API_KEY do .env se existir (sem imprimir)
if exist "%ENV_FILE%" (
    for /f "usebackq eol=# tokens=1,* delims==" %%A in ("%ENV_FILE%") do (
        set "K=%%~A"
        set "V=%%~B"
        for /f "tokens=* delims= " %%K in ("!K!") do set "K=%%K"
        if /I "!K!"=="ARENA_DEVICE_API_KEY" (
            set "V=!V:"=!"
            if "!V:~0,1!"=="'" if "!V:~-1!"=="'" set "V=!V:~1,-1!"
            if not defined ARENA_DEVICE_API_KEY set "ARENA_DEVICE_API_KEY=!V!"
        )
    )
)

rem Detectar IP LAN sugerido
set "SUGGESTED_IP=192.168.1.100"
for /f "usebackq delims=" %%I in (`powershell -NoProfile -Command "$ips = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object { $_.IPAddress -ne '127.0.0.1' -and $_.IPAddress -notlike '169.254.*' -and $_.InterfaceAlias -notmatch 'vEthernet|WSL|Hyper-V|VirtualBox|VMware|Docker|Loopback' } | Sort-Object @{Expression={if($_.InterfaceAlias -match 'Wi-Fi|WLAN|Wireless'){0}elseif($_.InterfaceAlias -match 'Ethernet'){1}else{2}}}, InterfaceMetric; if($ips){ $ips[0].IPAddress }" 2^>nul`) do (
    set "SUGGESTED_IP=%%I"
)

set /p "CHAIR_ID=Numero da cadeira (1 a 5) [1]: "
if not defined CHAIR_ID set "CHAIR_ID=1"

set /p "WIFI_SSID=SSID Wi-Fi 2.4 GHz [ArenaVoice-Palco]: "
if not defined WIFI_SSID set "WIFI_SSID=ArenaVoice-Palco"

for /f "usebackq delims=" %%P in (`powershell -NoProfile -Command "$sec = Read-Host 'Senha do Wi-Fi (entrada oculta)' -AsSecureString; $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec); try { [Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }"`) do (
    set "WIFI_PASSWORD=%%P"
)
if not defined WIFI_PASSWORD (
    echo [FAIL] Senha do Wi-Fi nao informada.
    exit /b 1
)

set /p "BACKEND_IP=IP LAN do notebook [%SUGGESTED_IP%]: "
if not defined BACKEND_IP set "BACKEND_IP=%SUGGESTED_IP%"

set "KEY_PROMPT=Device API Key (deixe vazio para usar ARENA_DEVICE_API_KEY do .env)"
if not defined ARENA_DEVICE_API_KEY set "KEY_PROMPT=Device API Key (gerada em /admin ou definida no .env)"
for /f "usebackq delims=" %%K in (`powershell -NoProfile -Command "$sec = Read-Host '%KEY_PROMPT% (entrada oculta)' -AsSecureString; $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec); try { [Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }"`) do (
    set "INPUT_KEY=%%K"
)
if defined INPUT_KEY set "DEVICE_KEY=!INPUT_KEY!"
if not defined DEVICE_KEY if defined ARENA_DEVICE_API_KEY set "DEVICE_KEY=!ARENA_DEVICE_API_KEY!"
if not defined DEVICE_KEY (
    echo [FAIL] Nenhuma Device API Key informada ou encontrada no .env.
    exit /b 1
)

powershell -NoProfile -Command ^
  "$out = @(" ^
  "  '#pragma once'," ^
  "  '// Gerado localmente por scripts\provision-esp32.cmd (NAO commitar)'," ^
  "  '#define WIFI_SSID     \"' + $env:WIFI_SSID + '\"'," ^
  "  '#define WIFI_PASSWORD \"' + $env:WIFI_PASSWORD + '\"'," ^
  "  '#define MDNS_TARGET_HOST \"arena-voice\"'," ^
  "  '#define BACKEND_FALLBACK_IP \"' + $env:BACKEND_IP + '\"'," ^
  "  '#define BACKEND_PORT 5000'," ^
  "  '#define CHAIR_ID ' + $env:CHAIR_ID," ^
  "  '#define DEVICE_API_KEY \"' + $env:DEVICE_KEY + '\"'" ^
  ");" ^
  "Set-Content -Path '%FW_DIR%\config_secrets.h' -Value $out -Encoding UTF8"

set "WIFI_PASSWORD="
set "INPUT_KEY="
set "DEVICE_KEY="

if %ERRORLEVEL% neq 0 (
    echo [FAIL] Erro ao gravar firmware\config_secrets.h
    exit /b 1
)
echo [OK]   Arquivo firmware\config_secrets.h atualizado para Cadeira #%CHAIR_ID% (IP fallback: %BACKEND_IP%).

set /p "DO_SYNC=Sincronizar firmware\*.ino e *.h para %SKETCH_DIR% agora? (S/N) [S]: "
if not defined DO_SYNC set "DO_SYNC=S"
if /I "%DO_SYNC%"=="S" (
    if not exist "%SKETCH_DIR%" mkdir "%SKETCH_DIR%"
    if exist "%SKETCH_DIR%\NetworkManager.h" (
        del /q "%SKETCH_DIR%\NetworkManager.h"
        echo [INFO] Removido header legado NetworkManager.h de %SKETCH_DIR%.
    )
    copy /Y "%FW_DIR%\*.ino" "%SKETCH_DIR%\" >nul
    copy /Y "%FW_DIR%\*.h" "%SKETCH_DIR%\" >nul
    echo [OK]   Arquivos sincronizados em %SKETCH_DIR%\ (pronto para compilar no Arduino IDE).
)

exit /b 0
