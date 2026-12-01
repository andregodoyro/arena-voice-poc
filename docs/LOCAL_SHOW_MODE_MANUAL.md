# Arena Voice POC — Manual Operacional (Local Show Mode 100% Offline)

> **Objetivo:** Operar o Arena Voice integralmente em rede Wi-Fi local **sem acesso à Internet**, usando um notebook Windows como servidor central (PostgreSQL + Backend .NET + Frontend Vite), roteador 2.4 GHz e os 5 botões físicos ESP32.  
> **Nota:** A infraestrutura online (Render / Vercel) permanece preservada no projeto e simplesmente não é utilizada durante a operação presencial offline.

---

## 1. Preparação Inicial (Antes do Evento)

### 1.1. Pré-requisitos no Notebook Servidor
- Ferramentas portáteis em `..\devtools\portable\` (ou no `PATH`): `.NET 10 SDK`, `Node.js`, `PostgreSQL 18`.
- **Arquivo `.env` na raiz do repositório** (copie `.env.example` para `.env`, nunca commite `.env`):
  - `ARENA_SHOW_MODE=local`
  - `ARENA_STORAGE_ENGINE=postgres`
  - `JWT_SECRET` *(string aleatória com >= 32 caracteres)*
  - `ARENA_DEVICE_API_KEY` *(chave compartilhada com os ESP32)*
  - `ARENA_ADMIN_PASSWORD` *(senha do Administrador)*
  - `ARENA_OPERATOR_PASSWORD` e `ARENA_VIEWER_PASSWORD` *(recomendado definir senhas próprias)*

### 1.2. Rede Local, Roteador 2.4 GHz (sem Internet) e IP do Notebook
1. Configure o roteador Wi-Fi em **2.4 GHz** (ESP32 não opera em 5 GHz), com DHCP ativo e **isolamento de cliente (AP Isolation) DESABILITADO** (para os ESP32 alcançarem o notebook).
2. **Não é necessário cabo WAN / Internet** no roteador.
3. **Reserva DHCP (Recomendado):** no painel do roteador, associe o MAC da placa Wi-Fi do notebook a um IP fixo na sub-rede (ex.: `192.168.1.100`). Assim, mesmo reiniciando tudo no dia do evento, o `BACKEND_FALLBACK_IP` dos ESP32 nunca muda.
4. **Firewall do Windows (executar CMD como Administrador uma única vez):**
   ```cmd
   netsh advfirewall firewall add rule name="Arena Voice Backend" dir=in action=allow protocol=TCP localport=5000
   netsh advfirewall firewall add rule name="Arena Voice Frontend" dir=in action=allow protocol=TCP localport=5173
   ```
   *(Certifique-se de que o perfil da rede Wi-Fi no Windows esteja como **Rede Privada**.)*

### 1.3. Criar / Recuperar Primeiro Administrador (Local CLI)
Caso seja a primeira inicialização ou tenha perdido a senha do Admin (não há SQL manual nem endpoint público):
```cmd
scripts\admin-bootstrap.cmd
```
*(O PostgreSQL precisa estar em execução — `scripts\start-arena.cmd` já sobe o banco automaticamente.)*

### 1.4. Provisionar e Gravar os 5 ESP32 (Arduino ESP32 Core 3.3.3)
1. Execute o assistente local para gerar `firmware\config_secrets.h` (não versionado) e sincronizar automaticamente com `C:\Users\<USUARIO>\Documents\sketch\`:
   ```cmd
   scripts\provision-esp32.cmd
   ```
   Informe para cada placa: `CHAIR_ID` (`1` a `5`), `WIFI_SSID`, `WIFI_PASSWORD`, o IP LAN do notebook (`BACKEND_FALLBACK_IP`) e a mesma `ARENA_DEVICE_API_KEY`.
2. Abra `C:\Users\<USUARIO>\Documents\sketch\sketch.ino` no Arduino IDE (ESP32 Core 3.3.3) — a classe customizada agora se chama `ArenaNetworkManager` em `ArenaNetworkManager.h`, sem conflito com `NetworkManager` do Core 3.x.
3. Compile (`Ctrl + R`) e grave (`Ctrl + U`) cada uma das 5 placas (alterando apenas `CHAIR_ID` de `1` a `5`).

---

## 2. Uso no Dia do Evento (Ordem de Operação)

1. **Ligar o roteador Wi-Fi 2.4 GHz** (sem cabo de Internet) e aguardar o SSID ficar disponível.
2. **Conectar o notebook servidor** ao SSID do roteador (ex.: `ArenaVoice-Palco`).
3. **Iniciar o sistema com um único comando:**
   ```cmd
   scripts\start-arena.cmd
   ```
   O script sobe PostgreSQL, aplica migrations pendentes, inicia o Backend (`0.0.0.0:5000`), inicia o Frontend (`5173`) em modo local (`VITE_SHOW_MODE=local`, ignorando URLs Render antigas do navegador) e imprime as URLs exatas:
   - Telão 3D (`/stage`): `http://localhost:5173/stage`
   - Cockpit (`/operator`): `http://localhost:5173/operator`
   - Central de Segurança (`/admin`): `http://localhost:5173/admin`
   - Tablets / outros PCs na LAN: `http://<IP_LAN>:5173`
