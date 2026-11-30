# Manual de Testes Operacionais — Arena Voice POC

Este manual define os procedimentos padronizados de validação manual ponta a ponta da **Arena Voice POC** em ambiente local Windows (CMD + PostgreSQL + .NET 10 + React/Vite + SignalR + AudioEngine + Stage 3D).

> **Regra de Segurança:** Nunca registre senhas reais, tokens JWT ou chaves `X-Device-Key` nas evidências deste manual. Utilize os perfis seed locais (`admin@arenavoice.local`, `operator@arenavoice.local`, `viewer@arenavoice.local`).

---

## Módulo 1 — Inicialização e Saúde do Ambiente

### TEST 01 — Diagnóstico Prévio via CMD
- **Objetivo:** Verificar ferramentas portáteis, precedência de configuração e disponibilidade de portas antes da inicialização.
- **Pré-requisitos:** Terminal CMD aberto na raiz do repositório `arena-voice-poc`.
- **Procedimento:**
  1. Executar `scripts\diagnose-arena.cmd`.
  2. Observar a listagem de ferramentas (`dotnet`, `node`, `npm.cmd`, `psql`, `pg_isready`, `pg_ctl`, `curl`).
  3. Confirmar a fonte de conexão PostgreSQL exibida com senha mascarada (`Password=***;`).
- **Resultado Esperado:** `0 FAIL`, todas as ferramentas obrigatórias marcadas com `[PASS]`.
- **Resultado Observado:** `[ ] PASS  [ ] FAIL`
- **Evidência:** Captura do resumo final (`RESUMO DO DIAGNOSTICO: X PASS | Y WARN | 0 FAIL`).
- **Em caso de falha:** Consultar `docs\LOCAL_DEVELOPMENT.md` seção 6 e verificar se `devtools\portable\` existe ou se o `.env` aponta para caminhos válidos.

### TEST 02 — Inicialização Unificada da Plataforma
- **Objetivo:** Subir PostgreSQL, Backend e Frontend com um único comando CMD.
- **Pré-requisitos:** Portas `5000` e `5173` livres (ou serviços já saudáveis).
- **Procedimento:**
  1. Executar `scripts\start-arena.cmd`.
  2. Aguardar a validação do PostgreSQL (`127.0.0.1:5432`), do Backend (`/health`) e do Frontend (`:5173`).
- **Resultado Esperado:** Mensagem `ARENA VOICE POC INICIADA COM SUCESSO!` com URLs exibidas e exit code `0`.
- **Resultado Observado:** `[ ] PASS  [ ] FAIL`
- **Evidência:** Print da saída do CMD ou resposta `200 OK` em `http://127.0.0.1:5000/health`.
- **Em caso de falha:** Inspecionar `%TEMP%\arena-voice-runtime\backend.log` e `%TEMP%\arena-voice-runtime\frontend.log`.

### TEST 03 — Saúde do Banco de Dados e Migrations EF Core
- **Objetivo:** Confirmar que as 9 migrations EF Core e os seeds estão aplicados no banco `arena_voice`.
- **Pré-requisitos:** Ambiente iniciado via `scripts\start-arena.cmd`.
- **Procedimento:**
  1. Executar `scripts\diagnose-arena.cmd`.
  2. Verificar a seção `[4] BANCO DE DADOS POSTGRESQL E MIGRATIONS EF CORE`.
- **Resultado Esperado:** `[PASS] Conexao autenticada ao banco 'arena_voice'`, `Migrations EF aplicadas: 9`, `SoundLibrary: >= 12`, `SoundMappings: >= 25`.
- **Resultado Observado:** `[ ] PASS  [ ] FAIL`
- **Evidência:** Linha `[INFO] Migrations EF aplicadas: 9` no console.
- **Em caso de falha:** Verificar `logfile.log` do PostgreSQL portátil e confirmar se a string de conexão aponta para o banco `arena_voice`.

---

## Módulo 2 — Autenticação, Autorização e Perfis (RBAC)

