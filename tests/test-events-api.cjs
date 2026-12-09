/**
 * test-events-api.cjs — Suíte de Testes Automatizados para o Milestone 3A
 * Atualizado para Milestone 5H: todas as requisições a endpoints protegidos
 * utilizam Bearer token JWT de Operator ou Admin.
 *
 * Validação rigorosa do Ciclo de Vida e Catálogo de Eventos:
 * 1. GET /api/events (catálogo completo e filtros por status)
 * 2. GET /api/events/{id} (detalhes e 404)
 * 3. POST /api/events (criação e validações de cores/título)
 * 4. PUT /api/events/{id} (edição de metadados/branding)
 * 5. POST /api/events/{id}/duplicate (clonagem para Draft)
 * 6. POST /api/events/{id}/activate (ativação atômica)
 * 7. POST /api/events/{id}/finish (encerramento)
 * 8. POST /api/events/{id}/archive (proteção 409 Conflict)
 * 9. Isolamento e restauração de estado (ADR-008)
 */

const BASE_URL = process.env.TEST_BASE_URL || process.env.BASE_URL || 'http://localhost:5000';
const TEST_ADMIN_EMAIL    = process.env.ARENA_ADMIN_EMAIL    || 'admin@arenavoice.local';
const TEST_ADMIN_PASSWORD = process.env.ARENA_ADMIN_PASSWORD || 'ArenaAdmin@2026';

let totalAssertions = 0;
let passedAssertions = 0;
let bearerToken = '';

function assert(condition, message, details = '') {
  totalAssertions++;
  if (condition) {
    passedAssertions++;
    console.log(`  [PASS] ${message}`);
  } else {
    console.error(`  [FAIL] ${message}`);
    if (details) console.error(`         Detalhe: ${details}`);
    process.exitCode = 1;
  }
}

async function request(method, path, body = null) {
  const headers = {
    'Accept': 'application/json',
  };

  if (bearerToken) {
    headers['Authorization'] = `Bearer ${bearerToken}`;
  }

  if (body !== null) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined,
  });

  let parsed = null;
  const text = await res.text();
  try {
    if (text) parsed = JSON.parse(text);
  } catch {
    parsed = text;
  }

  return { status: res.status, body: parsed, headers: Object.fromEntries(res.headers.entries()) };
}

