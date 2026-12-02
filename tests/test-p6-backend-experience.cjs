/**
 * tests/test-p6-backend-experience.cjs — Validação de Backend + PostgreSQL + SignalR (P6.2)
 */
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const path = require('node:path');
const { createRequire } = require('node:module');

const ROOT = path.resolve(__dirname, '..');
const requireFrontend = createRequire(path.join(ROOT, 'frontend', 'package.json'));
const signalR = requireFrontend('@microsoft/signalr');

const PG_CTL = path.resolve(ROOT, '..', 'devtools', 'portable', 'pgsql', 'bin', 'pg_ctl.exe');
const PG_DATA = path.resolve(ROOT, '..', 'devtools', 'portable', 'pgsql', 'data');
const DOTNET_EXE = path.resolve(ROOT, '..', 'devtools', 'portable', 'dotnet', 'dotnet.exe');
const BACKEND_DLL = path.join(ROOT, 'backend', 'bin', 'Debug', 'net10.0', 'ArenaVoicePocBackend.dll');
const BASE_URL = 'http://127.0.0.1:5056';

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForHealth(url, timeoutMs = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${url}/health`);
      if (res.ok) return true;
    } catch {}
    await sleep(300);
  }
  throw new Error('Backend health check timeout');
}

function startBackend() {
  return spawn(DOTNET_EXE, ['exec', BACKEND_DLL, '--urls', BASE_URL], {
    cwd: path.join(ROOT, 'backend'),
    env: {
      ...process.env,
      ASPNETCORE_ENVIRONMENT: 'Development',
      ARENA_SHOW_MODE: 'local',
      PORT: '5056',
    },
    stdio: 'pipe',
  });
}

async function jsonReq(pathname, { method = 'GET', token = null, body = null } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== null) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${BASE_URL}${pathname}`, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch {}
  return { status: res.status, data };
}

