# Arena Voice — Plataforma de Avaliação e Espetáculo de Inovação

> **Status:** Fases 1 a 4 e Phase 5 (5A a 5C.5 Fase 1) Concluídas e Homologadas | 100% Verde  
> **Versão Estável Atual:** `v0.5.0-phase5`  
> **Objetivo:** Plataforma completa para condução de bancas avaliadoras, pitch days e demo days corporativos com dinamismo cênico em tempo real, backend autoritativo, Hero Showcase Wall panorâmico 3D com reprodução de vídeo/áudio, cockpit operacional da mesa técnica com controles de transporte e persistência relacional resiliente com recuperação automática pós-crash (PostgreSQL 18.6).

---

## 🏗️ 1. Visão Geral do Produto e Arquitetura

O **Arena Voice** é uma plataforma corporativa configurável projetada para transformar bancas tradicionais de inovação e aceleração (Demo Days, Hackathons, mostras de MVPs e Pitch Days) em espetáculos dinâmicos e memoráveis de apresentação e avaliação de projetos. A plataforma eleva o projeto apresentado ao status de protagonista absoluto através de uma Keynote Arena arquitetural contemporânea com telão monumental integrado.

A plataforma separa com rigor quatro papéis funcionais interligados por rede local:

```text
                                  REDE LOCAL / WI-FI (2.4 GHz)
             [Botão Físico ESP32]                   [Simulador de Testes]
             (GPIO 18 / Debounce)                   (scripts/simulate-esp32)
                      │                                       │
                      └───────────────────┬───────────────────┘
                                          │ HTTP POST /api/chair-press {"chairId": 1}
                                          ▼
                      ┌──────────────────────────────────────────────┐
                      │             BACKEND ARENA VOICE              │
                      │     ASP.NET Core (.NET 10 Minimal API)       │
                      │             Binds em 0.0.0.0:5000            │
                      ├──────────────────────────────────────────────┤
                      │ • ÚNICA FONTE DA VERDADE (ActiveContext)     │
                      │ • Governança de Eventos (Draft..Archived)    │
                      │ • Pitch Lifecycle Engine (6 Estágios)        │
                      │ • Regras de Acionamento por Evento (HTTP 409)│
                      │ • Round History & Result Engine              │
                      │ • Catálogo de Jurados & Alocação de Banca    │
                      │ • Hub SignalR Realtime em /hubs/arena-poc    │
                      │ • Persistência Relacional (PostgreSQL 18.6)  │
                      └──────────────┬───────────────────────────────┘
                                     │
           ┌─────────────────────────┴────────────────────────┐
           ▼ Broadcast Realtime (SignalR)                      ▼ Snapshot REST (/api/state)
┌──────────────────────────────────────┐     ┌──────────────────────────────────────┐
│      /stage — TELÃO PÚBLICO 3D       │     │    /operator — COCKPIT DA MESA       │
│    (Experiência Cênica / Telão)      │     │     (Gestão e Operação da Sessão)    │
├──────────────────────────────────────┤     ├──────────────────────────────────────┤
│ • React 19 + Three.js + R3F + GSAP   │     │ • Dashboard Unificado em 4 Abas:     │
│ • Hero Showcase Wall Panorâmico      │     │   - Cockpit: telemetria, stepper,    │
│   (33.6m × 11.6m — Vídeos & Capas)   │     │     timers, placar, reset e          │
│ • Pódio central escalonado & cúpula  │     │     Operator Media Transport Control │
│ • Neons com theming reativo de cores │     │   - Projetos: fila de startups       │
│ • Cronômetro central Glass-Panel HUD │     │   - Evento: catálogo e branding      │
│ • Dock dos 5 jurados com foto e glow │     │   - Jurados: catálogo mestre e banca │
│ • 100% contemplativo (sem controles) │     │ • Ações de pitch, timers e lockout   │
└──────────────────────────────────────┘     └──────────────────────────────────────┘
```

---

## 🖥️ 2. Superfícies Disponíveis no Frontend

O frontend é uma SPA reativa desenvolvida em **React 19**, **Vite** e **TailwindCSS**, com roteamento oficial via **React Router**:

