# =============================================================================
# Arena Voice POC - Simulador Disparo ESP32 (com suporte X-Device-Key)
# =============================================================================

param(
    [int]$ChairId = 1,
    [string]$HostUrl = "",
    [string]$DeviceKey = ""
)

$repoRoot = (Resolve-Path "$PSScriptRoot\..").Path
$envFile = Join-Path $repoRoot ".env"

function Get-DotEnvVal([string]$name) {
    if (Test-Path $envFile) {
        foreach ($line in Get-Content $envFile) {
            $trimmed = $line.Trim()
            if ($trimmed -and -not $trimmed.StartsWith("#") -and $trimmed.Contains("=")) {
                $parts = $trimmed.Split("=", 2)
                if ($parts[0].Trim() -eq $name) {
                    return $parts[1].Trim().Trim('"').Trim("'")
                }
            }
        }
    }
    return ""
}

if (-not $HostUrl) {
    $HostUrl = Get-DotEnvVal "VITE_BACKEND_URL"
}
if (-not $HostUrl) {
    $HostUrl = "http://localhost:5000"
}

if (-not $DeviceKey) {
    $DeviceKey = $env:ARENA_DEVICE_API_KEY
}
if (-not $DeviceKey) {
    $DeviceKey = Get-DotEnvVal "ARENA_DEVICE_API_KEY"
}

$HostUrl = $HostUrl.TrimEnd('/')
$endpoint = "$HostUrl/api/chair-press"
$payload = @{
    chairId = $ChairId
    source  = "SIMULATOR_PS1"
} | ConvertTo-Json

$headers = @{}
if ($DeviceKey) {
    $headers["X-Device-Key"] = $DeviceKey
}

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "  ARENA VOICE POC - SIMULADOR DISPARO ESP32" -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host " Destino:    $endpoint"
Write-Host " Cadeira:    #$ChairId"
Write-Host " Auth Key:   $(if ($DeviceKey) { 'configurada (oculta)' } else { 'AUSENTE (pode retornar 401)' })"
Write-Host " Payload:    $payload"
Write-Host " Disparando requisicao HTTP POST..." -ForegroundColor Yellow

try {
    $inicio = Get-Date
    $response = Invoke-RestMethod -Uri $endpoint -Method Post -Body $payload -ContentType "application/json" -Headers $headers
    $fim = Get-Date
    $duracao = [math]::Round(($fim - $inicio).TotalMilliseconds, 2)

    Write-Host "`n>>> [SUCESSO] Resposta HTTP 200 recebida em $($duracao)ms!" -ForegroundColor Green
    $response | Format-List
} catch {
    Write-Host "`n>>> [FALHA] Erro ao comunicar com o backend:" -ForegroundColor Red
    Write-Host $_.Exception.Message -ForegroundColor Red
    exit 1
}
