/**
 * tests/test-postgresql-rls-security.cjs
 * Teste obrigatório da Etapa 4 — PostgreSQL Roles Mínimas e Row-Level Security (RLS).
 *
 * Verifica:
 * 1. Role operacional `arena_app` criada sem SUPERUSER, sem BYPASSRLS e sem ownership das tabelas.
 * 2. RLS habilitado e forçado em users, security_api_keys, audit_events e device_registrations.
 * 3. Usuários/sessões sem contexto RLS não acessam registros protegidos (0 linhas) e não inserem.
 * 4. Operator vê apenas seu próprio registro em users e não vê security_api_keys nem eventos SECURITY_*.
 * 5. Viewer não acessa tabelas administrativas nem security_api_keys.
 * 6. Isolamento de transação: SET LOCAL não vaza após COMMIT na mesma conexão.
 * 7. Fluxos reais da API (Admin, Operator, Viewer, ESP32 e Migrations) seguem 100% funcionais.
 */

'use strict';

const { spawn, execSync } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { getDotnetExe, getPsqlExe } = require('./tool-locator.cjs');

const BACKEND_DIR = path.resolve(__dirname, '../backend');
const DOTNET_EXE = getDotnetExe();
const PSQL_EXE = getPsqlExe();
const TEST_PORT = Number(process.env.RLS_TEST_PORT || 5094);
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;
const TEMP_VAULT_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'arena-vault-rls-'));

const PG_HOST = process.env.POSTGRES_HOST || 'localhost';
const PG_PORT = process.env.POSTGRES_PORT || '5432';
const PG_DB = process.env.POSTGRES_DATABASE || 'arena_voice';
const PG_USER = process.env.POSTGRES_USER || 'postgres';
const PG_PASS = process.env.POSTGRES_PASSWORD || 'postgres';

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

function runPsql(sql, user = PG_USER, password = PG_PASS) {
  const out = execSync(
    `"${PSQL_EXE}" -h ${PG_HOST} -p ${PG_PORT} -U ${user} -d ${PG_DB} -v ON_ERROR_STOP=1 -t -A -X`,
    {
      input: sql,
      encoding: 'utf8',
      env: { ...process.env, PGPASSWORD: password },
      stdio: ['pipe', 'pipe', 'pipe'],
    }
  );
  return out
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !['BEGIN', 'SET', 'COMMIT', 'ROLLBACK'].includes(l))
    .join('\n');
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