| Rota | Superfície | Público-Alvo | Responsabilidade |
| :--- | :--- | :--- | :--- |
| **`http://localhost:5173/`** | Redirecionamento | Todos | Redireciona automaticamente para a experiência cênica `/stage`. |
| **`http://localhost:5173/stage`** | **Telão Público 3D** | Plateia / Startups | Projeção em tela cheia da Keynote Arena com Hero Showcase Wall panorâmico, reprodução de vídeo/áudio sincronizado, rotação de cadeiras via GSAP, cronômetro de broadcast e dock nominal dos jurados. Superfície 100% contemplativa sem botões interativos (ADR-009). |
| **`http://localhost:5173/operator`** | **Cockpit Operacional** | Mesa Técnica | Painel administrativo unificado estruturado em 4 abas contextuais persistentes (ADR-007) com controle integrado de mídia e transporte. |

### Sub-Navegação da Mesa Técnica (`/operator/*`):
1. **`/operator/cockpit` (Cockpit ao Vivo):** Stepper visual de controle do pitch (6 estágios), controles de cronômetro (Pausar, Retomar, +30s, +60s, +120s), monitoramento individual das 5 cadeiras, placar consolidado, reset autoritativo e **Operator Media Control** (Play, Pause, Restart, Scrubbing na timeline, -10s/+10s e volume do vídeo via BroadcastChannel).
2. **`/operator/projects` (Fila de Projetos):** Cadastro de startups, ordenação, edição de dados e workflow de seleção atômica no palco (`POST /api/projects/{id}/select`) com upload de logo, capa, vídeo de pitch e mídias complementares (JSONB).
3. **`/operator/event` (Configurações do Evento):** Catálogo corporativo de eventos com filtros por status (`Draft`, `Ready`, `Active`, `Finished`, `Archived`), ativação atômica no palco, duplicação e seletor de paletas com `ColorSwatch`.
4. **`/operator/jury` (Banca & Jurados):** Alocação nominal dos 5 jurados às cadeiras físicas (`ChairId: 1..5`) e catálogo global de especialistas com fotos, bios, empresas e tags.

---

## ⚙️ 3. Motores de Negócio Homologados (Fases 1 a 4 & Phase 5)

### 3.1. Governança e Ciclo de Vida de Eventos (Milestone 3A)
- Máquina de estados explícita: `Draft (0)`, `Ready (1)`, `Active (2)`, `Finished (3)` e `Archived (4)`.
- **Ativação Não-Destrutiva:** O endpoint `POST /api/events/{id}/activate` promove o evento para `Active` e retorna o evento ativo anterior para `Ready` (não para `Finished`), higienizando o palco para a nova dinâmica.
- Proteção `HTTP 409 Conflict` impedindo o arquivamento de eventos que estão ativos no palco.
- Duplicação para novos ciclos de aceleração em status `Draft`.

### 3.2. Pitch Lifecycle Engine (Milestone 3B)
- Máquina de estados formal de 6 estágios acoplada a `ActiveContext`:
  `Waiting`, `PitchRunning`, `QA`, `VotingOpen`, `VotingClosed` e `Finished`.
- `PitchRunning` é obrigatório; Q&A e Voting separado são habilitados por `PresentationRules` do evento. As transições permitidas são validadas pelo backend e configurações desabilitadas não podem ser acessadas.
- `Finished` pode ser alcançado diretamente de `PitchRunning` ou `QA`, sem exigir Q&A ou Voting; transições inválidas retornam `HTTP 422 Unprocessable Entity`.
- **Terminalidade de Finished:** O estágio `Finished` não aceita transições diretas e conclui automaticamente o projeto no palco (`ProjectStatus.Completed`). Uma nova rodada exige seleção de projeto ou reset explícito.
- Endpoint `POST /api/pitch/reset`: neutraliza as 5 cadeiras para 0° e reinicia a rodada em `Waiting` mantendo o projeto atual selecionado.

### 3.3. Timers Autoritativos & Regras de Acionamento (Milestone 3C)
- **Timers Baseados em Timestamp:** Recálculo temporal de alta precisão ancorado em `stageStartedAt` e `totalPausedSeconds`, imune a travamentos ou perda de sincronia (*drift-free*).
- **Ações de Tempo:** Pausar (`/pause`), Retomar (`/resume`) e Ajustar Duração (+30s, +60s, +120s via `/adjust`).
- **Política autoritativa das cadeiras por evento:** `PresentationRules` permite configurar acionamentos em `PitchRunning`, `QA`, `VotingOpen` e `VotingClosed`, independentemente de quais fases estão habilitadas. O backend sempre bloqueia `Waiting`, `Finished`, cronômetro expirado e, por padrão, cronômetro pausado. `LockoutEnabled` permanece apenas como campo legado, sem substituir as novas permissões.

