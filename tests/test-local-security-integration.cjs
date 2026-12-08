/**
 * tests/test-local-security-integration.cjs
 * Teste obrigatório da Etapa 2 — Integração do Cofre Local com Painel de Segurança e PostgreSQL.
 *
 * Verifica:
 * 1. JWT Secret vem do cofre local (VAULT:DPAPI:CurrentUser) mesmo com JWT_SECRET legado no ambiente.
 * 2. JWT emitido com o cofre permanece válido após restart sem JWT_SECRET no ambiente.
 * 3. Nenhuma API administrativa retorna JwtSecret ou conteúdo bruto do cofre.
 * 4. Controle de acesso: anônimo (401) e Operator/Viewer (403) bloqueados em /api/admin/security/*.
 * 5. Device API Keys: PostgreSQL como fonte oficial, rotação (avk_*), Grace Mode e revogação efetiva
 *    (chave antiga no ambiente não burla revogação).
 * 6. Reinicialização preserva Installation ID (installationIdMasked).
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
const TEST_PORT = Number(process.env.SEC_INT_TEST_PORT || 5092);
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;

const TEMP_VAULT_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'arena-vault-int-'));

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

function startBackend(extraEnv = {}) {
  const logs = [];
  const proc = spawn(DOTNET_EXE, ['run', '--no-build'], {
    cwd: BACKEND_DIR,
    env: {
      ...process.env,
      BACKEND_HOST: '127.0.0.1',
      BACKEND_PORT: String(TEST_PORT),
      ASPNETCORE_URLS: BASE_URL,
      ARENA_STORAGE_ENGINE: 'postgres',
      ARENA_VAULT_DIR: TEMP_VAULT_DIR,
      DOTNET_CLI_TELEMETRY_OPTOUT: '1',
      ...extraEnv,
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

async function run() {
  console.log('======================================================');
  console.log('  ETAPA 2 — INTEGRAÇÃO COFRE + PAINEL + POSTGRESQL    ');
  console.log('======================================================\n');

  let activeProc = null;
  const legacyJwtEnv = 'legacy-env-jwt-secret-that-must-not-override-vault-2026';

  try {
    // 1. Subir backend com JWT_SECRET legado no ambiente para validar precedência do cofre
    console.log('[1] Boot com JWT_SECRET legado no ambiente (cofre deve prevalecer)...');
    const boot1 = startBackend({ JWT_SECRET: legacyJwtEnv });
    activeProc = boot1.proc;
    const up1 = await waitForBackendUp(boot1.proc);
    assert(up1, 'Backend PostgreSQL iniciou com cofre local', boot1.getLogs().slice(-500));

    const adminPass = process.env.ARENA_ADMIN_PASSWORD || 'ArenaAdmin@2026';
    const opPass = process.env.ARENA_OPERATOR_PASSWORD || 'ArenaOperator@2026';

    const adminLogin = await httpRequest('POST', '/api/auth/login', { email: 'admin@arenavoice.local', password: adminPass });
    assert(adminLogin.status === 200 && Boolean(adminLogin.body?.accessToken), 'Login Admin obteve JWT');
    const adminToken = adminLogin.body?.accessToken || '';

    const opLogin = await httpRequest('POST', '/api/auth/login', { email: 'operator@arenavoice.local', password: opPass });
    assert(opLogin.status === 200 && Boolean(opLogin.body?.accessToken), 'Login Operator obteve JWT');
    const opToken = opLogin.body?.accessToken || '';

    // 2. Autorização estrita em /api/admin/security/*
    console.log('\n[2] Validação de autorização em /api/admin/security/*...');
    const anonOv = await httpRequest('GET', '/api/admin/security/overview');
    assert(anonOv.status === 401, 'Anônimo bloqueado com HTTP 401 em /api/admin/security/overview', `status=${anonOv.status}`);

    const opOv = await httpRequest('GET', '/api/admin/security/overview', null, { Authorization: `Bearer ${opToken}` });
    assert(opOv.status === 403, 'Operator bloqueado com HTTP 403 em /api/admin/security/overview', `status=${opOv.status}`);

    const opRotate = await httpRequest('POST', '/api/admin/security/device-key/rotate', { keepPreviousInGrace: true, label: 'unauth' }, { Authorization: `Bearer ${opToken}` });
    assert(opRotate.status === 403, 'Operator bloqueado com HTTP 403 em /api/admin/security/device-key/rotate', `status=${opRotate.status}`);

    // 3. Estado do Cofre e JWT no Overview Admin
    console.log('\n[3] Auditoria do payload /api/admin/security/overview...');
    const adminOv = await httpRequest('GET', '/api/admin/security/overview', null, { Authorization: `Bearer ${adminToken}` });
    assert(adminOv.status === 200, 'Admin obtém /api/admin/security/overview com HTTP 200', `status=${adminOv.status}`);
    assert(adminOv.body?.jwt?.source === 'VAULT:DPAPI:CurrentUser', 'JWT source reportado como VAULT:DPAPI:CurrentUser', adminOv.body?.jwt?.source);
    assert(adminOv.body?.jwt?.isValid === true, 'JWT marcado como válido no overview');
    assert(adminOv.body?.vault?.isInitialized === true, 'Vault reportado como inicializado no overview');
    assert(adminOv.body?.vault?.isDpapiProtected === true, 'Vault reportado como protegido por DPAPI');
    assert(adminOv.body?.vault?.hasRestrictiveAcl === true, 'Vault reportado com ACLs NTFS restritivas');
    assert(typeof adminOv.body?.vault?.installationIdMasked === 'string' && adminOv.body.vault.installationIdMasked.includes('••••'), 'Installation ID exibido de forma mascarada', adminOv.body?.vault?.installationIdMasked);
    assert(!adminOv.raw.includes(legacyJwtEnv) && !adminOv.raw.toLowerCase().includes('jwtsecret'), 'Overview não expõe segredos do cofre nem JWT_SECRET');

    const hasEnvIgnoredAlert = Array.isArray(adminOv.body?.alerts) && adminOv.body.alerts.some((a) => a.code === 'ENV_JWT_IGNORED_BY_VAULT');
    assert(hasEnvIgnoredAlert, 'Alerta ENV_JWT_IGNORED_BY_VAULT emitido quando JWT_SECRET legado está presente');

    const maskedId1 = adminOv.body?.vault?.installationIdMasked;

    // 4. Rotação de Device API Key, Grace Mode e Revogação no PostgreSQL
    console.log('\n[4] Rotação de Device API Key, Grace Mode e Revogação...');
    const rot1 = await httpRequest(
      'POST',
      '/api/admin/security/device-key/rotate',
      { keepPreviousInGrace: false, label: 'Etapa2 Key 1' },
      { Authorization: `Bearer ${adminToken}` }
    );
    assert(rot1.status === 200 && rot1.body?.generatedKey?.startsWith('avk_'), 'Rotação 1 gerou chave avk_*', `status=${rot1.status}`);
    const key1 = rot1.body?.generatedKey || '';

    const devInit1 = await httpRequest('POST', '/api/devices/initialize', {
      chairId: 1,
      macAddress: 'AA:BB:CC:DD:EE:01',
      deviceTag: 'etapa2-test',
      firmwareVersion: 'v0.6.0',
      hardwareRevision: 'TEST',
      rssiDbm: -60,
      uptimeMs: 1000,
    }, { 'X-Device-Key': key1 });
    assert(devInit1.status === 200, 'Dispositivo autenticado com Key 1 (PostgreSQL)', `status=${devInit1.status}`);

    // Rotação 2 com Grace Mode = true
    const rot2 = await httpRequest(
      'POST',
      '/api/admin/security/device-key/rotate',
      { keepPreviousInGrace: true, label: 'Etapa2 Key 2 (Grace)' },
      { Authorization: `Bearer ${adminToken}` }
    );
    assert(rot2.status === 200 && rot2.body?.generatedKey?.startsWith('avk_') && rot2.body?.graceModeActive === true, 'Rotação 2 ativou Grace Mode');
    const key2 = rot2.body?.generatedKey || '';

    const hbKey1Grace = await httpRequest('POST', '/api/devices/heartbeat', { macAddress: 'AA:BB:CC:DD:EE:01', rssiDbm: -59, uptimeMs: 2000 }, { 'X-Device-Key': key1 });
    assert(hbKey1Grace.status === 200, 'Key 1 (anterior) continua aceita durante Grace Mode', `status=${hbKey1Grace.status}`);

    const hbKey2Grace = await httpRequest('POST', '/api/devices/heartbeat', { macAddress: 'AA:BB:CC:DD:EE:01', rssiDbm: -58, uptimeMs: 3000 }, { 'X-Device-Key': key2 });
    assert(hbKey2Grace.status === 200, 'Key 2 (nova) já aceita durante Grace Mode', `status=${hbKey2Grace.status}`);

    // Revogar chave anterior
    const revPrev = await httpRequest('POST', '/api/admin/security/device-key/revoke-previous', {}, { Authorization: `Bearer ${adminToken}` });
    assert(revPrev.status === 200 && revPrev.body?.revokedCount >= 1, 'Revogação da chave anterior executada', `status=${revPrev.status}`);

    const hbKey1Revoked = await httpRequest('POST', '/api/devices/heartbeat', { macAddress: 'AA:BB:CC:DD:EE:01', rssiDbm: -57, uptimeMs: 4000 }, { 'X-Device-Key': key1 });
    assert(hbKey1Revoked.status === 401, 'Key 1 rejeitada com HTTP 401 após revogação', `status=${hbKey1Revoked.status}`);

    const hbKey2Active = await httpRequest('POST', '/api/devices/heartbeat', { macAddress: 'AA:BB:CC:DD:EE:01', rssiDbm: -56, uptimeMs: 5000 }, { 'X-Device-Key': key2 });
    assert(hbKey2Active.status === 200, 'Key 2 permanece ativa após revogação da anterior', `status=${hbKey2Active.status}`);

    const ovAfterRot = await httpRequest('GET', '/api/admin/security/overview', null, { Authorization: `Bearer ${adminToken}` });
    assert(ovAfterRot.body?.deviceApiKey?.source === 'POSTGRES:security_api_keys', 'Device API Key reportada com origem oficial POSTGRES:security_api_keys', ovAfterRot.body?.deviceApiKey?.source);

    // 5. Restart sem JWT_SECRET no ambiente: identidade e tokens preservados
    console.log('\n[5] Reinicialização sem JWT_SECRET no ambiente...');
    killProc(boot1.proc);
    activeProc = null;
    await sleep(1200);

    const boot2 = startBackend({ JWT_SECRET: '' });
    activeProc = boot2.proc;
    const up2 = await waitForBackendUp(boot2.proc);
    assert(up2, 'Backend reiniciou com sucesso sem JWT_SECRET no ambiente');

    const meAfterRestart = await httpRequest('GET', '/api/auth/me', null, { Authorization: `Bearer ${adminToken}` });
    assert(meAfterRestart.status === 200, 'JWT emitido antes do restart continua válido (JWT_SECRET legado não havia sobrescrito o cofre)', `status=${meAfterRestart.status}`);

    const ovRestart = await httpRequest('GET', '/api/admin/security/overview', null, { Authorization: `Bearer ${adminToken}` });
    assert(ovRestart.body?.vault?.installationIdMasked === maskedId1, 'Installation ID preservado após reinicialização');

    const hbKey2AfterRestart = await httpRequest('POST', '/api/devices/heartbeat', { macAddress: 'AA:BB:CC:DD:EE:01', rssiDbm: -55, uptimeMs: 6000 }, { 'X-Device-Key': key2 });
    assert(hbKey2AfterRestart.status === 200, 'Key 2 no PostgreSQL preservada após reinicialização', `status=${hbKey2AfterRestart.status}`);

  } catch (err) {
    fail('Erro inesperado durante execução da Etapa 2', err.message);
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