async function authenticate() {
  const res = await fetch(`${BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: TEST_ADMIN_EMAIL, password: TEST_ADMIN_PASSWORD }),
  });
  if (!res.ok) throw new Error(`Login falhou: HTTP ${res.status}`);
  const data = await res.json();
  bearerToken = data.accessToken;
  console.log(`  [AUTH] Login bem-sucedido como ${TEST_ADMIN_EMAIL} (role: ${data.user?.role})`);
}

async function run() {
  console.log('\n============================================================');
  console.log('   ARENA VOICE — SUÍTE DE TESTES: EVENT LIFECYCLE (3A)      ');
  console.log('============================================================\n');

  try {
    // ── 0. Autenticação JWT ───────────────────────────────────────────────
    console.log('[0/8] Autenticação JWT para testes protegidos...');
    await authenticate();
    assert(!!bearerToken, 'Token JWT obtido com sucesso');

    // ── 1. Healthcheck e Estado Inicial ──────────────────────────────────
    console.log('[1/8] Verificando conectividade e catálogo inicial...');
    const health = await request('GET', '/api/status');
    assert(health.status === 200, 'GET /api/status retorna 200 OK');

    const allEventsRes = await request('GET', '/api/events');
    assert(allEventsRes.status === 200, 'GET /api/events retorna 200 OK');
    assert(Array.isArray(allEventsRes.body), 'Catálogo retorna array de eventos');
    assert(allEventsRes.body.length >= 4, 'Catálogo contém os 4 eventos seed de governança');

    // ── 2. Filtros por Status (?status=...) ──────────────────────────────
    console.log('\n[2/8] Validando filtros por status no catálogo...');
    const activeFilter = await request('GET', '/api/events?status=active');
    assert(activeFilter.status === 200, 'GET /api/events?status=active retorna 200');
    assert(activeFilter.body.every(e => e.status === 2 || e.status === 'Active'), 'Filtro active retorna apenas eventos ativos');
    assert(activeFilter.body.length === 1, 'Existe exatamente 1 evento ativo na arena');

    const readyFilter = await request('GET', '/api/events?status=ready');
    assert(readyFilter.body.every(e => e.status === 1 || e.status === 'Ready'), 'Filtro ready retorna apenas eventos prontos');

    const draftFilter = await request('GET', '/api/events?status=draft');
    assert(draftFilter.body.every(e => e.status === 0 || e.status === 'Draft'), 'Filtro draft retorna apenas rascunhos');

    const archivedFilter = await request('GET', '/api/events?status=archived');
    assert(archivedFilter.body.every(e => e.status === 4 || e.status === 'Archived'), 'Filtro archived retorna apenas arquivados');

    // ── 3. Obter Detalhes por ID e 404 ───────────────────────────────────
    console.log('\n[3/8] Testando GET /api/events/{id} e rotas de erro...');
    const defaultEvtId = allEventsRes.body[0].id;
    const getById = await request('GET', `/api/events/${defaultEvtId}`);
    assert(getById.status === 200, `GET /api/events/${defaultEvtId} retorna 200`);
    assert(getById.body?.id === defaultEvtId, 'ID do evento retornado confere');

    const legacyOpenEvent = await request('GET', '/api/events/evt-demo-day-2026');
    assert(
      legacyOpenEvent.status === 200 &&
      legacyOpenEvent.body?.timers?.lockoutEnabled === false &&
      legacyOpenEvent.body?.presentationRules?.enableQa === true &&
      legacyOpenEvent.body?.presentationRules?.enableVotingOpen === true &&
      legacyOpenEvent.body?.presentationRules?.enableVotingClosed === true &&
      legacyOpenEvent.body?.presentationRules?.allowChairPressDuringPitch === true &&
      legacyOpenEvent.body?.presentationRules?.allowChairPressDuringQa === true &&
      legacyOpenEvent.body?.presentationRules?.allowChairPressDuringVotingOpen === true &&
      legacyOpenEvent.body?.presentationRules?.allowChairPressDuringVotingClosed === true &&
      legacyOpenEvent.body?.presentationRules?.allowChairPressWhilePaused === true,
      'Evento legado com LockoutEnabled=false mantém permissões equivalentes nas fases ativas'
    );

    const legacyLockedEvent = await request('GET', '/api/events/evt-hackathon-ferrolab');
    assert(
      legacyLockedEvent.status === 200 &&
      legacyLockedEvent.body?.timers?.lockoutEnabled === true &&
      legacyLockedEvent.body?.presentationRules?.enableQa === true &&
      legacyLockedEvent.body?.presentationRules?.enableVotingOpen === true &&
      legacyLockedEvent.body?.presentationRules?.enableVotingClosed === true &&
      legacyLockedEvent.body?.presentationRules?.allowChairPressDuringPitch === false &&
      legacyLockedEvent.body?.presentationRules?.allowChairPressDuringQa === false &&
      legacyLockedEvent.body?.presentationRules?.allowChairPressDuringVotingOpen === true &&
      legacyLockedEvent.body?.presentationRules?.allowChairPressDuringVotingClosed === false &&
      legacyLockedEvent.body?.presentationRules?.allowChairPressWhilePaused === false,
      'Evento legado com LockoutEnabled=true mantém permissão somente em VotingOpen'
    );

    const notFound = await request('GET', '/api/events/id-inexistente-xyz');
    assert(notFound.status === 404, 'GET /api/events/inexistente retorna HTTP 404');

    // ── 4. Criação de Evento (POST /api/events) e Validações ─────────────
    console.log('\n[4/8] Testando criação de evento e validações estritas...');
    const shortTitle = await request('POST', '/api/events', { title: 'AB' });
    assert(shortTitle.status === 400, 'POST /api/events rejeita título com menos de 3 caracteres (HTTP 400)');

    const invalidColor = await request('POST', '/api/events', {
      title: 'AI Summit 2027',
      branding: { primaryColor: 'cor-invalida' }
    });
    assert(invalidColor.status === 400, 'POST /api/events rejeita primaryColor não-hexadecimal (HTTP 400)');

    const validNewEvent = await request('POST', '/api/events', {
      title: 'GreenTech Challenge 2027',
      description: 'Maratona de startups de descarbonização e impacto ambiental.',
      status: 0, // Draft
      branding: {
        primaryColor: '#2a9d8f',
        secondaryColor: '#e76f51',
        tagline: 'Semeando o futuro sustentável'
      }
    });
    assert(validNewEvent.status === 201, 'POST /api/events cria evento válido com HTTP 201 Created');
    assert(validNewEvent.body?.id?.startsWith('evt-'), 'Novo evento recebe ID gerado com prefixo evt-');
    assert(validNewEvent.body?.status === 0, 'Novo evento inicia em status Draft (0)');
    assert(
      validNewEvent.body?.presentationRules?.enableQa === false &&
      validNewEvent.body?.presentationRules?.enableVotingStage === false &&
      validNewEvent.body?.presentationRules?.enableVotingOpen === false &&
      validNewEvent.body?.presentationRules?.enableVotingClosed === false &&
      validNewEvent.body?.presentationRules?.allowChairPressDuringPitch === true &&
      validNewEvent.body?.presentationRules?.allowChairPressDuringQa === false &&
      validNewEvent.body?.presentationRules?.allowChairPressDuringVotingOpen === false &&
      validNewEvent.body?.presentationRules?.allowChairPressDuringVotingClosed === false &&
      validNewEvent.body?.presentationRules?.allowChairPressWhilePaused === false &&
      validNewEvent.body?.presentationRules?.allowChairPressAfterTimerExpired === false,
      'Novo evento recebe defaults de apresentação aprovados'
    );
    const createdEventId = validNewEvent.body.id;

    const expectedUpdatedAt = validNewEvent.body.updatedAt;
    const concurrentUpdates = await Promise.all([
      request('PUT', `/api/events/${createdEventId}`, {
        expectedUpdatedAt,
        description: 'Atualização concorrente A',
      }),
      request('PUT', `/api/events/${createdEventId}`, {
        expectedUpdatedAt,
        description: 'Atualização concorrente B',
      }),
    ]);
    assert(
      concurrentUpdates.filter(response => response.status === 200).length === 1 &&
      concurrentUpdates.filter(response => response.status === 409).length === 1,
      'Atualizações concorrentes com versão obsoleta retornam exatamente um HTTP 409',
      `Status retornados: ${concurrentUpdates.map(response => response.status).join(', ')}`
    );

    const invalidClosedOnly = await request('PUT', `/api/events/${createdEventId}`, {
      presentationRules: { enableVotingClosed: true }
    });
    assert(invalidClosedOnly.status === 400, 'VotingClosed não pode ser habilitado sem VotingOpen');

    const openOnly = await request('PUT', `/api/events/${createdEventId}`, {
      presentationRules: { enableVotingOpen: true }
    });
    assert(
      openOnly.status === 200 &&
      openOnly.body?.presentationRules?.enableVotingOpen === true &&
      openOnly.body?.presentationRules?.enableVotingClosed === false &&
      openOnly.body?.presentationRules?.enableVotingStage === false,
      'Disponibilidade de VotingOpen pode ser configurada sem habilitar VotingClosed'
    );

    const closeAfterOpen = await request('PUT', `/api/events/${createdEventId}`, {
      presentationRules: { enableVotingClosed: true }
    });
    assert(
      closeAfterOpen.status === 200 &&
      closeAfterOpen.body?.presentationRules?.enableVotingOpen === true &&
      closeAfterOpen.body?.presentationRules?.enableVotingClosed === true &&
      closeAfterOpen.body?.presentationRules?.enableVotingStage === true,
      'VotingClosed pode ser habilitado independentemente depois de VotingOpen'
    );

    const legacyCombinedUpdate = await request('PUT', `/api/events/${createdEventId}`, {
      presentationRules: { enableVotingStage: false }
    });
    assert(
      legacyCombinedUpdate.status === 200 &&
      legacyCombinedUpdate.body?.presentationRules?.enableVotingOpen === false &&
      legacyCombinedUpdate.body?.presentationRules?.enableVotingClosed === false &&
      legacyCombinedUpdate.body?.presentationRules?.enableVotingStage === false,
      'Campo legado enableVotingStage continua atualizando ambas as fases de votação'
    );

    const legacyCombinedEnable = await request('PUT', `/api/events/${createdEventId}`, {
      presentationRules: { enableVotingStage: true }
    });
    assert(
      legacyCombinedEnable.status === 200 &&
      legacyCombinedEnable.body?.presentationRules?.enableVotingOpen === true &&
      legacyCombinedEnable.body?.presentationRules?.enableVotingClosed === true &&
      legacyCombinedEnable.body?.presentationRules?.enableVotingStage === true,
      'Campo legado enableVotingStage=true habilita ambas as fases de votação'
    );

    await request('PUT', `/api/events/${createdEventId}`, {
      presentationRules: { enableVotingStage: false }
    });

    // ── 5. Atualização de Evento (PUT /api/events/{id}) ───────────────────
    console.log('\n[5/8] Testando PUT /api/events/{id} e bloqueio de Active direto...');
    const tryActivePut = await request('PUT', `/api/events/${createdEventId}`, {
      status: 2 // Tentando forçar Active via PUT
    });
    assert(tryActivePut.status === 400, 'PUT comum rejeita promoção direta para Active com HTTP 400');

    const updateRes = await request('PUT', `/api/events/${createdEventId}`, {
      title: 'GreenTech Global Challenge 2027',
      status: 1, // Pronto (Ready)
      presentationRules: {
        enableQa: false,
        allowChairPressDuringVotingClosed: true
      }
    });
    assert(updateRes.status === 200, 'PUT /api/events/{id} atualiza metadados com sucesso (HTTP 200)');
    assert(updateRes.body?.title === 'GreenTech Global Challenge 2027', 'Título atualizado com sucesso');
    assert(updateRes.body?.status === 1, 'Status migrado para Ready (1)');
    const persistedEvent = await request('GET', `/api/events/${createdEventId}`);
    assert(
      persistedEvent.status === 200 &&
      persistedEvent.body?.presentationRules?.enableQa === false &&
      persistedEvent.body?.presentationRules?.enableVotingStage === false &&
      persistedEvent.body?.presentationRules?.enableVotingOpen === false &&
      persistedEvent.body?.presentationRules?.enableVotingClosed === false &&
      persistedEvent.body?.presentationRules?.allowChairPressDuringPitch === true &&
      persistedEvent.body?.presentationRules?.allowChairPressDuringQa === false &&
      persistedEvent.body?.presentationRules?.allowChairPressDuringVotingOpen === false &&
      persistedEvent.body?.presentationRules?.allowChairPressDuringVotingClosed === true &&
      persistedEvent.body?.presentationRules?.allowChairPressWhilePaused === false,
      'Regras atualizadas são lidas novamente do store'
    );

    // ── 6. Duplicação de Evento (POST /api/events/{id}/duplicate) ─────────
    console.log('\n[6/8] Testando duplicação de evento...');
    const duplicateRes = await request('POST', `/api/events/${createdEventId}/duplicate`);
    assert(duplicateRes.status === 201, 'POST /api/events/{id}/duplicate retorna HTTP 201 Created');
    assert(duplicateRes.body?.title.includes('(Cópia)'), 'Evento duplicado recebe sufixo (Cópia)');
    assert(duplicateRes.body?.status === 0, 'Evento duplicado inicia como Draft (0)');
    assert(duplicateRes.body?.branding?.primaryColor === '#2a9d8f', 'Branding cênico é preservado na cópia');
    assert(
      JSON.stringify(duplicateRes.body?.presentationRules) === JSON.stringify(persistedEvent.body?.presentationRules),
      'Evento duplicado preserva as regras de apresentação'
    );
    const duplicatedId = duplicateRes.body.id;

    // ── 7. Ativação Não-Destrutiva (POST /api/events/{id}/activate) ───────
    console.log('\n[7/8] Testando ativação atômica e regra não-destrutiva (Ajuste 1)...');
    const stateBefore = await request('GET', '/api/state');
    const prevActiveId = stateBefore.body?.currentEvent?.id;

    const activateRes = await request('POST', `/api/events/${createdEventId}/activate`);
    assert(activateRes.status === 200, 'POST /api/events/{id}/activate retorna HTTP 200');
    assert(activateRes.body?.success === true, 'Payload de ativação indica sucesso');
    assert(activateRes.body?.activatedEvent?.status === 2, 'Novo evento torna-se Active (2)');
    assert(activateRes.body?.previousEvent?.status === 1, 'REGRA AJUSTE 1: Evento anteriormente ativo retornou para Ready (1), NÃO Finished!');

    const stateAfter = await request('GET', '/api/state');
    assert(stateAfter.body?.currentEvent?.id === createdEventId, 'GET /api/state reflete o novo evento ativo');
    assert(stateAfter.body?.currentProject === null, 'Projeto ativo no palco foi limpo para a nova fila de pitches');
    assert(stateAfter.body?.activeCount === 0, 'As cadeiras físicas foram neutralizadas para a nova sessão');

    // ── 8. Encerramento (Finish) e Arquivamento com Proteção 409 ──────────
    console.log('\n[8/8] Testando POST finish e archive com proteção 409...');
    const archiveActive = await request('POST', `/api/events/${createdEventId}/archive`);
    assert(archiveActive.status === 409, 'POST /api/events/{id}/archive rejeita arquivar evento ativo com HTTP 409 Conflict');

    const finishRes = await request('POST', `/api/events/${createdEventId}/finish`);
    assert(finishRes.status === 200, 'POST /api/events/{id}/finish encerra evento formalmente com HTTP 200');
    assert(finishRes.body?.finishedEvent?.status === 3, 'Status alterado para Finished (3)');

    const archiveInactive = await request('POST', `/api/events/${duplicatedId}/archive`);
    assert(archiveInactive.status === 200, 'POST /api/events/{id}/archive arquiva evento inativo com HTTP 200');
    assert(archiveInactive.body?.archivedEvent?.status === 4, 'Status alterado para Archived (4)');

    // ── Restauração do Estado Inicial (ADR-008) ──────────────────────────
    console.log('\n[Restauração] Reativando evento padrão e higienizando dados de teste...');
    if (prevActiveId) {
      await request('POST', `/api/events/${prevActiveId}/activate`);
      await request('POST', '/api/projects/proj-neurosync-01/select');
    }

    console.log('\n============================================================');
    console.log(` RESULTADO: ${passedAssertions} de ${totalAssertions} asserções APROVADAS`);
    console.log('============================================================\n');

    if (passedAssertions === totalAssertions) {
      console.log('🟢 TODOS OS TESTES DO MILESTONE 3A PASSARAM COM SUCESSO!\n');
    } else {
      process.exit(1);
    }
  } catch (err) {
    console.error('ERRO FATAL NA EXECUÇÃO DA SUÍTE:', err);
    process.exit(1);
  }
}

run();