### TEST 04 — Login com Perfil Admin
- **Objetivo:** Validar autenticação JWT e acesso total ao Cockpit e área administrativa.
- **Pré-requisitos:** Backend e Frontend ativos (`http://localhost:5173`).
- **Procedimento:**
  1. Acessar `http://localhost:5173/login` (ou tela de login exibida ao acessar `/operator`).
  2. Autenticar com `admin@arenavoice.local`.
  3. Verificar redirecionamento para o Cockpit e presença de controles administrativos (Usuários, Áudio).
- **Resultado Esperado:** Login bem-sucedido (`200 OK` em `/api/auth/login`) e sessão ativa sem erros no console do navegador.
- **Resultado Observado:** `[ ] PASS  [ ] FAIL`
- **Evidência:** Cockpit carregado exibindo usuário autenticado com role `Admin`.
- **Em caso de falha:** Validar seed de usuários no banco (`users`) e logs do backend.

### TEST 05 — Restrição RBAC para Perfil Viewer
- **Objetivo:** Garantir que um usuário `Viewer` não consegue alterar configurações de áudio nem executar comandos de show.
- **Pré-requisitos:** Credenciais de `viewer@arenavoice.local`.
- **Procedimento:**
  1. Fazer login com `viewer@arenavoice.local`.
  2. Tentar acessar `/operator/audio` ou disparar criação/edição via API sem permissão de operador/admin.
- **Resultado Esperado:** Rotas administrativas bloqueadas na UI e endpoints de escrita retornando `403 Forbidden`.
- **Resultado Observado:** `[ ] PASS  [ ] FAIL`
- **Evidência:** Status `403` no Network tab ou bloqueio visual de rota protegida.
- **Em caso de falha:** Verificar políticas `RequireAuthorization` em `Program.cs` e `SoundLibraryEndpoints.cs`.

### TEST 06 — Logout e Invalidamento de Sessão
- **Objetivo:** Confirmar que o logout limpa os tokens locais e revoga o acesso às rotas protegidas.
- **Pré-requisitos:** Sessão autenticada ativa.
- **Procedimento:**
  1. Clicar em **Sair / Logout** no Cockpit.
  2. Tentar navegar novamente para `/operator/audio`.
- **Resultado Esperado:** Usuário redirecionado para login; chamadas subsequentes sem token retornam `401 Unauthorized`.
- **Resultado Observado:** `[ ] PASS  [ ] FAIL`
- **Evidência:** Redirecionamento automático para login após logout.
- **Em caso de falha:** Inspecionar `AuthContext` e endpoint `/api/auth/logout`.

---

## Módulo 3 — Cockpit do Operador e Gestão de Sessão

### TEST 07 — Seleção/Criação de Evento e Participante (Projeto)
- **Objetivo:** Preparar o show com um evento ativo e pelo menos um participante/projeto selecionado.
- **Pré-requisitos:** Logado como `Admin` ou `Operator` em `http://localhost:5173/operator`.
- **Procedimento:**
  1. Selecionar um evento existente ou criar um novo evento de ensaio.
  2. Selecionar ou cadastrar um participante/projeto.
  3. Definir o participante como ativo na sessão.
- **Resultado Esperado:** Cockpit exibe o evento e participante ativos; estado inicial `Waiting`.
- **Resultado Observado:** `[ ] PASS  [ ] FAIL`
- **Evidência:** Estado sincronizado exibindo nome do participante no Cockpit e no Palco 3D.
- **Em caso de falha:** Checar Network tab (`/api/events`, `/api/projects`, `/api/session/select-project`).

### TEST 08 — Configuração do Painel de Jurados (5 Cadeiras)
- **Objetivo:** Confirmar associação das 5 cadeiras de jurados ao evento ativo.
- **Pré-requisitos:** Evento selecionado no Cockpit.
- **Procedimento:**
  1. Verificar as 5 cadeiras configuradas no Cockpit.
  2. Garantir que todas estão em estado inicial `Não Virou` (`Turned = false`).
- **Resultado Esperado:** 5 cadeiras visíveis no Cockpit e no Palco 3D em posição de repouso (viradas de costas).
- **Resultado Observado:** `[ ] PASS  [ ] FAIL`
- **Evidência:** Visualização simultânea das 5 cadeiras em repouso no palco.
- **Em caso de falha:** Verificar `/api/judges` e `event_jury_assignments`.

