# Network Setup — Local Show Mode

> Guia de configuração de rede para operação offline do Arena Voice POC

## Topologia Recomendada

```
[Roteador Wi-Fi 2.4GHz]
        |
    ┌───┴──────────────────────────────────────────┐
    │                     LAN                       │
    │                                               │
  Notebook Windows          ESP32 × 5          Dispositivos
  (Servidor Central)     (Cadeiras #1-#5)     (Tablets/Celular)
  192.168.X.100           192.168.X.101-105   192.168.X.200+
```

## Configuração do Roteador

### Checklist Obrigatório

- [ ] SSID de rede dedicada configurado (ex: `ArenaVoice-Palco`)
- [ ] Frequência **2.4 GHz** (ESP32 não suporta 5 GHz)
- [ ] DHCP ativo
- [ ] **mDNS / Bonjour** não bloqueado (ou usar fallback IP)
- [ ] Isolamento de cliente **desabilitado** (dispositivos devem se comunicar)
- [ ] Firewall interno **desabilitado** ou com regras permissivas

### Portas que devem estar abertas (notebook)

| Porta | Protocolo | Serviço |
|-------|-----------|---------|
| 5000 | TCP | Backend ASP.NET Core |
| 5173 | TCP | Frontend Vite |
| 5432 | TCP | PostgreSQL (somente localhost) |
| 5353 | UDP | mDNS (opcional — fallback disponível) |

## Configuração do Firewall Windows

Execute como administrador:

```cmd
netsh advfirewall firewall add rule name="Arena Voice Backend" dir=in action=allow protocol=TCP localport=5000
netsh advfirewall firewall add rule name="Arena Voice Frontend" dir=in action=allow protocol=TCP localport=5173
```

## Configuração do ESP32

Cada ESP32 deve ter um `config_secrets.h` único:

```cpp
// Cadeira #1 — Jurada 1
#define WIFI_SSID "ArenaVoice-Palco"
#define WIFI_PASSWORD "senha-da-rede"
#define MDNS_TARGET_HOST "arena-voice"      // Hostname mDNS do notebook
#define BACKEND_FALLBACK_IP "192.168.1.100" // IP fixo do notebook (fallback)
#define BACKEND_PORT 5000
#define CHAIR_ID 1
#define DEVICE_API_KEY "chave-compartilhada"
```

**Importante:** `CHAIR_ID` deve ser único (1-5) em cada dispositivo.

## IP Fixo para o Notebook (Recomendado)

Configure IP fixo no adaptador Wi-Fi do notebook para garantir que o `BACKEND_FALLBACK_IP` dos ESP32 sempre corresponda:

1. Painel de Controle → Rede → Adaptador Wi-Fi → Propriedades
2. IPv4 → IP Fixo: `192.168.1.100` (ou conforme sua sub-rede)
3. Máscara: `255.255.255.0`
4. Gateway: IP do roteador (ex: `192.168.1.1`)

## Diagnóstico de Rede

```cmd
scripts\diagnose-arena.cmd
```

Verifica:
- Status do PostgreSQL
- Backend acessível em :5000
- Frontend acessível em :5173
- Conectividade de rede

## Hotspot Wi-Fi no próprio Notebook

Se não houver roteador disponível, o notebook pode atuar como hotspot:

1. Configurações → Rede → Hotspot Móvel → Ativar
2. Definir SSID e senha
3. Usar o IP do adaptador de hotspot como `BACKEND_FALLBACK_IP`
4. Verificar IP via `ipconfig` → "Adaptador Local sem Fio"