4. **Executar diagnóstico de prontidão:**
   ```cmd
   scripts\check-arena.cmd
   ```
   Confirme que PostgreSQL, Backend, LAN IP, SignalR e Frontend estão `[OK]`.
5. **Ligar os 5 ESP32:**
   - Observe o Monitor Serial (`115200 baud`) ou a aba `/admin` → **Dispositivos ESP32** (ou `/operator/devices`).
   - Cada placa deve conectar ao Wi-Fi, resolver `arena-voice.local` (ou chavear para `BACKEND_FALLBACK_IP`), concluir `POST /api/devices/initialize` (`READY`) e enviar heartbeat a cada 10s.
6. **Teste controlado de 1 cadeira antes de abrir ao público:**
   - Faça login no `/operator` e selecione um projeto de teste; transicione para `VotingOpen`.
   - Pressione **1 única cadeira física** e confirme: resposta HTTP `200 OK`, atualização instantânea no Cockpit e virada da cadeira via SignalR no `/stage`.
   - Execute `Reset` da arena antes de iniciar o evento real.
7. **Encerrar tudo com segurança após o evento:**
   ```cmd
   scripts\stop-arena.cmd
   ```
   Encerra apenas Frontend, Backend e PostgreSQL iniciados pelo `start-arena.cmd`, sem afetar outros processos do sistema.

---

## 3. Administração Centralizada (`/admin`)

Acesse `http://localhost:5173/admin` com perfil `Admin` (ou clique em **Painel Admin** no topo do Cockpit):
- **Visão Geral:** status real de PostgreSQL, JWT Secret, Device API Key, usuários ativos e frota ESP32.
- **Usuários:** criar contas (`Admin`, `Operator`, `Viewer`), editar, ativar/desativar e redefinir senhas (com proteção que impede desativar/rebaixar o único Admin ativo).
- **Dispositivos ESP32:** provisionar MACs, vincular cadeiras `1..5`, acompanhar último handshake/heartbeat e revogar/reautorizar placas sem disparar votos.
- **Credenciais & Chaves:** gerar e rotacionar a `Device API Key` com **Grace Mode** (mantém a chave anterior válida enquanto você regrava os 5 ESP32 e permite revogá-la depois) e consultar instruções seguras para `JWT_SECRET` e `scripts\admin-bootstrap.cmd`.
- **Auditoria:** timeline de logins, falhas, alterações de usuários, dispositivos e rotação de chaves.

---

## 4. Troubleshooting (Erros Reais e Endpoints)

