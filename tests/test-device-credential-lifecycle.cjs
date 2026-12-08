/**
 * tests/test-device-credential-lifecycle.cjs
 * Teste obrigatório da Etapa 3 — Ciclo de Vida das Credenciais dos Dispositivos ESP32.
 *
 * Verifica de ponta a ponta (modo offline/local com PostgreSQL + Cofre DPAPI):
 * 1. Dispositivo sem chave é rejeitado (HTTP 401) quando RequireDeviceKey=true.
 * 2. Dispositivo com chave inválida é rejeitado (HTTP 401).
 * 3. Dispositivo com chave válida provisionada pelo Admin é aceito.
 * 4. Inicialização (/api/devices/initialize) e Heartbeat (/api/devices/heartbeat) funcionam.
 * 5. Evento de botão (/api/chair-press) durante VotingOpen vira a cadeira e reflete em /api/state.
 * 6. Rotação com Grace Mode preserva operação contínua sem derrubar dispositivo em campo.
 * 7. Encerramento do Grace Mode (revoke-previous) rejeita a chave anterior com HTTP 401.
 * 8. Rotação sem Grace Mode revoga imediatamente a chave anterior (HTTP 401).
 * 9. Isolamento: X-Device-Key não acessa endpoints Admin/Cofre e não recebe JWT Secret.
 * 10. Reinicialização do backend preserva credenciais no PostgreSQL e funcionamento offline.
 */

'use strict';

const { spawn, execSync } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { getDotnetExe } = require('./tool-locator.cjs');

const BACKEND_DIR = path.resolve(__dirname, '../backend');
const DOTNET_EXE = getDotnetExe();
const TEST_PORT = Number(process.env.DEVICE_LIFECYCLE_PORT || 5093);
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;
const TEMP_VAULT_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'arena-vault-esp32-'));

let passed = 0;
let failed = 0;

function pass(name) {
  passed++;
  console.log(`  [PASS] ${name}`);
}

function fail(name, detail = '') {
  failed++;
  console.error(`  [FAIL] ${name}${detail ? ` — ${detail}` : ''}`);
}

function assert(cond, name, detail = '') {
  if (cond) pass(name);
  else fail(name, detail);
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function httpRequest(method, urlPath, body = null, headers = {}) {
  return new Promise((resolve) => {
    const url = new URL(BASE_URL + urlPath);
    const bodyStr = body ? JSON.stringify(body) : null;
    const req = http.request(
      {
        hostname: url.hostname,
        port: url.port,
        path: url.pathname + url.search,
        method,
        headers: {
          Accept: 'application/json',
          ...(bodyStr ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(bodyStr) } : {}),
          ...headers,
        },
      },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode, body: data ? JSON.parse(data) : null, raw: data });
          } catch {
            resolve({ status: res.statusCode, body: data, raw: data });
          }
        });
      }
    );
    req.on('error', (err) => resolve({ status: -1, error: err.message, raw: '' }));
    req.setTimeout(5000, () => {
      req.destroy();
      resolve({ status: -1, error: 'timeout', raw: '' });
    });
    if (bodyStr) req.write(bodyStr);
    req.end();
  });
}

