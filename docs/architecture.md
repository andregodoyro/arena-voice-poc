# Arquitetura — Arena Voice

> **Status:** Fases 1 a 4 e Phase 5 (5A a 5C.5 Fase 1) Concluídas e Homologadas (`v0.5.0-phase5`)  
> **Referência de Produto:** [Roadmap Oficial e Arquitetura de Produto (docs/roadmap.md)](roadmap.md)  
> **Cobertura Automatizada:** 705+ verificações automatizadas (100% de aprovação, zero falhas, zero regressões).

---

## 1. Separação Rigorosa dos Quatro Papéis

A arquitetura do Arena Voice baseia-se na segregação estrita de responsabilidades entre quatro entidades funcionais:

```text
Operator Screen (Cockpit Operacional / Mesa Técnica)
    │ (Ações de Negócio: Resetar Arena, Transicionar Pitch, Ajustar Cronômetro, Alocar Jurados, Controle de Mídia)
    ▼
Camada de Serviços / Frontend
    │ (Requisições HTTP de comando e consultas de snapshot)
    ▼
Backend / Regras de Negócio / Estado Oficial (ASP.NET Core .NET 10)
    │ (Validação autoritativa, máquinas de estado, lockout, result engine, persistência e emissão de eventos)
    ▼
Infraestrutura de Comunicação (SignalR Hub / WebSockets / REST / BroadcastChannel)
    │ (Transporte transparente de eventos em tempo real)
    ▼
Stage Screen (Telão Público 3D — Keynote Arena + Hero Showcase Wall — Three.js + GSAP)
```

1. **OPERATOR (Mesa Técnica — `/operator`):**
   - Superfície 2D responsiva e ergonômica voltada à condução, parametrização e monitoramento da dinâmica;
   - Quatro abas funcionais:
     - **Cockpit (`/operator/cockpit`):** Stepper visual do pitch, cronômetro de palco, grade das 5 cadeiras com identificação nominal dos jurados, placar segmentado, log de auditoria em tempo real e **Operator Media Control** (Play, Pause, Restart, Scrubbing em timeline, saltos -10s/+10s e controle de volume de vídeo);
     - **Projetos (`/operator/projects`):** Gestão da fila de pitches, cadastro/edição/exclusão de startups com modal assistido, upload de logo, capa, vídeo de pitch e mídias complementares (JSONB) e ação de seleção atômica no palco;
     - **Eventos (`/operator/event`):** Governança do ciclo de vida dos eventos (Draft, Ready, Active, Finished, Archived), controle de branding e seletor cromático (`ColorSwatch`);
     - **Jurados (`/operator/judges`):** Catálogo global de jurados corporativos e alocação dinâmica nas cadeiras 1 a 5 do evento ativo;
   - Despacha intenções de negócio para as APIs do backend sem expor jargões de infraestrutura ao usuário.

2. **STAGE (Telão Público 3D — `/stage`):**
   - Experiência cênica e cinematográfica de alta fidelidade visual construída em Three.js, React Three Fiber e GSAP;
   - Superfície estritamente passiva e contemplativa: sem botões, sem formulários, sem interações de mouse e sem dados de infraestrutura ou rede;
   - Elementos em tela:
     - Topo: Identidade institucional do evento ativo (`StageHeader`);
     - Fundo Monumental ($Z = -20.6\,\text{m}$): **Hero Showcase Wall** panorâmico ($33.6\,\text{m} \times 11.6\,\text{m}$), renderizando vídeos de pitch com áudio (`ScreenVideo`) e imagens de capa em alta definição (`ScreenImage`) guiados por estados narrativos;
     - Centro: Pódio de oratória escalonado em 2 níveis (`TieredPitchStage`) e cúpula zenital acústica (`AcousticCanopy`);
     - Primeiro Plano ($Z \approx 4.2\,\text{m}$ a $6.0\,\text{m}$): As 5 cadeiras físicas da banca com rotação de 180° e iluminação individual;
     - HUD Superior: Cronômetro cênico sincronizado (`StageHUD`) com alerta visual de contagem regressiva (<15s) e indicação de pausa;
     - Rodapé Esquerdo: Badge residual da startup no palco (`StageProjectBanner` — anotado formalmente com `@deprecated`, mantido temporariamente até a Phase 5C.6);
     - Rodapé Inferior: Dock nominal da banca de jurados (`StageJuryDock`) com cards translúcidos, avatares e anéis de neon reativos ao acionamento das cadeiras;
   - Dirigida 100% por eventos autoritativos e snapshots recebidos do backend.