### 3.4. Round History & Result Engine (Milestone 3D)
- **Snapshot Imutável da Rodada:** Ao transicionar para `Finished` ou ao trocar de projeto durante um pitch em andamento, um registro histórico (`Round`) é congelado com durações, pausas, snapshot de timers e cadeiras viradas.
- **Classificação em Dois Níveis:**
  - `Result`: **`Approved (1)`** ($\ge 3$ cadeiras), **`Rejected (2)`** ($< 3$ cadeiras em uma apresentação concluída), **`Inconclusive (3)`** (interrompida sem conclusão normal ou sem apuração válida).
  - `ApprovalMode`: **`Unanimous (1)`** (5/5 cadeiras), **`Majority (2)`** (3-4/5 cadeiras), **`Minority (3)`** (1-2/5 cadeiras), **`None (0)`** (sem apoio ou inconclusivo).
- **Proteção Contra Double-Fire:** A troca de projeto após uma conclusão formal nunca duplica o arquivamento da rodada no histórico.
- Uma conclusão normal em `Finished` permite apurar o resultado mesmo quando não houve passagem por `VotingOpen`; interrupções antes de uma votação continuam `Inconclusive`.

### 3.5. Catálogo de Jurados & Alocação de Banca (Milestone 3E)
- **Catálogo Global de Jurados (`Judge`):** Cadastro permanente de avaliadores com dados profissionais, fotos, bios, tags de especialidade e campos preventivos `IsActive` e `Email`.
- **Alocação de Banca (`EventJuryAssignment`):** Mapeamento das posições físicas de palco (`ChairId: 1..5`) para jurados específicos por evento, com validações de limites (1 a 5), unicidade de cadeiras e unicidade de jurados.
- **Soberania do Botão Físico:** A virada física de cadeira (`ChairTurned`) permanece como a decisão oficial e canônica em tempo real.
- **Dock de Jurados no Palco:** O Telão 3D exibe a banca no rodapé com realce luminoso, glow da cor primária e badge de apoio instantâneo quando a cadeira vira.

### 3.6. Persistência Relacional & Storage Engine (Milestone 4A a 4D)
- **PostgreSQL Portable 18.6:** Cluster ACID local executado sem instalador de SO e sem necessidade de permissões de administrador de TI.
- **EF Core 10 & Npgsql 10:** Modelagem objeto-relacional avançada com suporte nativo a `text[]` (expertises de jurados), `int[]` (cadeiras que votaram) e `jsonb` (snapshots imutáveis de temporizadores e `MediaItems` de projetos).
- **Store Híbrido com IDbContextFactory:** `PostgresArenaProjectStore` isola contextos efêmeros por operação de banco e mantém o estado de palco em tempo real em memória com Hot Cache e Lock Separation.
- **Crash Recovery & Paused Recovery:** Restauração perfeita de sessões interrompidas com congelamento de cronômetro e recuperação de cadeiras viradas.

### 3.7. Motor de Mídia do Hero Showcase Wall & Live Show (Phase 5)
- **Hero Showcase Wall Panorâmico (Phase 5C.2B):** Painel monumental de $33.6\,\text{m} \times 11.6\,\text{m}$ posicionado em $Z = -20.6\,\text{m}$, ocupando $75\%$ a $85\%$ do plano de fundo.
- **Máquina de Estados Narrativos (`wallMode` - Phase 5C.3):** 5 modos cênicos (`event-idle`, `waiting`, `pitch-live`, `voting`, `result`) orquestrando dinamicamente `ScreenImage` e `ScreenVideo` via `@react-three/drei`.
- **Operator Media Transport Controls (Phase 5C.4A):** Controle de reprodução profissional no Cockpit com Play, Pause, Restart, Scrubbing em timeline, saltos de -10s/+10s, volume com persistência (padrão 70%) e sincronização intra-navegador via `BroadcastChannel('arena_media_controls')`.
- **Visual Clearance (Phase 5C.5 Fase 1):** Desobstrução total do campo de visão entre os jurados e o telão através da remoção da arquibancada frontal.

---

## 📡 4. Contratos de Comunicação e APIs

### Endpoints REST Auditados