### TEST 09 — Sincronização Cockpit ↔ Palco 3D em Abas Distintas
- **Objetivo:** Validar comunicação SignalR em tempo real entre duas abas do navegador.
- **Pré-requisitos:** Aba 1 aberta em `/operator`; Aba 2 aberta no Palco 3D (`/`).
- **Procedimento:**
  1. No Cockpit (Aba 1), alterar o participante ativo ou iniciar a apresentação.
  2. Observar a Aba 2 sem recarregar a página.
- **Resultado Esperado:** Aba 2 reflete a mudança instantaneamente via SignalR (`/hubs/arena-poc`).
- **Resultado Observado:** `[ ] PASS  [ ] FAIL`
- **Evidência:** WebSocket conectado (`101 Switching Protocols`) e atualização imediata no Palco 3D.
- **Em caso de falha:** Conferir `VITE_SIGNALR_URL` e logs de conexão SignalR no console.

---

## Módulo 4 — Fluxo Completo do Show (Show Flow)

### TEST 10 — Ciclo Completo Padrão (Waiting → PitchRunning → VotingOpen → VotingClosed → Finished)
- **Objetivo:** Executar um round completo seguindo as transições válidas da máquina de estados.
- **Pré-requisitos:** Sessão preparada em `Waiting` com projeto ativo.
- **Procedimento:**
  1. Avançar para `PitchRunning` (Início do Pitch).
  2. Avançar para `VotingOpen` (Abertura da Votação).
  3. Avançar para `VotingClosed` (Encerramento da Votação).
  4. Avançar para `Finished` (Finalização do Round).
- **Resultado Esperado:** Todas as transições aceitas com HTTP `200`, histórico do round registrado e áudio correspondente disparado.
- **Resultado Observado:** `[ ] PASS  [ ] FAIL`
- **Evidência:** Round listado no histórico e transições visíveis no Cockpit.
- **Em caso de falha:** Verificar regras de transição em `Program.cs` e `round_history_entries`.

### TEST 11 — Bloqueio de Transições Inválidas
- **Objetivo:** Garantir integridade da máquina de estados contra pulos de etapa (ex: `Waiting` → `Finished`).
- **Pré-requisitos:** Sessão em `Waiting`.
- **Procedimento:**
  1. Enviar requisição (ou acionar fluxo inválido) tentando ir diretamente de `Waiting` para `Finished`.
- **Resultado Esperado:** Backend rejeita a operação com HTTP `422 Unprocessable Entity` sem corromper o estado atual.
- **Resultado Observado:** `[ ] PASS  [ ] FAIL`
- **Evidência:** Resposta `422` registrada e estado mantido em `Waiting`.
- **Em caso de falha:** Validar validação de transições no backend.

### TEST 12 — Reset no Meio do Show (`ArenaReset`)
- **Objetivo:** Validar recuperação limpa após reset durante votação em andamento.
- **Pré-requisitos:** Sessão em `VotingOpen` com pelo menos 1 cadeira virada.
- **Procedimento:**
  1. Acionar **Reset da Arena** no Cockpit.
  2. Verificar estado da sessão, cadeiras e áudio de loop.
- **Resultado Esperado:** Sessão retorna para `Waiting`, cadeiras voltam para repouso e loops musicais sofrem fade-out limpo.
- **Resultado Observado:** `[ ] PASS  [ ] FAIL`
- **Evidência:** Palco 3D resetado e sem sobreposição de áudio residual.
- **Em caso de falha:** Verificar `AudioEventSubscriber` no handler de `ArenaReset`.

---

## Módulo 5 — Simulação / Hardware ESP32 e Jurados

### TEST 13 — Rejeição de Hardware sem `X-Device-Key`
- **Objetivo:** Garantir proteção contra acionamentos não autenticados nos endpoints de hardware.
- **Pré-requisitos:** Backend ativo.
- **Procedimento:**
  1. Enviar `POST http://127.0.0.1:5000/api/esp32/chair/1/turn` sem header `X-Device-Key`.
- **Resultado Esperado:** Backend responde `401 Unauthorized`.
- **Resultado Observado:** `[ ] PASS  [ ] FAIL`
- **Evidência:** Status HTTP `401` retornado.
- **Em caso de falha:** Verificar `AuthOptions.RequireDeviceKey` e middleware de device auth.