3. **BACKEND (ASP.NET Core .NET 10):**
   - **Única fonte oficial da verdade** de todo o ecossistema;
   - Mantém e orquestra o `ActiveContext` thread-safe em memória via `ArenaProjectStore`;
   - Controla as máquinas de estados de Eventos (5 estados) e de Pitch (6 estágios);
   - Aplica a `PresentationPolicy` autoritativa por evento para transições e acionamento de cadeiras;
   - Processa o **Result Engine**: calcula o resultado formal da rodada em dois níveis (`Result` e `ApprovalMode`);
   - Emite deltas em broadcast em tempo real através do Hub SignalR (`/hubs/arena-poc`).

4. **INFRAESTRUTURA (Rede e Transporte):**
   - Camada de transporte transparente:
     - SignalR Hub / WebSockets para sincronização de eventos entre backend e clientes;
     - HTTP REST Minimal APIs para comandos autoritativos e snapshots;
     - `BroadcastChannel('arena_media_controls')` para controle de reprodução de mídia de latência zero entre o Cockpit e o telão 3D.
   - Protocolos e detalhes técnicos ficam encapsulados nos serviços de frontend (`useSignalR.js`, módulos de API), nunca vazando para o vocabulário das interfaces operacionais.

---

## 2. Motores Centrais de Negócio

### 2.1. ActiveContext & Estado Global Unificado

O `ActiveContext` centraliza em memória o estado operacional em tempo real da arena física:

```text
ActiveContext
├── CurrentEvent: Event (ID, Branding, Configurações de Temporização)
├── CurrentProject: Project (ID, Título, Equipe, Categoria, Mídias, VideoUrl, MediaItems)
├── PitchStage: PitchStage (Waiting, PitchRunning, QA, VotingOpen, VotingClosed, Finished)
├── PitchStageStartedAt: DateTimeOffset? (Âncora temporal oficial)
├── CurrentStageDurationSeconds: int (Duração configurada para o estágio atual)
├── IsPaused: bool (Indicador de congelamento do cronômetro)
├── TotalPausedSeconds: int (Compensação acumulada de pausas para evitar drift temporal)
└── Chairs: Dictionary<int, bool> (Estado de virada das cadeiras 1..5)
```

### 2.2. Event Lifecycle Engine (Governança de Eventos)

Os eventos da plataforma possuem um ciclo de vida explícito composto por 5 estados formais:

```mermaid
stateDiagram-v2
    [*] --> Draft: POST /api/events
    Draft --> Ready: Configuração concluída
    Ready --> Active: POST /api/events/{id}/activate (Atômico)
    Active --> Ready: Outro evento é ativado (Não-destrutivo)
    Active --> Finished: POST /api/events/{id}/finish
    Ready --> Finished: Encerramento direto
    Draft --> Finished: Cancelamento
    Finished --> Archived: POST /api/events/{id}/archive
    Draft --> Archived: POST /api/events/{id}/archive
    Ready --> Archived: POST /api/events/{id}/archive
    Archived --> [*]
```

- **Ativação Atômica Não-Destrutiva:** Apenas 1 evento pode estar `Active` por vez. Ao ativar um novo evento, o evento ativo anterior retorna para `Ready`, preservando a reversibilidade da mesa técnica.
- **Proteção de Arquivamento:** Rejeição com `HTTP 409 Conflict` se houver tentativa de arquivar o evento atualmente ativo na arena.
- **Duplicação Segura:** Permite clonar a estrutura e configurações de temporização de um evento existente em um novo ciclo em estado `Draft`.

### 2.3. Pitch Lifecycle Engine (Máquina de Estados da Apresentação)

Cada apresentação utiliza 6 estágios formais. `PitchRunning` é obrigatório; a configuração `PresentationRules` do evento decide se Q&A e Voting separado estão habilitados:

```mermaid
stateDiagram-v2
    [*] --> Waiting: Seleção de Projeto no Palco
    Waiting --> PitchRunning: Início da Apresentação
    PitchRunning --> QA: Se Q&A habilitado
    PitchRunning --> VotingOpen: Se Voting separado habilitado
    PitchRunning --> Finished: Encerramento direto
    PitchRunning --> Waiting: Reinício / Cancelamento
    QA --> VotingOpen: Se Voting separado habilitado
    QA --> Finished: Encerramento direto
    QA --> PitchRunning: Retorno para Pitch
    VotingOpen --> VotingClosed: Fechamento dos Votos
    VotingOpen --> QA: Se Q&A habilitado
    VotingOpen --> Finished: Se Voting separado desabilitado
    VotingClosed --> Finished: Conclusão da Rodada & Arquivamento
    VotingClosed --> VotingOpen: Reabertura Excepcional de Voto
    Finished --> [*]: Estado Estritamente Terminal
```

- **Rejeição Autoritativa (HTTP 422 Unprocessable Entity):** As transições são validadas no backend contra as `PresentationRules` do evento; etapas desabilitadas são rejeitadas sem alterar o estado.
- **Estado Terminal (`Finished`):** Uma vez em `Finished`, nenhuma transição direta é aceita. Uma nova rodada começa por seleção de projeto ou reset explícito.
- **Conclusão Automática:** Ao atingir `Finished`, o projeto ativo recebe automaticamente o status `ProjectStatus.Completed` e tem seu timestamp `PresentationEndedAt` gravado.

### 2.4. Pitch Timers & Regras Autoritativas de Acionamento

A dinâmica de contagem de tempo e bloqueio de acionamentos opera de forma autoritativa e sincronizada:

1. **Âncora Temporal no Backend:**
   O tempo decorrido e restante é calculado com precisão a partir de `PitchStageStartedAt`, deduzindo o `TotalPausedSeconds` e o tempo congelado durante pausas (`IsPaused = true`).
2. **Sincronização Contínua Sem Desvio (Drift-Free):**
   Tanto o cockpit do operador quanto o telão 3D utilizam tickers locais sincronizados ancorados em `remainingSeconds` e calibrados via eventos SignalR `PitchTimerUpdated` e `PitchStageChanged`.
3. **Ajustes Dinâmicos em Tempo Real:**
   O operador pode pausar, retomar ou adicionar tempo extra (+30s, +60s, +120s) a qualquer momento através de endpoints dedicados (`POST /api/pitch/pause`, `resume`, `adjust`).
4. **Permissões de Acionamento das Cadeiras (HTTP 409 Conflict):**
   O backend avalia as permissões independentes por fase em `PresentationRules`: Pitch, Q&A, VotingOpen e VotingClosed. É obrigatório haver evento e projeto ativos. `Waiting`, `Finished` e cronômetro expirado são sempre bloqueados; uma pausa também bloqueia por padrão, salvo permissão explícita. `LockoutEnabled` é mantido para compatibilidade, mas não substitui estas regras.

### 2.5. Round History & Result Engine

Ao concluir a rodada de apresentação (transição para `Finished` ou fechamento de evento), o sistema invoca o **Result Engine**:

- **Classificação em Dois Níveis:**
  1. `Result`:
     - `Approved`: 3 ou mais votos favoráveis ($\ge 60\%$ da banca de 5 cadeiras);
     - `Rejected`: 2 ou menos votos favoráveis ($< 60\%$ da banca);
     - `Inconclusive`: Interrupção sem conclusão normal ou sem apuração válida.
  2. `ApprovalMode`:
     - `Unanimous`: 5 votos favoráveis (100% de apoio);
     - `Majority`: 3 ou 4 votos favoráveis (maioria qualificada/simples);
     - `Minority`: 1 ou 2 votos favoráveis;
     - `None`: 0 votos favoráveis.
- **Snapshot Imutável da Rodada (`RoundHistoryEntry`):**
  A rodada é arquivada com integridade histórica completa contendo ID do evento, ID do projeto, dados da startup, histórico de estágios percorridos, composição da banca com nomes de jurados e registro individual de cada cadeira.
- **Proteção Contra Duplo Arquivamento (Idempotência):**
  Mecanismo de proteção impede que a mesma rodada de um projeto seja arquivada em duplicidade caso múltiplas chamadas de encerramento ocorram concorrentemente.

### 2.6. Judge Catalog & Event Jury Assignment