| Método | Endpoint | Papel | Resposta |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/status` | Health check de prontidão | `200 OK` |
| `GET` | `/api/state` | Snapshot autoritativo completo (cadeiras, evento, projeto, pitch, banca) | `200 OK` |
| `POST` | `/api/reset` | Reset autoritativo global das cadeiras para 0° | `200 OK` |
| `POST` | `/api/chair-press` | Acionamento oficial de cadeira (ESP32 ou operador), validado por PresentationRules | `200 OK` / `409 Conflict` |
| `POST` | `/api/support` | Alias de compatibilidade com acionamento legado | `200 OK` / `409 Conflict` |
| `GET` | `/api/events` | Lista catálogo de eventos com filtro opcional `?status=` | `200 OK` |
| `GET` | `/api/events/{id}` | Detalhes de um evento específico | `200 OK` / `404 Not Found` |
| `POST` | `/api/events` | Cadastro de novo evento no catálogo | `201 Created` / `400 Bad Request` |
| `PUT` | `/api/events/{id}` | Atualização de metadados, branding e timers (bloqueia ativação via PUT) | `200 OK` / `400 Bad Request` |
| `POST` | `/api/events/{id}/activate` | Ativação atômica não-destrutiva de evento no palco | `200 OK` |
| `POST` | `/api/events/{id}/finish` | Encerramento formal do evento | `200 OK` |
| `POST` | `/api/events/{id}/archive` | Arquivamento histórico (protegido com 409 se ativo) | `200 OK` / `409 Conflict` |
| `POST` | `/api/events/{id}/duplicate` | Clonagem de evento para novo ciclo em `Draft` | `201 Created` |
| `GET` | `/api/projects` | Lista projetos do evento ativo (`?includeCompleted=bool`) | `200 OK` |
| `POST` | `/api/projects` | Cadastro de nova startup na fila do evento (com mídias e vídeo) | `201 Created` |
| `PUT` | `/api/projects/{id}` | Edição de startup existente (com mídias e vídeo) | `200 OK` |
| `DELETE` | `/api/projects/{id}` | Exclusão de projeto (bloqueia projeto ativo no palco) | `200 OK` / `409 Conflict` |
| `POST` | `/api/projects/{id}/select` | Promoção atômica de startup para o palco e início de rodada | `200 OK` |
| `POST` | `/api/upload` | Upload seguro de arquivos de mídia (PNG, JPG, WebP, SVG até 20MB) | `200 OK` / `400 Bad Request` |
| `GET` | `/api/pitch/state` | Estado e transições permitidas; inclui `canChairPress` e `chairPressDenialReason` efetivos | `200 OK` |
| `POST` | `/api/pitch/transition` | Transição canônica de estágio com validação estrita | `200 OK` / `422 Unprocessable` |
| `POST` | `/api/pitch/reset` | Reset do pitch para Waiting neutralizando cadeiras | `200 OK` |
| `POST` | `/api/pitch/timer/pause` | Congela o cronômetro oficial da rodada | `200 OK` |
| `POST` | `/api/pitch/timer/resume` | Retoma o cronômetro oficial sem salto temporal | `200 OK` |
| `POST` | `/api/pitch/timer/adjust` | Adiciona ou subtrai segundos do timer ativo (+30, +60, +120) | `200 OK` |
| `GET` | `/api/rounds` | Consulta histórico de rodadas arquivadas (`?eventId=`) | `200 OK` |
| `GET` | `/api/rounds/last` | Detalhes da última rodada arquivada | `200 OK` / `404 Not Found` |
| `GET` | `/api/rounds/{id}` | Detalhes de uma rodada específica por ID | `200 OK` / `404 Not Found` |
| `GET` | `/api/judges` | Catálogo global de jurados (`?includeInactive=bool`) | `200 OK` |
| `GET` | `/api/judges/{id}` | Detalhes de um jurado por ID | `200 OK` / `404 Not Found` |
| `POST` | `/api/judges` | Cadastro de jurado com validações estritas | `201 Created` / `400 Bad Request` |
| `PUT` | `/api/judges/{id}` | Atualização cadastral de jurado | `200 OK` |
| `DELETE` | `/api/judges/{id}` | Exclusão com proteção 409 se alocado na banca ativa | `200 OK` / `409 Conflict` |
| `GET` | `/api/events/{id}/jury` | Composição da banca (Cadeiras 1 a 5) do evento | `200 OK` |
| `PUT` | `/api/events/{id}/jury` | Alocação das 5 cadeiras da banca do evento | `200 OK` / `400 Bad Request` |

`isVotingAllowed` indica que a fase `VotingOpen` está operacional; a autorização de acionamento em qualquer fase é exposta separadamente por `canChairPress`. O motivo de bloqueio efetivo, quando houver, é retornado em `chairPressDenialReason`.

### Eventos em Tempo Real (SignalR Hub `/hubs/arena-poc`)

- `ChairTurned`: Notifica virada de cadeira `{ chairId, timestamp, source }`.
- `ChairsReset`: Notifica retorno de todas as cadeiras para a posição 0°.
- `CurrentProjectChanged`: Transmite a nova startup promovida para o palco.
- `EventBrandingUpdated`: Atualiza neons e paleta visual cênica do evento.
- `ActiveEventChanged`: Notifica troca de evento ativo na arena.
- `PitchStageChanged`: Notifica avanço de estágio na máquina de estados do pitch.
- `PitchTimerUpdated`: Sincroniza pausas, retomadas e ajustes do cronômetro.
- `RoundArchived`: Notifica arquivamento formal da rodada concluída com resultado.
- `EventJuryUpdated`: Notifica alterações na composição da banca avaliadora.

---

## 🚦 5. Status Atual do Projeto e Testes Automatizados

| Macrobloco | Escopo | Status |
| :--- | :--- | :---: |
| **Fase 1** | Operator + Stage Foundation (Cadeiras, Reset, 3D Canvas, SignalR) | ✅ **Concluída e Homologada** |
| **Fase 2** | Event Setup & Project Management (Startups, Branding Dinâmico, Cenografia 3D) | ✅ **Concluída e Homologada** |
| **Fase 3A** | Event Lifecycle & Governance (Draft, Ready, Active, Finished, Archived) | ✅ **Concluída e Homologada** |
| **Fase 3B** | Pitch Lifecycle Engine (6 Estágios de Apresentação, Validações 422) | ✅ **Concluída e Homologada** |
| **Fase 3C** | Pitch Timers, Pause/Resume & Voting Lockout (HTTP 409 Conflict) | ✅ **Concluída e Homologada** |
| **Fase 3D** | Round History & Result Engine (Approved, Rejected, Inconclusive) | ✅ **Concluída e Homologada** |
| **Fase 3E** | Judge Catalog & Event Jury Assignment (Banca 1..5, Palco Nominal) | ✅ **Concluída e Homologada** |
| **Fase 4** | Platform Reliability & Data Resilience (PostgreSQL 18.6, Crash Recovery, Audit, Backup, DR) | ✅ **Concluída e Homologada (v0.4.3-phase4d)** |
| **Fase 5** | Live Show Experience (Hero Showcase Wall, Vídeo com Áudio, Transport Controls, Clearance) | ✅ **Concluída e Homologada (v0.5.0-phase5)** |
| **Fase 5C.6**| HUD Cleanup (Remoção definitiva do `StageProjectBanner` legado) | 📅 **Planejado** |
| **Fase 5D** | Arena Soundscape (Trilha e Áudio Ambiental Baseado em Estado) | 📅 **Planejado** |
| **Fase 5E** | Arena Population (Plateia Lateral em Silhuetas / Phase 5C.5 Fase 2) | 📅 **Planejado** |
| **Fase 6** | Awards Ceremony, Ranking & Executive Reports (Pódio 3D, Ata Oficial PDF/CSV) | 📅 **Roadmap V2** |
| **Fase 7** | Operational Hardening, Contingency & Fleet Telemetry (Bypass no Cockpit, ESP32, Chaos) | 📅 **Roadmap V2** |
| **Fase 8** | Evaluator Portal & Qualitative Rubrics (Módulo Satélite / Complementar) | 📅 **Roadmap V2** |

### Bateria Consolidada de Testes Automatizados (Zero Falhas, Zero Regressões):
```text
  tests/test-backend-api.cjs          -> 48 / 48 PASS  (Hardware Bridge & Base API)
  tests/test-signalr.cjs              -> 46 / 46 PASS  (SignalR Broadcasts & Sincronização)
  tests/test-projects-api.cjs         -> 62 / 62 PASS  (Projects API & ActiveContext)
  tests/test-events-api.cjs           -> 38 / 38 PASS  (Event Lifecycle & Governance 3A)
  tests/test-pitch-lifecycle.cjs      -> 76 / 76 PASS  (Pitch Lifecycle Engine 3B)
  tests/test-pitch-timers.cjs         -> 50 / 50 PASS  (Timers, Pause/Resume & Lockout 3C)
  tests/test-round-history.cjs        -> 61 / 61 PASS  (Round History & Result Engine 3D)
  tests/test-judge-jury.cjs           -> 50 / 50 PASS  (Judge Catalog & Event Jury 3E)
  tests/test-stage-homologation.cjs   -> 35 / 35 PASS  (Homologação E2E Palco 3D & Unanimidade)
  tests/test-postgres-persistence.cjs -> 31 / 31 PASS  (PostgreSQL 18.6 ACID Persistence 4A)
  tests/test-audit-query-layer.cjs    -> 79 / 79 PASS  (Audit Trail & ActivityLog Sync 4C)
  tests/test-backup-manual.cjs        -> 24 / 24 PASS  (Manual Backup Engine & pg_dump 4D.1)
  tests/test-disaster-recovery.cjs    -> 28 / 28 PASS  (Physical Restore & Parity Validation 4D.3)
  tests/test-crash-rehydration.cjs    -> 33 / 33 PASS  (Crash Recovery & Paused Rehydration 4B)
  tests/test-hero-wall-uploads.cjs    -> 12 / 12 PASS  (Uploads de Mídia & Galeria JSONB)
  InfrastructureTests (.NET)          -> 72 / 72 PASS  (Persistência Relacional de ProjectMedia)
  frontend/tests/heroWallMedia        ->  5 /  5 PASS  (Lógica Narrativa do Hero Wall)
  frontend/tests/operatorMediaControl ->  5 /  5 PASS  (Controles de Mídia do Cockpit)
  ──────────────────────────────────────────────────────────────────────────────
  TOTAL CONSOLIDADO                   -> 705+ PASS (100% verde em todas as camadas)
