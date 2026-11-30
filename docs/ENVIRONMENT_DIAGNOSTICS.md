# Diagnóstico de Ambiente — Arena Voice POC

Este documento consolida a auditoria técnica do ambiente local Windows, precedência de configuração, conexão real com o PostgreSQL, migrations EF Core e arquitetura operacional na branch `feat/phase5-live-show-experience`.

---

## 1. Arquitetura Real e Fluxo Ponta a Ponta

```text
ESP32 / Cockpit UI
   │
   ▼
REST API / Minimal API (.NET 10 — Porta 5000)
   ├── Autenticação JWT + RBAC + X-Device-Key (ESP32)
   ├── PostgreSQL 18.6 via EF Core 10 + Npgsql (Porta 5432)
   └── SignalR Hub (/hubs/arena-poc)
          │
          ▼
Frontend React 19 + Vite 8 (Porta 5173)
   ├── OperatorContext / Show State
   ├── ExperienceEventBus → AudioEventSubscriber → AudioEngine (Web Audio API)
   └── Stage 3D (Three.js / React Three Fiber)
```

### Endpoints e Portas Principais

| Componente | Endereço Local | Observação |
|---|---|---|
| Frontend (Vite) | `http://localhost:5173` | Proxy automático de `/api` e `/uploads` para `VITE_BACKEND_URL` |
| Backend (.NET 10) | `http://127.0.0.1:5000` | Configurado via Kestrel (`BACKEND_HOST=0.0.0.0`, `PORT`/`BACKEND_PORT=5000`) |
| Health Check | `http://127.0.0.1:5000/health` | Retorna `{ status: "healthy", timestamp, environment }` |
| SignalR Hub | `http://127.0.0.1:5000/hubs/arena-poc` | Sincronização em tempo real de sessão, cadeiras e `AudioConfigUpdated` |
| PostgreSQL | `127.0.0.1:5432` | Cluster portátil em `devtools\portable\pgsql\data` |

---

## 2. Precedência de Conexão e Banco de Dados Efetivo

No startup (`backend/Program.cs`), o carregamento segue exatamente esta ordem:

1. `DotEnvLoader.LoadIfPresent()` carrega `.env` (no diretório atual ou diretório pai) **apenas** para variáveis que ainda não existem no ambiente do sistema operacional.
2. **Engine de Armazenamento (`StorageEngine`):**
   - `ARENA_STORAGE_ENGINE` (env / `.env`)
   - `ARENA_STORAGE` (env / `.env`)
   - `backend/appsettings.json` → `ArenaPersistence:StorageEngine` (padrão: `"postgres"`)
   - *Fallback volátil:* `"memory"` desativa PostgreSQL e migrations.
3. **String de Conexão PostgreSQL:**
   - **1ª prioridade:** `DATABASE_URL` (env / `.env`, aceita formato URI `postgres://` ou `postgresql://`)
   - **2ª prioridade:** `ArenaPersistence__ConnectionString` (env / `.env`)
   - **3ª prioridade:** `backend/appsettings.json` → `ArenaPersistence:ConnectionString`

### Configuração Efetiva Auditada (Credenciais Mascaradas)

- **Fonte ativa sem `.env`:** `backend/appsettings.json` (`ArenaPersistence:ConnectionString`)
- **Connection String efetiva (mascarada):**
  `Host=localhost;Port=5432;Database=arena_voice;Username=postgres;Password=******;`
- **Timeout de conexão TCP inicial:** `3` segundos (`ConnectionTimeoutSeconds: 3`)
- **Timeout de comando SQL:** `30` segundos (`CommandTimeoutSeconds: 30`)

---

## 3. Migrations EF Core e Schema Verificado

A validação ocorre automaticamente no boot via `DatabaseStartupValidator.ValidateAndMigrate()` (`backend/Persistence/Startup/DatabaseStartupValidator.cs`):

1. Verifica conexão TCP na porta configurada (`5432`). Caso offline, exibe banner de erro e encerra com código `1`.
2. Valida `db.Database.CanConnect()`.
3. Verifica `db.Database.GetPendingMigrations()` e aplica `db.Database.Migrate()` de forma idempotente.