A plataforma formaliza a segregação canônica entre **Avaliador** (identidade individual) e **Cadeira** (posição física/lógica 1 a 5 no palco):

- **Catálogo Global de Jurados (`Judge`):**
  Armazena cadastro completo de jurados (`Id`, `Name`, `Company`, `Role`, `Specialty`, `Bio`, `PhotoUrl`, `IsActive`, `Email`).
- **Alocação por Evento (`EventJuryAssignment`):**
  O operador mapeia jurados ativos do catálogo às cadeiras 1 a 5 do evento selecionado via `PUT /api/events/{id}/jury`.
- **Dock Cênico de Palco (`StageJuryDock`):**
  O telão 3D exibe os cartões da banca alocada em tempo real com avatares, nomes e cargos, iluminando um anel de neon pulsante e ativando o badge "APOIADO" quando a cadeira correspondente é acionada.
- **Trilha de Auditoria Histórica:**
  O relatório e histórico da rodada vinculam o voto da cadeira nominalmente ao jurado que a ocupava.

---

## 3. Fluxos de Sequência Auditados

### 3.1. Acionamento de Cadeira com Regras Autoritativas

```mermaid
sequenceDiagram
    autonumber
    actor Avaliador as Avaliador / Banca
    participant ESP as ESP32 / Botão Físico
    participant API as Backend (Minimal API)
    participant Engine as PresentationPolicy & Store
    participant Hub as SignalR Hub (/hubs/arena-poc)
    participant Stage as Telão Público (/stage)
    participant OP as Cockpit Operador (/operator)

    Avaliador->>ESP: Pressiona botão arcade (GPIO 18)
    Note over ESP: Debounce 50ms (Hardware)
    ESP->>API: POST /api/chair-press {"chairId": 1}
    
    API->>Engine: Valida cadeira, evento/projeto, fase, pausa e expiração
    
    alt Evento/projeto inativo OU fase negada OU pausa/expiração bloqueia
        Engine-->>API: Rejeição pela regra configurada
        API-->>ESP: 409 Conflict {"accepted": false, "error": "..."}
        Note over ESP: LED indica rejeição / sem giro
    else Regra permite acionamento
        Engine->>Engine: chairStates[1] = true
        Engine-->>API: Voto Aceito
        API-->>ESP: 200 OK {"accepted": true, "chairId": 1}
        Note over ESP: LED double-blink (confirmação)

        par Broadcast Realtime
            API->>Hub: Notifica evento ChairTurned (chairId: 1)
            Hub-->>Stage: Evento SignalR: ChairTurned { chairId: 1 }
            Stage->>Stage: GSAP: rotaciona cadeira 1 em 180°, spotlight e dock glow
        and
            Hub-->>OP: Evento SignalR: ChairTurned { chairId: 1 }
            OP->>OP: Atualiza cadeira 1 para "VIRADA", atualiza placar e dock nominal
        end
    end
```

### 3.2. Fluxo de Reset Autoritativo

```mermaid
sequenceDiagram
    autonumber
    actor Operador as Operador da Mesa
    participant OP as Cockpit (/operator)
    participant API as Backend (Minimal API)
    participant Hub as SignalR Hub (/hubs/arena-poc)
    participant Stage as Telão Público (/stage)

    Operador->>OP: Clica em "Resetar Arena"
    OP->>OP: Ativa estado "Resetando..." (loading + proteção contra duplo clique)
    OP->>API: POST /api/reset
    
    Note over API: Define chairStates[1..5] = false em memória
    API-->>OP: 200 OK {"message": "Todas as cadeiras foram resetadas."}

    par Broadcast de Zeramento
        API->>Hub: Dispara ChairsReset
        Hub-->>Stage: Evento SignalR: ChairsReset
        Stage->>Stage: GSAP: retorna as 5 cadeiras para a posição inicial (0°)
    and
        Hub-->>OP: Evento SignalR: ChairsReset
        OP->>OP: Zera placar para 0/5, define cadeiras para "EM ESPERA" e reabilita botão
    end
```

---

## 4. Contratos de Interface da Plataforma

### 4.1. Endpoints REST Canônicos