### TEST 14 — Virada Individual via Simulador ESP32 e Idempotência
- **Objetivo:** Confirmar acionamento físico simulado e proteção contra clique duplo (debounce/idempotência).
- **Pré-requisitos:** Sessão em `VotingOpen`; `ARENA_DEVICE_API_KEY` configurada.
- **Procedimento:**
  1. Executar `scripts\simulate-esp32.cmd` (ou acionar cadeira 1 com `X-Device-Key` válido).
  2. Repetir o acionamento da mesma cadeira 1 em seguida.
- **Resultado Esperado:** Primeira chamada vira a cadeira 1 no Palco 3D e dispara som de virada; segunda chamada é idempotente sem duplicar animação nem áudio.
- **Resultado Observado:** `[ ] PASS  [ ] FAIL`
- **Evidência:** Apenas 1 virada contabilizada para a cadeira 1.
- **Em caso de falha:** Conferir `chair.turn` no backend e logs de evento no `ExperienceEventBus`.

### TEST 15 — Viradas Simultâneas e Unanimidade (5/5)
- **Objetivo:** Validar concorrência entre múltiplos jurados e evento especial de unanimidade.
- **Pré-requisitos:** Sessão em `VotingOpen`, 0 cadeiras viradas.
- **Procedimento:**
  1. Disparar viradas simultâneas para as cadeiras 1 a 5.
  2. Observar o Palco 3D e o áudio ao atingir 5/5.
- **Resultado Esperado:** Todas as 5 cadeiras contabilizadas sem perda de estado; evento `chair.unanimous` dispara fanfarra e celebração.
- **Resultado Observado:** `[ ] PASS  [ ] FAIL`
- **Evidência:** Placar `5/5` no Cockpit e celebração visual/sonora no Palco 3D.
- **Em caso de falha:** Verificar locks/concorrência no `PostgresArenaProjectStore` e `AudioEngine`.

---

## Módulo 6 — Lockout, Timers e Regras de Votação

### TEST 16 — Política de Lockout em `Waiting` e Após `VotingClosed`
- **Objetivo:** Validar que acionamentos fora da janela permitida respeitam a política `LockoutEnabled` do evento.
- **Pré-requisitos:** Evento configurado e sessão em `Waiting` (e posteriormente `VotingClosed`).
- **Procedimento:**
  1. Acionar botão de cadeira via ESP32 com sessão em `Waiting`.
  2. Repetir após transição para `VotingClosed`.
- **Resultado Esperado:** Com `LockoutEnabled=true`, o acionamento fora de `VotingOpen` é bloqueado conforme regra do evento; nenhuma cadeira vira indevidamente.
- **Resultado Observado:** `[ ] PASS  [ ] FAIL`
- **Evidência:** Estado das cadeiras permanece inalterado fora da janela de votação.
- **Em caso de falha:** Revisar validação de `LockoutEnabled` e `test-timers-lockout.cjs`.

### TEST 17 — Timer de Votação e Encerramento
- **Objetivo:** Verificar contagem regressiva de votação e consistência entre Cockpit e Palco 3D.
- **Pré-requisitos:** Sessão em `VotingOpen` com timer configurado.
- **Procedimento:**
  1. Acompanhar o timer regressivo na UI durante a votação.
  2. Observar os últimos segundos (`voting.countdown_tick`) e o fechamento (`voting.closed`).
- **Resultado Esperado:** Timer sincronizado e som de encerramento (`stage-braam-impact-dark`) executado no fechamento.
- **Resultado Observado:** `[ ] PASS  [ ] FAIL`
- **Evidência:** Transição limpa ao fim da contagem sem dessincronização.
- **Em caso de falha:** Conferir `ExperienceEventBus` para eventos `voting.countdown_tick` e `voting.closed`.

---

## Módulo 7 — Palco 3D (Stage 3D) e Experiência Visual

### TEST 18 — Renderização 3D e Animação de Cadeiras
- **Objetivo:** Confirmar integridade visual da cena Three.js / React Three Fiber e rotação das cadeiras.
- **Pré-requisitos:** Navegador com WebGL habilitado em `http://localhost:5173`.
- **Procedimento:**
  1. Abrir o Palco 3D e observar iluminação, palco e as 5 cadeiras.
  2. Virar ao menos 2 cadeiras durante `VotingOpen`.
