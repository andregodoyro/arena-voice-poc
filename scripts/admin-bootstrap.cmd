@echo off
setlocal enabledelayedexpansion

set "REPO_ROOT=%~dp0.."
for %%I in ("%REPO_ROOT%") do set "REPO_ROOT=%%~fI"

echo ============================================================================
echo   ARENA VOICE POC - BOOTSTRAP / RECUPERACAO DE ADMINISTRADOR (LOCAL CLI)
echo ============================================================================
echo [INFO] Cria o primeiro Admin ou redefine a senha de um Admin/Operator/Viewer
echo        sem SQL manual e sem expor endpoints publicos.
echo.

call :ResolveTool DOTNET_CMD dotnet DOTNET_EXE "%REPO_ROOT%\devtools\portable\dotnet\dotnet.exe" "%REPO_ROOT%\..\devtools\portable\dotnet\dotnet.exe"
if not defined DOTNET_CMD (
    echo [FAIL] .NET SDK nao encontrado.
    exit /b 1
)

set "TARGET_ROLE=%~1"
if not defined TARGET_ROLE set "TARGET_ROLE=Admin"

set /p "TARGET_EMAIL=E-mail da conta [admin@arenavoice.local]: "
if not defined TARGET_EMAIL set "TARGET_EMAIL=admin@arenavoice.local"

set /p "TARGET_NAME=Nome de exibicao [Administrador Arena]: "
if not defined TARGET_NAME set "TARGET_NAME=Administrador Arena"

set "ARENA_BOOTSTRAP_PASSWORD="
for /f "usebackq delims=" %%P in (`powershell -NoProfile -Command "$sec = Read-Host 'Nova senha (>= 8 caracteres, entrada oculta)' -AsSecureString; $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec); try { [Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }"`) do (
    set "ARENA_BOOTSTRAP_PASSWORD=%%P"
)

if not defined ARENA_BOOTSTRAP_PASSWORD (
    echo [FAIL] Senha nao informada.
    exit /b 1
)

echo.
echo [INFO] Executando bootstrap local seguro no PostgreSQL...
"%DOTNET_CMD%" run --project "%REPO_ROOT%\backend\ArenaVoicePocBackend.csproj" --no-build -- --create-user --email "%TARGET_EMAIL%" --role "%TARGET_ROLE%" --name "%TARGET_NAME%"
set "RC=%ERRORLEVEL%"
set "ARENA_BOOTSTRAP_PASSWORD="

if %RC% neq 0 (
    echo [INFO] Tentando compilar e executar novamente...
    exit /b %RC%
)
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