| Grupo | Método | Endpoint | Descrição / Regra de Negócio |
| :--- | :--- | :--- | :--- |
| **Cadeiras** | `POST` | `/api/chair-press` | Acionamento oficial de cadeira validado pela política de fase do evento (`409 Conflict` quando negado). |
| | `POST` | `/api/support` | Alias de compatibilidade para protótipos de hardware legados (`seatNumber`). |
| | `POST` | `/api/reset` | Reset autoritativo zerando as 5 cadeiras para 0° e emitindo `ChairsReset`. |
| **Sistema** | `GET` | `/api/state` | Snapshot completo de hidratação (cadeiras, evento ativo, projeto ativo, pitch, banca). |
| | `GET` | `/api/status` | Health check básico de liveness da API. |
| **Eventos** | `GET` | `/api/events` | Catálogo geral de eventos com suporte a filtro `?status=...`. |
| | `GET` | `/api/events/current` | Consulta do evento ativo atual da arena. |
| | `GET` | `/api/events/{id}` | Detalhes de um evento específico por ID. |
| | `POST` | `/api/events` | Criação de novo evento em estado `Draft`. |
| | `PUT` | `/api/events/{id}` | Edição de metadados, branding e timers (bloqueia promoção direta para `Active`). |
| | `PUT` | `/api/events/current` | Atualização direta de metadados e branding do evento ativo. |
| | `POST` | `/api/events/{id}/activate` | Ativação atômica e não-destrutiva de evento na arena. |
| | `POST` | `/api/events/{id}/finish` | Encerramento formal do evento e arquivamento de rodada pendente. |
| | `POST` | `/api/events/{id}/archive` | Arquivamento protegido (rejeita evento ativo com `409 Conflict`). |
| | `POST` | `/api/events/{id}/duplicate` | Duplicação de evento para novo ciclo em `Draft`. |
| **Projetos** | `GET` | `/api/projects` | Listagem de pitches do evento (`?includeCompleted=true` opcional). |
| | `GET` | `/api/projects/{id}` | Detalhes de um projeto específico. |
| | `POST` | `/api/projects` | Cadastro de projeto na fila do evento ativo (com suporte a mídias e galeria JSONB). |
| | `PUT` | `/api/projects/{id}` | Edição dos dados, vídeo e mídias de um projeto. |
| | `DELETE` | `/api/projects/{id}` | Exclusão de projeto (bloqueia exclusão do projeto ativo com `409 Conflict`). |
| | `POST` | `/api/projects/{id}/select` | Seleção autoritativa do projeto no palco com reset das cadeiras e inicialização em `Waiting`. |
| **Uploads** | `POST` | `/api/upload` | Upload seguro de imagens/mídias (PNG, JPG, WebP, SVG até 20MB) servido em `/uploads/*`. |
| **Pitch Lifecycle** | `GET` | `/api/pitch/state` | Consulta do estado atual e transições permitidas; `canChairPress` e `chairPressDenialReason` descrevem a permissão efetiva de acionamento. |
| | `POST` | `/api/pitch/transition` | Transição formal de estágio (`422 Unprocessable` para transições inválidas). |
| | `POST` | `/api/pitch/reset` | Reinício do ciclo da apresentação para `Waiting` com neutralização de cadeiras. |
| **Timers** | `POST` | `/api/pitch/timer/pause` | Congela a contagem do cronômetro da apresentação. |
| | `POST` | `/api/pitch/timer/resume` | Retoma a contagem do cronômetro sem drift temporal. |
| | `POST` | `/api/pitch/timer/adjust` | Adiciona ou subtrai segundos (+30s, +60s, +120s) ao estágio corrente. |
| **Histórico** | `GET` | `/api/rounds` | Consulta do histórico consolidado de rodadas arquivadas. |
| | `GET` | `/api/rounds/last` | Detalhes da última rodada arquivada. |
| | `GET` | `/api/rounds/{id}` | Detalhes de um snapshot imutável de rodada específica. |
| **Jurados** | `GET` | `/api/judges` | Catálogo global de jurados cadastrados (`?includeInactive=bool` opcional). |
| | `GET` | `/api/judges/{id}` | Detalhes de um jurado do catálogo. |
| | `POST` | `/api/judges` | Cadastro de novo jurado com foto, bio e dados profissionais. |
| | `PUT` | `/api/judges/{id}` | Atualização cadastral de jurado existente. |
| | `DELETE` | `/api/judges/{id}` | Desativação/exclusão lógica de jurado do catálogo. |
| | `GET` | `/api/events/{id}/jury` | Consulta da composição da banca (cadeiras 1..5) do evento. |
| | `PUT` | `/api/events/{id}/jury` | Alocação das 5 cadeiras do evento a jurados do catálogo. |