```

---

## 💻 6. Execução e Desenvolvimento Local

### 1. Pré-Requisitos
- .NET 10 SDK (ou versão portátil configurada em `.env`)
- Node.js 20+ e npm
- PostgreSQL 18.6 (Portable local na porta 5432)
- Portas 5000 (Backend) e 5173 (Frontend) livres

### 2. Configuração de Ambiente
Copie o template de ambiente:
```cmd
copy .env.example .env
```

### 3. Inicialização dos Serviços
- **Backend:**
  ```cmd
  dotnet run --project backend\ArenaVoicePocBackend.csproj
  ```
- **Frontend:**
  ```cmd
  cd frontend
  npm install
  npm run dev
  ```

---

## 📚 7. Documentação Técnica do Projeto

Consulte o **[Índice Mestre da Documentação (`docs/README.md`)](docs/README.md)** para acessar a estrutura organizada:

| Área Temática | Documentos Principais |
| :--- | :--- |
| **Arquitetura & Decisões** | [Arquitetura Geral (`docs/architecture.md`)](docs/architecture.md) • [Catálogo de ADRs — ADR-001 a ADR-030 (`docs/decision-records/`)](docs/decision-records/) |
| **Produto & Visão** | [Roadmap e Planejamento Progressivo (`docs/roadmap.md`)](docs/roadmap.md) |
| **Infraestrutura & Campo** | [Guia de Hardware ESP32 & Baseline v0.5.0 (`docs/hardware.md`)](docs/hardware.md) • [Guia de Rede e mDNS (`docs/network.md`)](docs/network.md) |
| **Operação e Mídia** | [Guia Operacional de Mídia no Cockpit (`docs/guides/cockpit-media-operations.md`)](docs/guides/cockpit-media-operations.md) • [Guia de Arquitetura Cênica 3D (`docs/guides/arena-architecture.md`)](docs/guides/arena-architecture.md) |
| **Histórico Operacional** | [Tabela Mestra de Marcos (`docs/archives/milestone-history.md`)](docs/archives/milestone-history.md) • [Diário Técnico (`docs/archives/implementation-history.md`)](docs/archives/implementation-history.md) |
| **Retrospectivas** | [Fase 1](docs/archives/retrospectives/phase1-retrospective.md) • [Fase 2](docs/archives/retrospectives/phase2-retrospective.md) • [Fase 3](docs/archives/retrospectives/phase3-retrospective.md) • [Fechamento 5A/5B](docs/archives/milestones/Phase5AB-Closure-Report.md) |