- **Resultado Esperado:** Cadeiras executam rotação suave de 180° em direção ao palco, alterando iluminação/destaque sem queda de FPS crítica ou erros WebGL no console.
- **Resultado Observado:** `[ ] PASS  [ ] FAIL`
- **Evidência:** Ausência de erros no Console do DevTools e rotação concluída.
- **Em caso de falha:** Inspecionar componentes Three.js em `frontend\src\components\`.

### TEST 19 — Hero Wall e Estados Narrativos
- **Objetivo:** Validar exibição correta de mídias/identidade no Hero Wall conforme o estado do show.
- **Pré-requisitos:** Evento com mídia configurada; Palco 3D aberto.
- **Procedimento:**
  1. Alternar entre `Waiting` (standby), `PitchRunning` e `Finished`.
  2. Observar o painel Hero Wall ao fundo do palco.
- **Resultado Esperado:** Hero Wall alterna o conteúdo narrativo sem sobreposição visual com as cadeiras ou UI.
- **Resultado Observado:** `[ ] PASS  [ ] FAIL`
- **Evidência:** Renderização nítida dos estados narrativos no Hero Wall.
- **Em caso de falha:** Verificar `docs\phase-5c-3-narrative-states.md` e `phase-5c-5-hero-wall-visual-clearance.md`.

---

## Módulo 8 — Sistema de Áudio, Sound Library e ExperienceEventBus

### TEST 20 — Unlock do `AudioContext` e Barramentos (Master, SFX, Ambient, Music)
- **Objetivo:** Garantir desbloqueio seguro de áudio no navegador e controle independente de volumes.
- **Pré-requisitos:** Aba do Palco 3D ou Cockpit aberta.
- **Procedimento:**
  1. Realizar um clique de interação inicial na página para liberar o `AudioContext`.
  2. Ajustar volumes Master, SFX, Ambient e Music e testar Mute/Unmute.
- **Resultado Esperado:** Áudio passa a tocar sem exceções de autoplay; Mute zera saída e Unmute restaura o ganho anterior.
- **Resultado Observado:** `[ ] PASS  [ ] FAIL`
- **Evidência:** Estado `running` no `AudioEngine` e resposta auditiva imediata.
- **Em caso de falha:** Validar `AudioEngine.js` e rodar `tests\test-audio-engine.cjs`.

### TEST 21 — Ducking, Crossfade e Cooldown em Tempo Real
- **Objetivo:** Validar mixagem dinâmica entre trilha musical de tensão e efeitos de impacto/celebração.
- **Pré-requisitos:** Sessão em `VotingOpen` com loop de tensão ativo.
- **Procedimento:**
  1. Ouvir o loop `music-voting-tension-loop` ativo.
  2. Disparar uma virada de cadeira ou encerramento de votação.
- **Resultado Esperado:** Música de fundo sofre ducking suave durante o SFX/fanfarra e retorna gradualmente; transições entre loops aplicam crossfade sem cortes secos.
- **Resultado Observado:** `[ ] PASS  [ ] FAIL`
- **Evidência:** Transição suave perceptível sem clipping ou corte abrupto.
- **Em caso de falha:** Inspecionar `musicDuckGainNode` e `ambientDuckGainNode` em `AudioEngine.js`.

### TEST 22 — Cockpit Audio Management (`/operator/audio`) e Sync SignalR
- **Objetivo:** Validar preview isolado, edição de mapeamento na Sound Library e propagação via `AudioConfigUpdated`.
- **Pré-requisitos:** Logado como `Admin` ou `Operator`.
- **Procedimento:**
  1. Acessar `http://localhost:5173/operator/audio`.
  2. Testar **Preview** de um asset da biblioteca.
  3. Alterar o volume override de um mapeamento e salvar.
  4. Verificar na aba do Palco 3D se a nova configuração foi aplicada automaticamente.