### 4.2. Eventos SignalR (Hub `/hubs/arena-poc`)

| Evento | Direção | Payload Principal | Efeito nas Aplicações Conectadas |
| :--- | :---: | :--- | :--- |
| `ChairTurned` | Server $\rightarrow$ Client | `{ chairId, timestamp, source }` | Gira a cadeira no telão 3D, acende halo no dock do jurado e atualiza placar do operador. |
| `ChairsReset` | Server $\rightarrow$ Client | *Sem payload* | Retorna as 5 cadeiras para 0° e zera o placar em todas as telas conectadas. |
| `CurrentProjectChanged` | Server $\rightarrow$ Client | `{ project, previousProjectId, timestamp }` | Atualiza o projeto no palco e telão monumental e destaca a linha na fila do operador. |
| `EventBrandingUpdated` | Server $\rightarrow$ Client | `{ eventId, branding, timestamp }` | Interpola dinamicamente as cores dos neons cênicos e atualiza a identidade visual. |
| `ActiveEventChanged` | Server $\rightarrow$ Client | `{ event, timestamp }` | Reconcilia o evento ativo da arena, sincronizando o catálogo do operador e o telão. |
| `PitchStageChanged` | Server $\rightarrow$ Client | `{ projectId, currentStage, stageCode, ... }` | Atualiza o badge de palco, avança o stepper do operador e calibra o cronômetro. |
| `PitchTimerUpdated` | Server $\rightarrow$ Client | `{ remainingSeconds, isPaused, ... }` | Sincroniza o cronômetro visual em tempo real no telão e no cockpit sem desvios. |
| `RoundArchived` | Server $\rightarrow$ Client | `{ roundId, projectId, result, approvalMode, ... }` | Notifica a consolidação da rodada e atualiza o histórico do operador. |
| `EventJuryUpdated` | Server $\rightarrow$ Client | `{ eventId, assignments: [...] }` | Atualiza nominalmente os nomes, fotos e cargos da banca no telão e na mesa técnica. |

---

## 5. Resiliência: Reconexão e Reconciliação Automática

O serviço de comunicação em tempo real (`frontend/src/services/useSignalR.js`) implementa garantias contra instabilidades de rede locais em eventos presenciais:

1. **Reconexão Automática com Backoff:**
   Tentativas escalonadas em `[0, 2000, 5000, 10000, 30000]` ms, seguidas de loop contínuo de reconexão a cada 5 segundos em caso de queda persistente.
2. **Abstração Semântica para o Usuário:**
   - Durante tentativas: operador vê *"Tentando restabelecer comunicação..."*;
   - Em queda prolongada: *"Sistema indisponível. Tentando reconectar..."*;
   - Ao restabelecer: *"Sistema Operacional"* / *"Telão Conectado"*.
3. **Resync Automático via Versão de Conexão (`reconnectVersion`):**
   A cada reconexão bem-sucedida, um contador interno é incrementado. O orquestrador raiz consulta imediatamente o snapshot `GET /api/state`, reconciliando cadeiras, pitch, cronômetro e banca sem demandar intervenção do operador (F5 manual).

---

## 6. Persistência, Hot-Cache e Resiliência Operacional (Fase 4 Homologada)

Conforme estabelecido nas decisões arquiteturais [ADR-016](decision-records/ADR-016-offline-first-persistence-strategy.md), [ADR-018](decision-records/ADR-018-efcore10-npgsql-migrations-portable.md), [ADR-019](decision-records/ADR-019-dbcontext-factory-hybrid-store.md), [ADR-020](decision-records/ADR-020-snapshot-pattern-and-lock-separation.md) e [ADR-021](decision-records/ADR-021-crash-recovery-and-rehydration-strategy.md), a plataforma adota o **PostgreSQL Portable 18.6** com **EF Core 10** e **Npgsql 10** como motor de persistência relacional local ACID, combinando **Hot Cache em RAM** com o **Snapshot Pattern** para garantir latência ultra-baixa e recuperação total pós-falha.