async function run() {
  console.log('======================================================');
  console.log('  ETAPA 4 — POSTGRESQL ROLES MÍNIMAS & RLS            ');
  console.log('======================================================\n');

  let activeProc = null;

  try {
    // 1. Subir backend para provisionar role arena_app e políticas RLS
    console.log('[1] Subindo backend e provisionando role operacional + RLS...');
    const boot = startBackend();
    activeProc = boot.proc;
    const up = await waitForBackendUp(boot.proc);
    assert(up, 'Backend iniciou com migrations (postgres) e runtime (arena_app + RLS)', boot.getLogs());

    // 2. Auditar propriedades da role arena_app no PostgreSQL
    console.log('\n[2] Auditoria da role operacional arena_app no catálogo PostgreSQL...');
    const roleFlags = runPsql(
      "SELECT rolsuper || '|' || rolbypassrls || '|' || rolcreatedb || '|' || rolcreaterole || '|' || rolcanlogin FROM pg_roles WHERE rolname = 'arena_app';"
    );
    const [rolSuper, rolBypassRls, rolCreateDb, rolCreateRole, rolCanLogin] = roleFlags.split('|');
    assert(rolSuper === 'false' || rolSuper === 'f', 'arena_app: rolsuper = false (não é superuser)', `rolsuper=${rolSuper}`);
    assert(rolBypassRls === 'false' || rolBypassRls === 'f', 'arena_app: rolbypassrls = false (não ignora RLS)', `rolbypassrls=${rolBypassRls}`);
    assert(rolCreateDb === 'false' || rolCreateDb === 'f', 'arena_app: rolcreatedb = false (não cria bancos)', `rolcreatedb=${rolCreateDb}`);
    assert(rolCreateRole === 'false' || rolCreateRole === 'f', 'arena_app: rolcreaterole = false (não cria roles)', `rolcreaterole=${rolCreateRole}`);
    assert(rolCanLogin === 'true' || rolCanLogin === 't', 'arena_app: rolcanlogin = true (login habilitado)', `rolcanlogin=${rolCanLogin}`);

    const owners = runPsql(
      "SELECT string_agg(tablename || ':' || tableowner, ',') FROM pg_tables WHERE schemaname = 'public' AND tablename IN ('users','security_api_keys','audit_events','device_registrations');"
    );
    assert(!owners.includes(':arena_app'), 'arena_app NÃO é proprietária das tabelas protegidas por RLS', owners);

    // 3. Auditar habilitação e FORCE ROW LEVEL SECURITY
    console.log('\n[3] Verificação de ENABLE/FORCE ROW LEVEL SECURITY...');
    const rlsTables = runPsql(
      "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relname IN ('users','security_api_keys','audit_events','device_registrations') AND c.relrowsecurity = true AND c.relforcerowsecurity = true;"
    );
    assert(rlsTables === '4', 'Todas as 4 tabelas sensíveis possuem RLS habilitado e forçado', `count=${rlsTables}`);

    // 4. Testar restrições reais executando SQL diretamente como arena_app (via SET ROLE arena_app)
    console.log('\n[4] Testes de isolamento RLS diretamente no PostgreSQL (SET ROLE arena_app)...');
    const noCtxUsers = runPsql("BEGIN; SET LOCAL ROLE arena_app; SELECT count(*) FROM users; COMMIT;");
    assert(noCtxUsers.endsWith('0'), 'Sem contexto RLS, arena_app vê 0 registros em users', noCtxUsers);

    const noCtxKeys = runPsql("BEGIN; SET LOCAL ROLE arena_app; SELECT count(*) FROM security_api_keys; COMMIT;");
    assert(noCtxKeys.endsWith('0'), 'Sem contexto RLS, arena_app vê 0 registros em security_api_keys', noCtxKeys);

    const noCtxAudit = runPsql("BEGIN; SET LOCAL ROLE arena_app; SELECT count(*) FROM audit_events; COMMIT;");
    assert(noCtxAudit.endsWith('0'), 'Sem contexto RLS, arena_app vê 0 registros em audit_events', noCtxAudit);

    let insertDenied = false;
    try {
      runPsql("BEGIN; SET LOCAL ROLE arena_app; INSERT INTO security_api_keys (id, label, key_hash, key_hint, is_active, is_grace_previous, is_revoked, created_at, created_by) VALUES ('x','x','x','x',true,false,false,now(),'x'); COMMIT;");
    } catch {
      insertDenied = true;
    }
    assert(insertDenied, 'Sem contexto RLS, INSERT em security_api_keys é bloqueado pela política RLS');

    // Contexto Operator: vê apenas a si mesmo em users, 0 em security_api_keys
    const opUsers = runPsql(
      "BEGIN; SET LOCAL ROLE arena_app; SET LOCAL app.arena_role = 'Operator'; SET LOCAL app.arena_user_id = 'usr-operator-01'; SELECT count(*) FROM users; COMMIT;"
    );
    assert(opUsers.endsWith('1'), 'Com contexto Operator, users retorna apenas o próprio registro (1)', opUsers);

    const opKeys = runPsql(
      "BEGIN; SET LOCAL ROLE arena_app; SET LOCAL app.arena_role = 'Operator'; SET LOCAL app.arena_user_id = 'usr-operator-01'; SELECT count(*) FROM security_api_keys; COMMIT;"
    );
    assert(opKeys.endsWith('0'), 'Com contexto Operator, security_api_keys retorna 0 registros', opKeys);

    const opSecAudit = runPsql(
      "BEGIN; SET LOCAL ROLE arena_app; SET LOCAL app.arena_role = 'Operator'; SELECT count(*) FROM audit_events WHERE event_type LIKE 'SECURITY_%'; COMMIT;"
    );
    assert(opSecAudit.endsWith('0'), 'Com contexto Operator, eventos SECURITY_* ficam ocultos pelo RLS', opSecAudit);

    // Contexto Viewer: 0 registros em device_registrations e audit_events
    const viewerDevs = runPsql(
      "BEGIN; SET LOCAL ROLE arena_app; SET LOCAL app.arena_role = 'Viewer'; SELECT count(*) FROM device_registrations; COMMIT;"
    );
    assert(viewerDevs.endsWith('0'), 'Com contexto Viewer, device_registrations retorna 0 registros', viewerDevs);

    // Isolamento entre transações na mesma conexão (SET LOCAL não vaza após COMMIT)
    const leakCheck = runPsql(
      "BEGIN; SET LOCAL ROLE arena_app; SET LOCAL app.arena_role = 'Admin'; COMMIT; BEGIN; SET LOCAL ROLE arena_app; SELECT coalesce(nullif(current_setting('app.arena_role', true), ''), 'EMPTY') || '|' || (SELECT count(*) FROM users); COMMIT;"
    );
    assert(leakCheck.includes('EMPTY|0'), 'SET LOCAL não vaza entre transações na mesma conexão', leakCheck);

    // 5. Fluxos reais da API operando sobre arena_app + RLS
    console.log('\n[5] Validação de compatibilidade dos fluxos HTTP da API com RLS ativo...');
    const adminPass = process.env.ARENA_ADMIN_PASSWORD || 'ArenaAdmin@2026';
    const opPass = process.env.ARENA_OPERATOR_PASSWORD || 'ArenaOperator@2026';
    const viewerPass = process.env.ARENA_VIEWER_PASSWORD || 'ArenaViewer@2026';

    const adminLogin = await httpRequest('POST', '/api/auth/login', { email: 'admin@arenavoice.local', password: adminPass });
    assert(adminLogin.status === 200 && Boolean(adminLogin.body?.accessToken), 'Login Admin funciona com RLS ativo', `status=${adminLogin.status}`);
    const adminToken = adminLogin.body?.accessToken || '';

    const opLogin = await httpRequest('POST', '/api/auth/login', { email: 'operator@arenavoice.local', password: opPass });
    assert(opLogin.status === 200 && Boolean(opLogin.body?.accessToken), 'Login Operator funciona com RLS ativo', `status=${opLogin.status}`);
    const opToken = opLogin.body?.accessToken || '';

    const viewerLogin = await httpRequest('POST', '/api/auth/login', { email: 'viewer@arenavoice.local', password: viewerPass });
    assert(viewerLogin.status === 200 && Boolean(viewerLogin.body?.accessToken), 'Login Viewer funciona com RLS ativo', `status=${viewerLogin.status}`);
    const viewerToken = viewerLogin.body?.accessToken || '';

    const adminUsers = await httpRequest('GET', '/api/admin/users', null, { Authorization: `Bearer ${adminToken}` });
    assert(adminUsers.status === 200 && Array.isArray(adminUsers.body) && adminUsers.body.length >= 3, 'Admin lista usuários com RLS ativo', `status=${adminUsers.status}`);

    const adminOv = await httpRequest('GET', '/api/admin/security/overview', null, { Authorization: `Bearer ${adminToken}` });
    assert(adminOv.status === 200 && adminOv.body?.postgresConnected === true, 'Admin acessa /api/admin/security/overview com RLS ativo', `status=${adminOv.status}`);

    const opRotate = await httpRequest('POST', '/api/admin/security/device-key/rotate', { keepPreviousInGrace: true, label: 'blocked' }, { Authorization: `Bearer ${opToken}` });
    assert(opRotate.status === 403, 'Operator bloqueado em operação administrativa (403)', `status=${opRotate.status}`);

    const viewerUsers = await httpRequest('GET', '/api/admin/users', null, { Authorization: `Bearer ${viewerToken}` });
    assert(viewerUsers.status === 403, 'Viewer bloqueado em /api/admin/users (403)', `status=${viewerUsers.status}`);

    // Rotação de chave + inicialização de dispositivo ESP32 sob RLS
    const rot = await httpRequest('POST', '/api/admin/security/device-key/rotate', { keepPreviousInGrace: false, label: 'RLS Test Key' }, { Authorization: `Bearer ${adminToken}` });
    assert(rot.status === 200 && rot.body?.generatedKey?.startsWith('avk_'), 'Admin rotaciona Device API Key com RLS ativo');
    const devKey = rot.body?.generatedKey || '';

    const devInit = await httpRequest('POST', '/api/devices/initialize', {
      chairId: 4, macAddress: 'DD:EE:FF:00:11:04', deviceTag: 'rls-esp32', firmwareVersion: 'v0.6.0', hardwareRevision: 'TEST', rssiDbm: -60, uptimeMs: 1000,
    }, { 'X-Device-Key': devKey });
    assert(devInit.status === 200, 'Dispositivo ESP32 inicializa normalmente com RLS ativo', `status=${devInit.status}`);

  } catch (err) {
    fail('Erro inesperado durante execução da Etapa 4', err.message);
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