async function run() {
  let pgStarted = false;
  let backendProc = null;
  let hubConn = null;
  let passed = 0;
  let failed = 0;

  async function test(name, fn) {
    try {
      await fn();
      console.log(`  ✓ PASS ${name}`);
      passed += 1;
    } catch (err) {
      console.error(`  ✗ FAIL ${name}: ${err.message}`);
      failed += 1;
    }
  }

  try {
    console.log('\n[test-p6-backend-experience] Iniciando PostgreSQL Portable + Backend P6.2...\n');
    const pgStart = spawn(PG_CTL, ['-D', PG_DATA, 'start', '-w', '-t', '15'], { stdio: 'pipe' });
    await new Promise((r) => pgStart.on('exit', r));
    pgStarted = true;

    backendProc = startBackend();
    await waitForHealth(BASE_URL);

    // Conectar SignalR para capturar ExperienceChanged em tempo real
    const signalEvents = [];
    hubConn = new signalR.HubConnectionBuilder()
      .withUrl(`${BASE_URL}/hubs/arena-poc`)
      .configureLogging(signalR.LogLevel.Error)
      .build();
    hubConn.on('ExperienceChanged', (payload) => { signalEvents.push(payload); });
    await hubConn.start();

    // Login como operator
    const loginRes = await jsonReq('/api/auth/login', {
      method: 'POST',
      body: { email: 'operator@arenavoice.local', password: 'ArenaOperator@2026' },
    });
    assert.strictEqual(loginRes.status, 200, 'Login operador deve funcionar');
    const token = loginRes.data.accessToken;

    await test('P6.2-01: GET /api/state inclui snapshot inicial de experience e RBAC protege /api/experience', async () => {
      const state = await jsonReq('/api/state');
      assert.strictEqual(state.status, 200);
      assert(state.data.experience, 'experience ausente em GET /api/state');
      assert(state.data.experience.activeExperienceId, 'activeExperienceId ausente');

      const unauthGet = await jsonReq('/api/experience');
      assert.strictEqual(unauthGet.status, 401, 'GET /api/experience deve exigir auth');

      const unauthPost = await jsonReq('/api/experience', { method: 'POST', body: { activeExperienceId: 'standby-station' } });
      assert.strictEqual(unauthPost.status, 401, 'POST /api/experience deve exigir auth');
    });

    await test('P6.2-02: Whitelist rejeita experiência desconhecida e aceita live-show / standby-station', async () => {
      const bad = await jsonReq('/api/experience', {
        method: 'POST',
        token,
        body: { activeExperienceId: 'invalid-scene-xyz' },
      });
      assert.strictEqual(bad.status, 400);

      signalEvents.length = 0;
      const ok = await jsonReq('/api/experience', {
        method: 'POST',
        token,
        body: {
          activeExperienceId: 'standby-station',
          controlMode: 'manual',
          standbyPreset: 'interval',
          isManualAction: true,
        },
      });
      assert.strictEqual(ok.status, 200);
      assert.strictEqual(ok.data.activeExperienceId, 'standby-station');
      assert.strictEqual(ok.data.standbyPreset, 'interval');
      assert(ok.data.standbyHeadline.includes('INTERVALO'), 'Headline do preset deve atualizar');
      await sleep(250);
      assert(signalEvents.some((e) => e.experience?.activeExperienceId === 'standby-station'), 'SignalR ExperienceChanged deve disparar');
    });

    await test('P6.2-03: Persistência real no PostgreSQL após reinício completo do backend', async () => {
      backendProc.kill('SIGKILL');
      await sleep(800);
      backendProc = startBackend();
      await waitForHealth(BASE_URL);

      const afterRestart = await jsonReq('/api/experience', { token });
      assert.strictEqual(afterRestart.status, 200);
      assert.strictEqual(afterRestart.data.activeExperienceId, 'standby-station');
      assert.strictEqual(afterRestart.data.standbyPreset, 'interval');
    });

    await test('P6.2-04: Modo Híbrido respeita override manual e retorna ao Live Show ao iniciar pitch', async () => {
      await jsonReq('/api/experience', {
        method: 'POST',
        token,
        body: {
          activeExperienceId: 'standby-station',
          controlMode: 'hybrid',
          isManualAction: true,
          policy: {
            autoReturnOnPitchStart: true,
            autoReturnOnVotingStart: true,
            activationDelaySeconds: 0,
            minimumHoldSeconds: 0,
            triggerAfterPitchFinished: true,
          },
        },
      });

      const projectsRes = await jsonReq('/api/projects?includeCompleted=true', { token });
      const firstProj = projectsRes.data[0];
      assert(firstProj, 'Deve existir ao menos 1 projeto para teste de transição');
      await jsonReq(`/api/projects/${encodeURIComponent(firstProj.id)}/select`, { method: 'POST', token });

      // Reset pitch para Waiting e inicia PitchRunning -> deve voltar automaticamente a live-show
      await jsonReq('/api/pitch/reset', { method: 'POST', token });
      const runPitch = await jsonReq('/api/pitch/transition', {
        method: 'POST',
        token,
        body: { targetStage: 'PitchRunning' },
      });
      assert.strictEqual(runPitch.status, 200);

      const expAfterPitch = await jsonReq('/api/experience', { token });
      assert.strictEqual(expAfterPitch.data.activeExperienceId, 'live-show', 'AutoReturnOnPitchStart deve voltar para live-show');
    });

    await test('P6.2-05: ActivationDelaySeconds executa transição agendada via servidor', async () => {
      await jsonReq('/api/experience', {
        method: 'POST',
        token,
        body: {
          activeExperienceId: 'live-show',
          controlMode: 'automatic',
          policy: {
            activationDelaySeconds: 2,
            triggerDuringBreak: true,
            minimumHoldSeconds: 0,
          },
        },
      });

      // Reset pitch -> Waiting com triggerDuringBreak + delay 2s
      await jsonReq('/api/pitch/reset', { method: 'POST', token });
      const immediately = await jsonReq('/api/experience', { token });
      assert.strictEqual(immediately.data.activeExperienceId, 'live-show', 'Não deve trocar antes do delay');
      assert.strictEqual(immediately.data.policy.pendingTargetExperienceId, 'standby-station', 'Deve agendar target');

      await sleep(3200);
      const afterDelay = await jsonReq('/api/experience', { token });
      assert.strictEqual(afterDelay.data.activeExperienceId, 'standby-station', 'Scheduler deve efetivar após 2s');
    });

    // Restaurar sessão padrão limpa
    await jsonReq('/api/experience', {
      method: 'POST',
      token,
      body: {
        activeExperienceId: 'live-show',
        controlMode: 'manual',
        standbyPreset: 'welcome',
        resetManualOverride: true,
        policy: { activationDelaySeconds: 0, minimumHoldSeconds: 0 },
      },
    });
    await jsonReq('/api/pitch/reset', { method: 'POST', token });

    console.log(`\n[test-p6-backend-experience] PASS: ${passed} | FAIL: ${failed} | TOTAL: ${passed + failed}\n`);
    process.exitCode = failed > 0 ? 1 : 0;
  } finally {
    if (hubConn) await hubConn.stop().catch(() => {});
    if (backendProc) {
      try { backendProc.kill('SIGKILL'); } catch {}
    }
    if (pgStarted) {
      const pgStop = spawn(PG_CTL, ['-D', PG_DATA, 'stop', '-m', 'fast'], { stdio: 'ignore' });
      await new Promise((r) => pgStop.on('exit', r));
    }
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
