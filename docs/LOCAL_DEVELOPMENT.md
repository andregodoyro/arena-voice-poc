# Guia de Desenvolvimento Local — Arena Voice POC (Windows CMD)

Este guia descreve como preparar, iniciar, diagnosticar, testar e encerrar o ambiente local da Arena Voice POC utilizando **exclusivamente o Prompt de Comando nativo do Windows (CMD)**, sem dependência de PowerShell, WSL ou Git Bash.

---

## 1. Pré-requisitos e Descoberta Automática de Ferramentas

Os scripts em `scripts\*.cmd` detectam automaticamente as ferramentas na seguinte ordem:

1. Variáveis explícitas em `.env` (`DOTNET_EXE`, `NODE_EXE`, `NPM_EXE`, `PSQL_EXE`, `PG_CTL_EXE`, `PG_ISREADY_EXE`)
2. Instalação portátil local (`devtools\portable\...` no repositório ou no diretório pai `..\devtools\portable\...`)
3. `PATH` do sistema Windows

Ferramentas utilizadas:
- **.NET 10 SDK** (`dotnet.exe`)
- **Node.js + npm** (`node.exe`, `npm.cmd`)
- **PostgreSQL 18.6 Portable** (`pg_ctl.exe`, `pg_isready.exe`, `psql.exe`)
- **cURL nativo do Windows** (`C:\Windows\System32\curl.exe`)

---

## 2. Configuração Opcional de `.env`

Caso deseje customizar portas, credenciais ou chaves locais:

```cmd
copy .env.example .env
```

> **Importante:** Nunca faça commit do arquivo `.env`. Se `.env` não existir, o backend utilizará os padrões de desenvolvimento de `backend\appsettings.json` (`Host=localhost;Port=5432;Database=arena_voice;Username=postgres;Password=******;`).

Variáveis relevantes para uso local com ESP32:
- `ARENA_DEVICE_API_KEY`: Chave enviada no header `X-Device-Key`. O `start-arena.cmd` define `test-device-key` automaticamente se estiver vazia.

---

## 3. Comandos Principais (Windows CMD)

Execute todos os comandos a partir da raiz do repositório (`arena-voice-poc`).

### 3.1 Diagnóstico Completo do Ambiente

```cmd
scripts\diagnose-arena.cmd
```

Verifica ferramentas, branch Git, precedência de conexão (mascarada), portas (`5432`, `5000`, `5173`), status do PostgreSQL, contagem de migrations EF Core, usuários, Sound Library e endpoints `/health`.

### 3.2 Inicialização Unificada (PostgreSQL + Backend + Frontend)

```cmd
scripts\start-arena.cmd
```

Para abrir o navegador automaticamente após tudo ficar pronto:

```cmd
scripts\start-arena.cmd --open
```

O script executa em sequência:
1. Verifica se o PostgreSQL já está ativo em `127.0.0.1:5432`. Se estiver offline, inicia o cluster portátil e aguarda prontidão (`pg_isready`).
2. Inicia o Backend `.NET 10` em janela minimizada (`ArenaVoice-Backend`) e aguarda `http://127.0.0.1:5000/health` responder `HTTP 200`.
3. Inicia o Frontend `Vite` em janela minimizada (`ArenaVoice-Frontend`) e aguarda `http://localhost:5173` responder `HTTP 200`.

### 3.3 Execução da Suíte Automatizada de Testes e Builds

```cmd
scripts\test-arena.cmd
```

Executa:
1. `dotnet build backend\ArenaVoicePocBackend.csproj --no-restore`
2. `npm --prefix frontend run build`
3. `tests\test-sound-map.cjs` (130 testes)
4. `tests\test-audio-engine.cjs` (41 testes)
5. `tests\test-experience-audio-integration.cjs` (13 testes)
6. Se o Backend estiver ativo na porta `5000`, executa também `tests\test-sound-library-backend.cjs` (16 testes) e `tests\test-full-show-rehearsal.cjs` (10 testes).

### 3.4 Encerramento Seguro

```cmd
scripts\stop-arena.cmd
```

Encerra com segurança apenas os processos iniciados por `start-arena.cmd`:
- Fecha `ArenaVoice-Frontend` (porta `5173`) e `ArenaVoice-Backend` (porta `5000`) via registro em `%TEMP%\arena-voice-runtime\`.
- Para o PostgreSQL via `pg_ctl stop -m fast` **somente** se o próprio `start-arena.cmd` o tiver iniciado. Se o banco já estava em execução antes, ele é preservado intacto.

---

## 4. URLs e Logs Locais

- **Frontend (Palco 3D / Cockpit):** `http://localhost:5173`
- **Cockpit de Áudio:** `http://localhost:5173/operator/audio`
- **Backend Health Check:** `http://127.0.0.1:5000/health`
- **SignalR Hub:** `http://127.0.0.1:5000/hubs/arena-poc`
- **Logs de execução em segundo plano:**
  - `%TEMP%\arena-voice-runtime\backend.log`
  - `%TEMP%\arena-voice-runtime\frontend.log`
  - `..\devtools\portable\pgsql\logfile.log` (PostgreSQL portátil)

---

## 5. Scripts Auxiliares Disponíveis em `scripts\`

- `scripts\simulate-esp32.cmd` — Simulador de hardware ESP32 para testes locais de virada de cadeira.
- `scripts\restore-backup.cmd` — Utilitário de restauração de backups `.pgdump`.
- `scripts\start-backend.cmd` / `scripts\start-frontend.cmd` — Inicialização individual em primeiro plano.

---

## 6. Troubleshooting Rápido

| Sintoma | Causa Comum | Solução |
|---|---|---|
| `npm.ps1` bloqueado no PowerShell | Política de execução do Windows | Use `cmd.exe` ou execute `scripts\*.cmd` diretamente |
| Backend encerra imediatamente com banner vermelho | PostgreSQL offline na porta `5432` | Execute `scripts\start-arena.cmd` ou verifique `logfile.log` |
| ESP32 / testes retornando `401` | `ARENA_DEVICE_API_KEY` ausente no backend | Use `scripts\start-arena.cmd` ou defina `ARENA_DEVICE_API_KEY` no `.env` |
| Porta `5000` ou `5173` já ocupada | Instância anterior ainda ativa | Execute `scripts\stop-arena.cmd` ou verifique `netstat -ano` |
