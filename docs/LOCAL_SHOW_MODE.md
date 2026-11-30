# Local Show Mode — Guia Operacional

> **ADR-029** · Arena Voice POC · Branch: `feat/phase5-live-show-experience`

## O que é o Local Show Mode?

O Local Show Mode permite executar o Arena Voice integralmente em uma rede Wi-Fi local (LAN), sem acesso à internet. Um notebook Windows atua como servidor central, executando Backend, PostgreSQL e Frontend localmente. Os cinco dispositivos ESP32 se conectam à mesma rede Wi-Fi e se comunicam diretamente com o servidor local.

```
ESP32 (×5)
    ↓ Wi-Fi LAN
Notebook Windows
    ├── Backend :5000 (ASP.NET Core)
    ├── Frontend :5173 (Vite / React)
    └── PostgreSQL :5432
```

## Pré-requisitos

- Notebook Windows com as ferramentas portáteis instaladas
- Roteador Wi-Fi 2.4GHz (ou hotspot do notebook)
- 5 ESP32 com firmware v0.6.0+ e `config_secrets.h` configurado
- PostgreSQL, .NET 10 e Node.js disponíveis

## Inicialização

### 1. Iniciar o ambiente completo

```cmd
scripts\start-arena.cmd
```

O script iniciará PostgreSQL, Backend e Frontend automaticamente.

### 2. Ativar Local Show Mode no Backend

Defina a variável de ambiente antes de iniciar o backend:

```cmd
set ARENA_SHOW_MODE=local
set ARENA_DEVICE_API_KEY=sua-chave-aqui
scripts\start-arena.cmd
```

### 3. Verificar o endereço IP do notebook

```cmd
ipconfig
```

Anote o endereço IPv4 da interface Wi-Fi (ex: `192.168.1.100`).

### 4. Configurar os ESP32

Edite `firmware/config_secrets.h` em cada dispositivo:

```cpp
#define WIFI_SSID "ArenaVoice-Palco"
#define WIFI_PASSWORD "sua-senha-wifi"
#define BACKEND_FALLBACK_IP "192.168.1.100"  // IP do notebook
#define CHAIR_ID 1  // 1 a 5 (único por dispositivo)
#define DEVICE_API_KEY "sua-chave-aqui"  // Mesmo valor de ARENA_DEVICE_API_KEY
```

## Endpoints do Device Registry

| Endpoint | Método | Auth | Descrição |
|----------|--------|------|-----------|
| `/api/devices/status` | GET | Pública | Status do show mode |
| `/api/devices/initialize` | POST | X-Device-Key | Handshake ESP32 |
| `/api/devices/heartbeat` | POST | X-Device-Key | Heartbeat periódico |
| `/api/devices` | GET | Operator/Admin JWT | Lista dispositivos |

## Simulador ESP32

Para testar sem hardware físico:

```cmd
set ARENA_DEVICE_API_KEY=sua-chave-aqui
node tests\simulate-esp32-devices.js http://localhost:5000
```

Cenários disponíveis: `health`, `showMode`, `handshake`, `allHandshakes`, `idempotentHandshake`, `invalidChairId`, `heartbeat`, `heartbeatUnknown`, `deviceListAuth`, `voteSimulation`, `simultaneousVotes`, `authFailure`, `heartbeatCycle`, `deviceRegistryPersistence`

## Testes de Validação

```cmd
set BACKEND_URL=http://localhost:5000
set ARENA_DEVICE_API_KEY=sua-chave-aqui
node tests\test-device-management.cjs
node tests\test-local-mode-integration.cjs
node tests\test-offline-audit.cjs
```

## Monitor de Dispositivos

Acesse o Cockpit do Operador e clique na aba **Dispositivos** para visualizar:

- Status de cada ESP32 (READY / PENDING / OFFLINE)
- Endereço IP, MAC, firmware e RSSI
- Uptime e último heartbeat

## Segurança

- `DEVICE_API_KEY` **nunca** deve ser commitada. Use `config_secrets.h` (no `.gitignore`)
- O `ARENA_DEVICE_API_KEY` no backend deve ser definido via variável de ambiente
- Dispositivos OFFLINE por mais de 30s são marcados automaticamente

## Troubleshooting

| Sintoma | Causa provável | Solução |
|---------|---------------|---------|
| ESP32 retorna 401 | `DEVICE_API_KEY` incorreta | Verificar config_secrets.h e ARENA_DEVICE_API_KEY |
| mDNS não resolve | Roteador bloqueando multicast | Usar `BACKEND_FALLBACK_IP` |
| Frontend não acessível de outro dispositivo | `host: true` não configurado | Verificar vite.config.js |
| Dispositivo aparece OFFLINE | Heartbeat interrompido | Verificar conexão Wi-Fi do ESP32 |