| Problema | Causa possível | Diagnóstico | Solução |
| :--- | :--- | :--- | :--- |
| **Frontend não abre** | Porta `5173` livre ou erro no Vite | `scripts\check-arena.cmd` ou `%TEMP%\arena-voice-runtime\frontend.log` | Execute `scripts\stop-arena.cmd` e depois `scripts\start-arena.cmd`. |
| **Backend offline** | PostgreSQL parado ou erro de config | `%TEMP%\arena-voice-runtime\backend.log` e `GET /health` | Confirme PostgreSQL na porta `5432`, cheque `.env` e reinicie via `scripts\start-arena.cmd`. |
| **Erro compilação ESP32 (`NetworkManager`)** | Cópia antiga em `Documents\sketch\` com `NetworkManager.h` | Verifique presença de `ArenaNetworkManager.h` na pasta compilada | Rode `scripts\provision-esp32.cmd` (ou copie tudo de `firmware\`) e remova `NetworkManager.h` antigo. |
| **ESP32 não conecta Wi-Fi** | Rede em 5 GHz ou SSID/senha errados | Monitor Serial (`115200 baud`) em `[WIFI]` | Use roteador **2.4 GHz** e corrija `WIFI_SSID`/`WIFI_PASSWORD` em `config_secrets.h`. |
| **ESP32 não encontra backend** | Firewall bloqueando porta `5000`, isolamento de cliente no roteador ou IP mudou | `curl http://<LAN_IP>:5000/health` de outro dispositivo + `scripts\check-arena.cmd` | Libere porta `5000` TCP no Firewall, desative AP Isolation e atualize `BACKEND_FALLBACK_IP` / reserva DHCP. |
| **HTTP `401 Unauthorized` no ESP32** | `DEVICE_API_KEY` divergente, placeholder não substituído ou dispositivo revogado | Serial mostra `[AUTH]` / `NET_AUTH_ERROR`; cheque `/admin` → Credenciais & Dispositivos | Garanta a mesma chave em `.env`/Admin e `config_secrets.h`, ou reautorize o MAC se revogado. |
| **HTTP `404` no Heartbeat** | Backend reiniciou ou dispositivo não completou `/api/devices/initialize` | Log serial `[HEARTBEAT] Falha - Codigo: 404` | Reinicie o ESP32 (ou aguarde reconexão) para refazer `POST /api/devices/initialize`. |
| **HTTP `409 Conflict` ao apertar botão** | Lockout autoritativo: pitch fora de `VotingOpen` ou timer pausado | Serial mostra `[BLOQUEIO 409 CONFLICT]` | Abra a votação (`VotingOpen`) e despause o cronômetro no Cockpit. |
| **ESP32 aparece `OFFLINE` no Admin** | Queda de Wi-Fi ou > 30s sem `POST /api/devices/heartbeat` | Aba `/admin` → Dispositivos ESP32 (`LastHeartbeatAt` e `RSSI`) | Verifique alimentação USB, distância do roteador 2.4 GHz e sinal RSSI. |

---

## 5. Resultados da Validação Integrada (P4)

Validação executada em ambiente local Windows (PostgreSQL Portable 18, .NET 10, Vite 8 / Node v24):
- `tests/run-regression-suite.cjs`: **692/692 aprovados** em 14 suítes (`0` falhas).
- `tests/test-auth-and-ranking.cjs`: **32/32 aprovados**.
- `tests/test-admin-panel.cjs`: **46/46 aprovados** (inclui Central de Segurança, provisionamento/revogação de ESP32 e rotação/revogação de `Device API Key` com Grace Mode).
- `scripts\start-arena.cmd --local` → `scripts\test-arena.cmd` → `scripts\stop-arena.cmd`: **12/12 blocos aprovados** (`dotnet build`, `vite build`, `test-sound-map`, `test-audio-engine`, `test-experience-audio-integration`, `test-offline-audit` 7/7, `test-phase5e-audience` 15/15, `test-sound-library-backend`, `test-full-show-rehearsal`, `test-device-management` 14/14, `test-local-mode-integration` 10/10, `simulate-esp32-devices.js` 28/28).
- `scripts\check-arena.cmd`: **20 OK | 8 WARN | 0 FAIL** (backend acessível em `localhost` e IP LAN, SignalR `negotiate` OK, PostgreSQL OK, `ArenaNetworkManager.h` OK).
- CLI `--create-user` / `--admin-bootstrap`: validado (`exit code 0`).
- **Pendente de hardware físico e rede de palco:** compilação/gravação do `firmware/sketch.ino` no Arduino IDE (ESP32 Core 3.3.3) na estação `cptm`, teste com roteador sem cabo WAN/Internet, liberação das regras de Firewall (`5000`/`5173`) como Administrador no notebook do evento e acionamento físico controlado de 1 cadeira.