```text
REST API / SignalR Hub / ESP32 Hardware
             │
             ▼
    lock (_contextLock)  <--- Mutação imediata do Hot Cache em RAM (< 0.1ms)
             │
             ├── Cria ActiveSessionSnapshot (record imutável)
             └── Libera _contextLock (Zero contenção para leituras)
             │
             ▼
    lock (_dbPersistenceLock)  <--- Persistência fora da região crítica de memória
             │
             ▼
    IDbContextFactory<ArenaDbContext>
             │
             ▼
    PostgreSQL Portable 18.6 (localhost:5432 — active_session_state, events, projects, ...)
```

### 6.1. Hot Cache & Lock Separation
- **`_contextLock`:** Exclusão mútua de altíssima velocidade em memória RAM para leitura e mutação das variáveis de palco (`_chairStates`, `_pitchStage`, timers, startup ativa). Nenhuma chamada de banco de dados ou I/O de rede é executada sob este lock.
- **`_dbPersistenceLock`:** Sincroniza a persistência relacional de snapshots imutáveis (`ActiveSessionSnapshot`) sem concorrer com o loop de eventos ou travar a Minimal API.

### 6.2. Persistência de Cadeiras Físicas (`turned_chairs int[]`)
O acionamento das 5 cadeiras físicas pelos jurados é persistido de forma atômica utilizando o tipo nativo PostgreSQL `int[]` na tupla singleton de `active_session_state`. Em caso de reboot ou crash, o estado das cadeiras é restaurado com exatidão (`[1, 3, 4]`).

### 6.3. Crash Recovery Engine & Paused Recovery Strategy
Na inicialização do backend em `RehydrateSessionState()`:
1. **Detecção de Sessão Interrompida:** Se o estágio persistido for ativo (`PitchRunning`, `QA`, `VotingOpen`) e `IsPaused == false`, o sistema identifica que ocorreu uma queda anômala.
2. **Estratégia Paused Recovery:** O sistema **NÃO descarta o pitch para Waiting**. O estágio original é preservado, as cadeiras viradas são restauradas e o cronômetro é forçado para o estado **`Paused`**.
3. **Preservação Temporal no Checkpoint:** O tempo restante é congelado exatamente no ponto registrado no último snapshot válido (`LastCheckpointAt`), garantindo que o cronômetro não continue correndo durante a indisponibilidade física do servidor.
4. **Decisão Soberana do Operador:** O operador na mesa técnica decide entre **Retomar (`POST /api/pitch/timer/resume`)** ou **Reiniciar (`POST /api/pitch/reset`)**, conferindo total previsibilidade e governança à produção do evento.
5. **Metadados de Diagnóstico:** Flags `RecoveredFromCrash`, `InterruptedStage`, `RecoveredAt` e `LastCheckpointAt` são expostas nos DTOs para auditoria.

---

## 7. Subsistema de Hardware & Firmware ESP32 (Baseline Oficial v0.5.0)

Conforme estabelecido na decisão arquitetural [ADR-028: Firmware Architecture & Hardware Integration Strategy](decision-records/ADR-028-firmware-architecture-hardware-integration.md), o subsistema embarcado é formalmente homologado como um **sensor transdutor e ponte de eventos de baixa latência**, mantendo a autoridade integral do backend e a operação offline-first:

```text
                                  REDE LOCAL / WI-FI 2.4 GHz
            [Botão Físico ESP32]                   [Simulador de Testes]
            (GPIO 18 / Debounce)                   (scripts/simulate-esp32)
                     │                                       │
                     └───────────────────┬───────────────────┘
                                         │ HTTP POST /api/chair-press (Fail-Fast < 1s)
                                         ▼
                     ┌──────────────────────────────────────────────┐
                     │             BACKEND ARENA VOICE              │
                     │     ASP.NET Core (.NET 10 Minimal API)       │
                     │             Binds em 0.0.0.0:5000            │
                     ├──────────────────────────────────────────────┤
                     │ • PresentationRules por fase/evento (409)    │
                     │ • Audit Trail (audit_events com ms e IP)     │
                     │ • Persistência ACID (turned_chairs int[])    │
                     │ • Hub SignalR Realtime (/hubs/arena-poc)     │
                     └──────────────┬───────────────────────────────┘
                                    │
           ┌────────────────────────┴────────────────────────┐
           ▼ Broadcast Realtime (SignalR)                      ▼ Snapshot REST (/api/state)
┌──────────────────────────────────────┐     ┌──────────────────────────────────────┐
│      /stage — TELÃO PÚBLICO 3D       │     │    /operator — COCKPIT DA MESA       │
│    (Experiência Cênica / Telão)      │     │     (Gestão e Operação da Sessão)    │
├──────────────────────────────────────┤     ├──────────────────────────────────────┤
│ • Web Audio Synth (< 50ms)           │     │ • Placar e Status das 5 Cadeiras     │
│ • Rotação Procedural 3D com GSAP     │     │ • Stepper e Controles de Pitch       │
│ • Glow Neon e Dock de Jurados        │     │ • Bypass Manual (Fase 7A)            │
└──────────────────────────────────────┘     └──────────────────────────────────────┘
```