### Migrations Aplicadas (`__EFMigrationsHistory` — 9 registros)

1. `20261110142657_InitialCreate`
2. `20261111120534_AddChairsAndRecoveryToActiveSessionState`
3. `20261111145001_AddAuditEventsTable`
4. `20261123173000_AddVideoAndMediaItemsToProjects`
5. `20261124113000_AddStandbyMediaToEventBranding`
6. `20261124115022_CheckPendingChanges`
7. `20261124173529_AddUsersAuthTable`
8. `20261124200000_EnableRowLevelSecurity`
9. `20261125171156_AddSoundLibraryAndMappings`

### Tabelas e Dados Iniciais (Seeds Idempotentes)

Total de **11 tabelas** no schema `public`:
`__EFMigrationsHistory`, `active_session_state`, `audit_events`, `event_jury_assignments`, `events`, `judges`, `projects`, `round_history_entries`, `sound_event_mappings`, `sound_library`, `users`.

- **Usuários Seed (`EnsureSeedUsersAsync`):**
  - `admin@arenavoice.local` (Role: `Admin`)
  - `operator@arenavoice.local` (Role: `Operator`)
  - `viewer@arenavoice.local` (Role: `Viewer`)
- **Sound Library Seed (`EnsureSeededAsync`):**
  - `sound_library`: 16 registros (12 assets curados da 5D.1 + entradas adicionais de configuração)
  - `sound_event_mappings`: 25+ mapeamentos ativos por evento e layer

---

## 4. Segurança, Segredos e Políticas de Startup

- **Guarda de Produção Estrita:** Se `ASPNETCORE_ENVIRONMENT=Production` ou `RENDER` estiver definido, o backend bloqueia o boot caso `JWT_SECRET` utilize o fallback de desenvolvimento ou caso `ARENA_ADMIN_PASSWORD` utilize a senha padrão de POC.
- **Autenticação de Hardware ESP32 (`AuthOptions.RequireDeviceKey = true`):**
  - Rotas de hardware exigem o header `X-Device-Key` (ou JWT de `Operator`/`Admin`).
  - A chave esperada é resolvida na ordem: `ARENA_DEVICE_API_KEY` → `ArenaAuth__DeviceApiKey` → `AuthOptions.DeviceApiKey`.
  - Se `ARENA_DEVICE_API_KEY` estiver vazia, **todas** as requisições com `X-Device-Key` retornam `401 Unauthorized`.
  - O script `scripts\start-arena.cmd` define `ARENA_DEVICE_API_KEY=test-device-key` caso não esteja configurada no `.env`, permitindo testes locais com simulador ESP32.
- **Mascaramento:** Nenhuma senha, token JWT ou chave de API deve ser exibida em texto claro nos scripts de diagnóstico ou documentação.

---

## 5. Ferramentas Portáteis e Particularidades do Windows

No ambiente auditado, os binários residem fora do `PATH` global em `devtools\portable\`:

| Ferramenta | Caminho Portátil Detectado |
|---|---|
| .NET 10 SDK | `..\devtools\portable\dotnet\dotnet.exe` |
| Node.js / npm | `..\devtools\portable\node\node.exe` / `npm.cmd` |
| PostgreSQL 18.6 | `..\devtools\portable\pgsql\bin\psql.exe`, `pg_ctl.exe`, `pg_isready.exe` |
| Git | `..\devtools\portable\git\cmd\git.exe` |
| cURL | `C:\Windows\System32\curl.exe` |

### Observações Importantes do Ambiente

1. **Política de Execução PowerShell:** A máquina possui `ExecutionPolicy` restrita, impedindo a execução direta de `npm.ps1` e scripts `.ps1`. Por esse motivo, toda a automação oficial de inicialização, diagnóstico, teste e encerramento foi padronizada em **Windows Batch nativo (`.cmd`)**.
2. **Warnings de Chunk do Vite em `stderr`:** O `vite build` emite aviso informativo sobre tamanho de chunk (> 500 kB) no `stderr` mesmo com exit code `0`. Os scripts `.cmd` verificam exclusivamente o `%ERRORLEVEL%` real do processo.