- **Resultado Esperado:** Preview toca isolado; alteração persiste no PostgreSQL e é propagada via SignalR (`AudioConfigUpdated`) sem necessidade de F5 no palco.
- **Resultado Observado:** `[ ] PASS  [ ] FAIL`
- **Evidência:** Resposta `200 OK` na API `/api/audio/mappings` e atualização automática no cliente.
- **Em caso de falha:** Rodar `tests\test-sound-library-backend.cjs` e verificar `audioConfigClient.js`.

---

## Módulo 9 — Persistência, Reidratação e Auditoria

### TEST 23 — Reidratação de Estado após Reload (`F5`)
- **Objetivo:** Confirmar que recarregar o navegador não perde o estado do show nem das cadeiras viradas.
- **Pré-requisitos:** Sessão em `VotingOpen` com ao menos 2 cadeiras viradas.
- **Procedimento:**
  1. Pressionar `F5` no Palco 3D e no Cockpit.
  2. Aguardar carregamento inicial (`GET /api/state`).
- **Resultado Esperado:** O estado exato (`VotingOpen`, projeto ativo e as 2 cadeiras viradas) é restaurado do PostgreSQL.
- **Resultado Observado:** `[ ] PASS  [ ] FAIL`
- **Evidência:** Cadeiras viradas permanecem visíveis após o reload.
- **Em caso de falha:** Verificar tabela `active_session_state` e `test-crash-rehydration.cjs`.

### TEST 24 — Registro de Auditoria (`audit_events`)
- **Objetivo:** Validar trilha de auditoria assíncrona das operações críticas.
- **Pré-requisitos:** Operações executadas nos testes anteriores (show, usuários ou áudio).
- **Procedimento:**
  1. Consultar endpoint de auditoria como `Admin` ou verificar contagem na tabela `audit_events`.
- **Resultado Esperado:** Eventos de transição, autenticação e alteração de configuração sonora registrados cronologicamente.
- **Resultado Observado:** `[ ] PASS  [ ] FAIL`
- **Evidência:** Registros presentes em `audit_events`.
- **Em caso de falha:** Verificar `AuditEventWriter` nos logs do backend.

---

## Módulo 10 — Backup e Recuperação

### TEST 25 — Execução de Backup e Validação de Integridade
- **Objetivo:** Confirmar capacidade de gerar backup `.pgdump` do banco `arena_voice`.
- **Pré-requisitos:** PostgreSQL ativo e `pg_dump` acessível.
- **Procedimento:**
  1. Acionar geração de backup via endpoint administrativo (como `Admin`) ou verificar diretório `backups\`.
  2. Validar existência do arquivo `.pgdump` gerado com tamanho > 0 bytes.
- **Resultado Esperado:** Arquivo de backup criado em `backups\` sem erros no `BackupWorker`.
- **Resultado Observado:** `[ ] PASS  [ ] FAIL`
- **Evidência:** Arquivo `.pgdump` listado em `backups\`.
- **Em caso de falha:** Conferir configuração `ArenaBackup` em `appsettings.json` e `tests\test-backup-recovery.cjs`.

---

## Módulo 11 — Encerramento Seguro e Limpeza

### TEST 26 — Execução de `stop-arena.cmd` e Suíte Automatizada
- **Objetivo:** Garantir encerramento limpo dos processos criados pela automação e execução final dos testes automatizados.
- **Pré-requisitos:** Ambiente iniciado via `scripts\start-arena.cmd`.
- **Procedimento:**
  1. Com tudo ativo, executar `scripts\test-arena.cmd` e confirmar todos os passos `[PASS]`.
  2. Executar `scripts\stop-arena.cmd`.
  3. Executar `scripts\diagnose-arena.cmd` e confirmar que portas `5000` e `5173` estão livres.
- **Resultado Esperado:** Suíte automatizada aprovada (`0 FAIL`); processos da automação encerrados com segurança sem afetar processos externos do sistema.
- **Resultado Observado:** `[ ] PASS  [ ] FAIL`
- **Evidência:** Saída `RESUMO DOS TESTES: 7 PASS | 0 SKIP | 0 FAIL` e portas `5000`/`5173` livres após `stop-arena.cmd`.
- **Em caso de falha:** Verificar `%TEMP%\arena-voice-runtime\` e encerrar manualmente apenas os PIDs exibidos por `netstat -ano`.