---

## 8. Motor de Mídia do Hero Showcase Wall & Controle ao Vivo (Phase 5C)

Consolidado em [ADR-029](decision-records/ADR-029-hero-wall-media-engine-and-narrative-states.md) e [ADR-030](decision-records/ADR-030-project-media-persistence-jsonb.md), a experiência cênica do telão monumental transforma o projeto no protagonista absoluto através de uma arquitetura declarativa e reativa:

### 8.1. Máquina de Estados Narrativos (`wallMode`)
O hook [`useHeroWallMedia.js`](file:///c:/Users/ANDREROC/Documents/arena-voice-poc/frontend/src/hooks/useHeroWallMedia.js) traduz o contexto de sessão em 5 modos visuais:
- **`event-idle`:** Billboard institucional com logotipo e capa do evento ativo quando não há projeto selecionado.
- **`waiting`:** Exibição da imagem de capa (`coverImageUrl`) do projeto em formato panorâmico com gradientes de fusão e lower-third.
- **`pitch-live`:** Ativação do subcomponente `ScreenVideo` com `useVideoTexture` e **áudio desmutado**. Em caso de ausência ou falha de vídeo, ativa fallback determinístico para a capa (`ScreenImage`).
- **`voting`:** Transição imediata para a imagem de capa estática; o áudio do vídeo é cortado instantaneamente para garantir foco na banca.
- **`result`:** Imagem do projeto acompanhada de iluminação cênica de celebração em caso de aprovação.

### 8.2. Protocolo de Comunicação de Mídia via `BroadcastChannel`
A comunicação entre o Cockpit (`OperatorMediaControl.jsx`) e a cena 3D (`HeroShowcaseWall.jsx`) utiliza o canal nativo `BroadcastChannel('arena_media_controls')` com latência intra-navegador $< 5\,\text{ms}$:

| Direção | Mensagem | Payload | Descrição |
| :--- | :--- | :--- | :--- |
| Cockpit $\rightarrow$ Stage | `PLAY` | — | Inicia ou retoma a reprodução do vídeo. |
| Cockpit $\rightarrow$ Stage | `PAUSE` | — | Pausa a reprodução no frame atual. |
| Cockpit $\rightarrow$ Stage | `RESTART` | — | Move o cursor para `00:00` e dispara o play. |
| Cockpit $\rightarrow$ Stage | `SEEK` | `{ time: number }` | Salta diretamente para o timestamp em segundos. |
| Cockpit $\rightarrow$ Stage | `VOLUME` | `{ volume: number }` | Atualiza o volume (0.0 a 1.0) e muta se for 0. |
| Cockpit $\rightarrow$ Stage | `UNMUTE` | — | Desmuta e restaura o volume de sessão. |
| Cockpit $\rightarrow$ Stage | `REQUEST_STATUS` | — | Solicita status atual ao montar o Cockpit. |
| Stage $\rightarrow$ Cockpit | `MEDIA_STATUS` | `{ isPlaying, currentTime, duration, volume, isMuted, isEnded, isAudioBlocked }` | Telemetria contínua a cada ~250ms via evento `timeupdate`. |

### 8.3. Persistência Relacional de Mídia de Projetos (JSONB)
A entidade `Project` armazena `LogoUrl`, `CoverImageUrl`, `VideoUrl` e uma coleção dinâmica `MediaItems` serializada em coluna nativa `jsonb` no PostgreSQL 18.6 via EF Core 10, garantindo sobrevivência total a restarts e dispensando tabelas associativas prematuras.