function startBackend() {
  const logs = [];
  const proc = spawn(DOTNET_EXE, ['run', '--no-build'], {
    cwd: BACKEND_DIR,
    env: {
      ...process.env,
      BACKEND_HOST: '127.0.0.1',
      BACKEND_PORT: String(TEST_PORT),
      ASPNETCORE_URLS: BASE_URL,
      ARENA_STORAGE_ENGINE: 'postgres',
      ARENA_SHOW_MODE: 'local',
      ARENA_VAULT_DIR: TEMP_VAULT_DIR,
      DOTNET_CLI_TELEMETRY_OPTOUT: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  proc.stdout.on('data', (c) => logs.push(c.toString('utf8')));
  proc.stderr.on('data', (c) => logs.push(c.toString('utf8')));
  return { proc, getLogs: () => logs.join('') };
}

async function waitForBackendUp(proc, timeoutMs = 25000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (proc.exitCode !== null) return false;
    const res = await httpRequest('GET', '/api/status');
    if (res.status === 200) return true;
    await sleep(400);
  }
  return false;
}

function killProc(proc) {
  if (!proc || proc.exitCode !== null) return;
  try {
    execSync(`taskkill /F /T /PID ${proc.pid}`, { stdio: 'ignore' });
  } catch {
    try { proc.kill('SIGKILL'); } catch {}
  }
}

function cleanupTempVault() {
  try { execSync(`icacls "${TEMP_VAULT_DIR}" /reset /T /Q`, { stdio: 'ignore' }); } catch {}
  try { fs.rmSync(TEMP_VAULT_DIR, { recursive: true, force: true }); } catch {}
}

async function ensureVotingOpen(adminToken) {
  const st = await httpRequest('GET', '/api/state');
  let projectId = st.body?.currentProject?.id;
  if (!projectId) {
    const projs = await httpRequest('GET', '/api/projects', null, { Authorization: `Bearer ${adminToken}` });
    if (Array.isArray(projs.body) && projs.body.length > 0) {
      projectId = projs.body[0].id;
    } else {
      const created = await httpRequest('POST', '/api/projects', {
        title: 'ESP32 Lifecycle Test Project',
        pitchLeader: 'QA Lab',
        track: 'Hardware',
        description: 'Teste de ciclo de credenciais ESP32',
        orderIndex: 1,
      }, { Authorization: `Bearer ${adminToken}` });
      projectId = created.body?.id;
    }
    if (projectId) {
      await httpRequest('POST', `/api/projects/${projectId}/select`, {}, { Authorization: `Bearer ${adminToken}` });
    }
  }

  await httpRequest('POST', '/api/pitch/reset', {}, { Authorization: `Bearer ${adminToken}` });
  const afterReset = await httpRequest('GET', '/api/state');
  if (afterReset.body?.pitchState?.stageName !== 'Waiting' && projectId) {
    await httpRequest('POST', `/api/projects/${projectId}/select`, {}, { Authorization: `Bearer ${adminToken}` });
  }
  await httpRequest('POST', '/api/pitch/transition', { targetStage: 'PitchRunning' }, { Authorization: `Bearer ${adminToken}` });
  await httpRequest('POST', '/api/pitch/transition', { targetStage: 'QA' }, { Authorization: `Bearer ${adminToken}` });
  const votingRes = await httpRequest('POST', '/api/pitch/transition', { targetStage: 'VotingOpen' }, { Authorization: `Bearer ${adminToken}` });
  return votingRes.status === 200;
}

async function run() {
  console.log('======================================================');
  console.log('  ETAPA 3 — CICLO DE VIDA DE CREDENCIAIS ESP32        ');
  console.log('======================================================\n');

  let activeProc = null;
  const mac = 'CC:DD:EE:FF:01:03';

  try {
    console.log('[1] Subindo backend em modo local/offline + PostgreSQL...');
    const boot1 = startBackend();
    activeProc = boot1.proc;
    const up1 = await waitForBackendUp(boot1.proc);
    assert(up1, 'Backend iniciou em modo local/offline', boot1.getLogs().slice(-500));

    const devStatus = await httpRequest('GET', '/api/devices/status');
    assert(devStatus.status === 200 && devStatus.body?.showMode === 'local', 'Local Show Mode ativo em /api/devices/status', JSON.stringify(devStatus.body));

    const adminPass = process.env.ARENA_ADMIN_PASSWORD || 'ArenaAdmin@2026';
    const login = await httpRequest('POST', '/api/auth/login', { email: 'admin@arenavoice.local', password: adminPass });
    assert(login.status === 200 && Boolean(login.body?.accessToken), 'Login Admin obteve JWT');
    const adminToken = login.body?.accessToken || '';

    // Provisionar Key A inicial pelo painel Admin
    const rotA = await httpRequest('POST', '/api/admin/security/device-key/rotate', {
      keepPreviousInGrace: false,
      label: 'ESP32 Key A',
    }, { Authorization: `Bearer ${adminToken}` });
    assert(rotA.status === 200 && rotA.body?.generatedKey?.startsWith('avk_'), 'Chave A provisionada via painel Admin');
    const keyA = rotA.body?.generatedKey || '';

    // 2. Rejeição sem chave e com chave inválida
    console.log('\n[2] Validação de rejeição (sem chave / chave inválida)...');
    const noKeyInit = await httpRequest('POST', '/api/devices/initialize', {
      chairId: 3, macAddress: mac, deviceTag: 'esp32-c3', firmwareVersion: 'v0.6.0', hardwareRevision: 'ESP32-S3', rssiDbm: -60, uptimeMs: 1000,
    });
    assert(noKeyInit.status === 401, 'Dispositivo sem X-Device-Key rejeitado com HTTP 401 em /initialize', `status=${noKeyInit.status}`);

    const badKeyPress = await httpRequest('POST', '/api/chair-press', { chairId: 3, source: 'ESP32_HW' }, { 'X-Device-Key': 'chave-invalida-123' });
    assert(badKeyPress.status === 401, 'Dispositivo com X-Device-Key inválida rejeitado com HTTP 401 em /chair-press', `status=${badKeyPress.status}`);

    // 3. Inicialização, Heartbeat e Botão com chave válida
    console.log('\n[3] Inicialização, Heartbeat e Acionamento de Cadeira...');
    const initA = await httpRequest('POST', '/api/devices/initialize', {
      chairId: 3, macAddress: mac, deviceTag: 'esp32-c3', firmwareVersion: 'v0.6.0', hardwareRevision: 'ESP32-S3', rssiDbm: -55, uptimeMs: 2500,
    }, { 'X-Device-Key': keyA });
    assert(initA.status === 200 && initA.body?.status === 'READY', 'Inicialização aceita com Key A (READY)', `status=${initA.status}`);
    assert(!initA.raw.toLowerCase().includes('jwtsecret') && !initA.raw.includes(adminToken), 'Resposta de inicialização não expõe JWT Secret nem token Admin');

    const hbA = await httpRequest('POST', '/api/devices/heartbeat', { macAddress: mac, rssiDbm: -54, uptimeMs: 5000 }, { 'X-Device-Key': keyA });
    assert(hbA.status === 200 && hbA.body?.status === 'OK', 'Heartbeat aceito com Key A', `status=${hbA.status}`);

    const votingOk = await ensureVotingOpen(adminToken);
    assert(votingOk, 'Palco colocado em VotingOpen para teste de botão');

    const pressA = await httpRequest('POST', '/api/chair-press', { chairId: 3, source: 'ESP32_HW' }, { 'X-Device-Key': keyA });
    assert(pressA.status === 200, 'Pressionamento de botão (chair-press) aceito com Key A', `status=${pressA.status}`);

    const stateAfterPress = await httpRequest('GET', '/api/state');
    const chair3 = Array.isArray(stateAfterPress.body?.chairs)
      ? stateAfterPress.body.chairs.find((c) => c.chairId === 3 || c.id === 3)
      : null;
    assert(Boolean(chair3?.turned || chair3?.isTurned || chair3?.isActive || chair3?.voted || stateAfterPress.body?.activeCount >= 1), 'Estado da cadeira #3 atualizado em /api/state após chair-press', JSON.stringify(chair3));

    // 4. Isolamento: X-Device-Key não acessa rotas Admin/Cofre
    console.log('\n[4] Isolamento de privilégios do dispositivo...');
    const devOverview = await httpRequest('GET', '/api/admin/security/overview', null, { 'X-Device-Key': keyA });
    assert(devOverview.status === 401, 'X-Device-Key não dá acesso a /api/admin/security/overview (401)', `status=${devOverview.status}`);

    const devList = await httpRequest('GET', '/api/devices', null, { 'X-Device-Key': keyA });
    assert(devList.status === 401, 'X-Device-Key não dá acesso a /api/devices (401)', `status=${devList.status}`);

    // 5. Rotação com Grace Mode -> operação contínua -> término da janela
    console.log('\n[5] Rotação com Grace Mode e encerramento da janela...');
    const rotB = await httpRequest('POST', '/api/admin/security/device-key/rotate', {
      keepPreviousInGrace: true,
      label: 'ESP32 Key B (Grace)',
    }, { Authorization: `Bearer ${adminToken}` });
    assert(rotB.status === 200 && rotB.body?.graceModeActive === true, 'Rotação para Key B com Grace Mode ativo');
    const keyB = rotB.body?.generatedKey || '';

    const hbADuringGrace = await httpRequest('POST', '/api/devices/heartbeat', { macAddress: mac, rssiDbm: -53, uptimeMs: 8000 }, { 'X-Device-Key': keyA });
    assert(hbADuringGrace.status === 200, 'Key A continua funcionando durante janela de Grace Mode', `status=${hbADuringGrace.status}`);

    const hbBDuringGrace = await httpRequest('POST', '/api/devices/heartbeat', { macAddress: mac, rssiDbm: -52, uptimeMs: 9000 }, { 'X-Device-Key': keyB });
    assert(hbBDuringGrace.status === 200, 'Key B já funciona durante janela de Grace Mode', `status=${hbBDuringGrace.status}`);

    const revokePrev = await httpRequest('POST', '/api/admin/security/device-key/revoke-previous', {}, { Authorization: `Bearer ${adminToken}` });
    assert(revokePrev.status === 200 && revokePrev.body?.revokedCount >= 1, 'Janela de Grace Mode encerrada via revoke-previous');

    const hbAAfterRevoke = await httpRequest('POST', '/api/devices/heartbeat', { macAddress: mac, rssiDbm: -51, uptimeMs: 12000 }, { 'X-Device-Key': keyA });
    assert(hbAAfterRevoke.status === 401, 'Key A rejeitada com HTTP 401 após encerramento do Grace Mode', `status=${hbAAfterRevoke.status}`);

    const pressAAfterRevoke = await httpRequest('POST', '/api/chair-press', { chairId: 3, source: 'ESP32_HW' }, { 'X-Device-Key': keyA });
    assert(pressAAfterRevoke.status === 401, 'Key A rejeitada com HTTP 401 em /chair-press após revogação', `status=${pressAAfterRevoke.status}`);

    // 6. Rotação imediata sem Grace Mode (keepPreviousInGrace: false)
    console.log('\n[6] Rotação imediata sem Grace Mode...');
    const rotC = await httpRequest('POST', '/api/admin/security/device-key/rotate', {
      keepPreviousInGrace: false,
      label: 'ESP32 Key C (Imediata)',
    }, { Authorization: `Bearer ${adminToken}` });
    assert(rotC.status === 200 && rotC.body?.graceModeActive === false, 'Rotação imediata para Key C executada');
    const keyC = rotC.body?.generatedKey || '';

    const hbBAfterImmediate = await httpRequest('POST', '/api/devices/heartbeat', { macAddress: mac, rssiDbm: -50, uptimeMs: 15000 }, { 'X-Device-Key': keyB });
    assert(hbBAfterImmediate.status === 401, 'Key B revogada imediatamente (HTTP 401) quando keepPreviousInGrace=false', `status=${hbBAfterImmediate.status}`);

    const hbCActive = await httpRequest('POST', '/api/devices/heartbeat', { macAddress: mac, rssiDbm: -49, uptimeMs: 16000 }, { 'X-Device-Key': keyC });
    assert(hbCActive.status === 200, 'Key C ativa imediatamente após rotação', `status=${hbCActive.status}`);

    // 7. Restart do backend preserva credenciais no PostgreSQL
    console.log('\n[7] Restart do backend preservando credenciais no PostgreSQL...');
    killProc(boot1.proc);
    activeProc = null;
    await sleep(1200);

    const boot2 = startBackend();
    activeProc = boot2.proc;
    const up2 = await waitForBackendUp(boot2.proc);
    assert(up2, 'Backend reiniciou com sucesso em modo local/offline');

    const hbCAfterRestart = await httpRequest('POST', '/api/devices/heartbeat', { macAddress: mac, rssiDbm: -48, uptimeMs: 18000 }, { 'X-Device-Key': keyC });
    assert(hbCAfterRestart.status === 200, 'Key C continua válida após restart do backend', `status=${hbCAfterRestart.status}`);

    const hbAAfterRestart = await httpRequest('POST', '/api/devices/heartbeat', { macAddress: mac, rssiDbm: -48, uptimeMs: 19000 }, { 'X-Device-Key': keyA });
    assert(hbAAfterRestart.status === 401, 'Key A revogada continua rejeitada após restart do backend', `status=${hbAAfterRestart.status}`);

    // Limpeza: reset do palco
    await httpRequest('POST', '/api/pitch/reset', {}, { Authorization: `Bearer ${adminToken}` });

  } catch (err) {
    fail('Erro inesperado durante execução da Etapa 3', err.message);
  } finally {
    if (activeProc) killProc(activeProc);
    cleanupTempVault();
  }

  console.log('\n======================================================');
  console.log(`RESULTADO FINAL: ${passed} pass, ${failed} fail`);
  console.log('======================================================\n');
  process.exit(failed > 0 ? 1 : 0);
}

run();
