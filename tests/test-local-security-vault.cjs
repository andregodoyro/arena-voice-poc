/**
 * tests/test-local-security-vault.cjs
 * Teste obrigatório da Etapa 1 — Cofre Local de Segurança (DPAPI + ACLs NTFS).
 *
 * Verifica:
 * 1. Criação automática do cofre em diretório isolado (ARENA_VAULT_DIR).
 * 2. Geração de Installation ID (UUID) e JWT Secret.
 * 3. Impossibilidade de ler o JWT Secret em texto puro no arquivo vault.dat (DPAPI).
 * 4. ACLs NTFS restritivas (sem Users / Everyone / Authenticated Users).
 * 5. Persistência entre reinicializações: mesmo Installation ID e mesmo JWT Secret
 *    (token JWT emitido antes do restart continua válido após o restart).
 * 6. Rejeição de provisionamento duplicado (identidade preservada entre boots).
 * 7. Comportamento diante de arquivo corrompido: backend falha rápido e NÃO gera nova identidade.
 * 8. Comportamento diante de acesso negado: backend falha rápido quando ACL bloqueia leitura.
 * 9. Ausência de exposição de segredos em logs (stdout/stderr) e respostas HTTP.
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
const TEST_PORT = Number(process.env.VAULT_TEST_PORT || 5091);
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;

const TEMP_VAULT_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'arena-vault-test-'));
const VAULT_FILE = path.join(TEMP_VAULT_DIR, 'vault.dat');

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
    req.setTimeout(3000, () => {
      req.destroy();
      resolve({ status: -1, error: 'timeout', raw: '' });
    });
    if (bodyStr) req.write(bodyStr);
    req.end();
  });
}

function startBackendProcess(vaultDir, extraEnv = {}) {
  const logs = [];
  const proc = spawn(DOTNET_EXE, ['run', '--no-build'], {
    cwd: BACKEND_DIR,
    env: {
      ...process.env,
      BACKEND_HOST: '127.0.0.1',
      BACKEND_PORT: String(TEST_PORT),
      ASPNETCORE_URLS: BASE_URL,
      ARENA_STORAGE_ENGINE: 'memory',
      ARENA_VAULT_DIR: vaultDir,
      DOTNET_CLI_TELEMETRY_OPTOUT: '1',
      JWT_SECRET: '',
      ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  proc.stdout.on('data', (chunk) => logs.push(chunk.toString('utf8')));
  proc.stderr.on('data', (chunk) => logs.push(chunk.toString('utf8')));

  return { proc, getLogs: () => logs.join('') };
}

async function waitForBackendUp(proc, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (proc.exitCode !== null) {
      return false;
    }
    const res = await httpRequest('GET', '/api/status');
    if (res.status === 200) return true;
    await sleep(350);
  }
  return false;
}

async function waitForBackendExit(proc, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (proc.exitCode !== null) return proc.exitCode;
    await sleep(200);
  }
  return null;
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
  try {
    execSync(`icacls "${TEMP_VAULT_DIR}" /reset /T /Q`, { stdio: 'ignore' });
  } catch {}
  try {
    fs.rmSync(TEMP_VAULT_DIR, { recursive: true, force: true });
  } catch {}
}

async function run() {
  console.log('======================================================');
  console.log('  ETAPA 1 — TESTE DO COFRE LOCAL DE SEGURANÇA (DPAPI) ');
  console.log('======================================================');
  console.log(`Diretório isolado do cofre: ${TEMP_VAULT_DIR}\n`);

  let activeProc = null;

  try {
    // -----------------------------------------------------------------
    // 1. Primeira inicialização: criação automática do cofre
    // -----------------------------------------------------------------
    console.log('[1] Primeira inicialização e provisionamento automático...');
    const boot1 = startBackendProcess(TEMP_VAULT_DIR);
    activeProc = boot1.proc;
    const up1 = await waitForBackendUp(boot1.proc);
    assert(up1, 'Backend iniciou normalmente com cofre recém-provisionado', boot1.getLogs().slice(-500));

    assert(fs.existsSync(VAULT_FILE), 'Arquivo vault.dat criado automaticamente');

    const rawVaultText = fs.readFileSync(VAULT_FILE, 'utf8');
    let vaultJson = null;
    try { vaultJson = JSON.parse(rawVaultText); } catch {}

    assert(vaultJson !== null, 'Envelope do cofre é JSON válido');
    assert(
      typeof vaultJson?.InstallationId === 'string' &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(vaultJson.InstallationId),
      'Installation ID gerado em formato UUID válido',
      vaultJson?.InstallationId
    );
    assert(vaultJson?.FormatVersion === 1, 'FormatVersion === 1 no envelope', String(vaultJson?.FormatVersion));
    assert(vaultJson?.ProtectionScope === 'DPAPI:CurrentUser', 'ProtectionScope === DPAPI:CurrentUser', vaultJson?.ProtectionScope);
    assert(
      typeof vaultJson?.ProtectedPayloadBase64 === 'string' && vaultJson.ProtectedPayloadBase64.length > 40,
      'Payload protegido por DPAPI presente no envelope'
    );
    assert(
      !rawVaultText.includes('JwtSecret') && !rawVaultText.includes('ArenaVoice-LocalDev-Fallback'),
      'JWT Secret NÃO está legível em texto puro no arquivo vault.dat'
    );

    // -----------------------------------------------------------------
    // 2. ACLs NTFS restritivas
    // -----------------------------------------------------------------
    console.log('\n[2] Validação de ACLs NTFS restritivas...');
    let aclOut = '';
    try {
      aclOut = execSync(`icacls "${VAULT_FILE}"`, { encoding: 'utf8' });
    } catch (err) {
      aclOut = err.stdout || '';
    }
    const aclUpper = aclOut.toUpperCase();
    const hasRestrictedGroups =
      !aclUpper.includes('BUILTIN\\USERS:') &&
      !aclUpper.includes('EVERYONE:') &&
      !aclUpper.includes('TODOS:') &&
      !aclUpper.includes('AUTHENTICATED USERS:');
    assert(hasRestrictedGroups, 'ACLs NTFS do vault.dat não concedem acesso a Users/Everyone/Authenticated Users', aclOut.trim());

    // -----------------------------------------------------------------
    // 3. Emissão de JWT e ausência de exposição em HTTP/Logs
    // -----------------------------------------------------------------
    console.log('\n[3] Emissão de JWT e verificação de ausência de exposição...');
    const adminPass = process.env.ARENA_ADMIN_PASSWORD || 'ArenaAdmin@2026';
    const loginRes = await httpRequest('POST', '/api/auth/login', {
      email: 'admin@arenavoice.local',
      password: adminPass,
    });
    assert(loginRes.status === 200 && Boolean(loginRes.body?.accessToken), 'Login Admin obteve JWT usando segredo do cofre', `status=${loginRes.status}`);
    const tokenBeforeRestart = loginRes.body?.accessToken || '';

    const statusRes = await httpRequest('GET', '/api/status');
    const logs1 = boot1.getLogs();
    assert(
      !statusRes.raw.includes(vaultJson.ProtectedPayloadBase64) &&
      !logs1.includes(vaultJson.ProtectedPayloadBase64) &&
      !logs1.toLowerCase().includes('jwtsecret='),
      'Segredos e payloads do cofre não são expostos em HTTP nem em logs'
    );

    const firstInstallationId = vaultJson.InstallationId;
    const firstIntegrityHash = vaultJson.IntegritySha256;

    killProc(boot1.proc);
    activeProc = null;
    await sleep(1000);

    // -----------------------------------------------------------------
    // 4. Reinicialização: persistência, mesmo Installation ID e mesmo JWT Secret
    // -----------------------------------------------------------------
    console.log('\n[4] Reinicialização: reutilização de Installation ID e JWT Secret...');
    const boot2 = startBackendProcess(TEMP_VAULT_DIR);
    activeProc = boot2.proc;
    const up2 = await waitForBackendUp(boot2.proc);
    assert(up2, 'Backend reiniciou com sucesso carregando cofre existente');

    const vaultJson2 = JSON.parse(fs.readFileSync(VAULT_FILE, 'utf8'));
    assert(vaultJson2.InstallationId === firstInstallationId, 'Installation ID preservado após reinicialização');
    assert(vaultJson2.IntegritySha256 === firstIntegrityHash, 'Cofre não foi reprovisionado/duplicado no restart');

    const meRes = await httpRequest('GET', '/api/auth/me', null, {
      Authorization: `Bearer ${tokenBeforeRestart}`,
    });
    assert(meRes.status === 200, 'JWT emitido ANTES do restart permanece válido APÓS o restart (mesmo JWT Secret)', `status=${meRes.status}`);

    killProc(boot2.proc);
    activeProc = null;
    await sleep(1000);

    // -----------------------------------------------------------------
    // 5. Comportamento diante de arquivo corrompido
    // -----------------------------------------------------------------
    console.log('\n[5] Comportamento diante de cofre corrompido...');
    const originalVaultBytes = fs.readFileSync(VAULT_FILE);
    const corruptedJson = { ...vaultJson2, IntegritySha256: '0'.repeat(64) };
    fs.writeFileSync(VAULT_FILE, JSON.stringify(corruptedJson, null, 2), 'utf8');

    const bootCorrupt = startBackendProcess(TEMP_VAULT_DIR);
    activeProc = bootCorrupt.proc;
    const corruptExitCode = await waitForBackendExit(bootCorrupt.proc, 15000);
    const corruptLogs = bootCorrupt.getLogs();
    assert(corruptExitCode !== null && corruptExitCode !== 0, 'Backend falhou rápido diante de cofre corrompido (sem gerar nova identidade)', `exitCode=${corruptExitCode}`);
    assert(
      corruptLogs.includes('SecurityVaultException') || corruptLogs.includes('integridade') || corruptLogs.includes('corrompido'),
      'Mensagem objetiva de erro de integridade emitida no startup'
    );
    const afterCorrupt = JSON.parse(fs.readFileSync(VAULT_FILE, 'utf8'));
    assert(afterCorrupt.InstallationId === firstInstallationId && afterCorrupt.IntegritySha256 === '0'.repeat(64), 'Cofre corrompido NÃO foi sobrescrito silenciosamente');
    killProc(bootCorrupt.proc);
    activeProc = null;

    // Restaura cofre íntegro para testar acesso negado
    fs.writeFileSync(VAULT_FILE, originalVaultBytes);
    await sleep(500);

    // -----------------------------------------------------------------
    // 6. Comportamento diante de acesso negado
    // -----------------------------------------------------------------
    console.log('\n[6] Comportamento diante de acesso negado (ACL)...');
    const currentUser = `${os.userInfo().username}`;
    try {
      execSync(`icacls "${VAULT_FILE}" /deny "${currentUser}:(R)"`, { stdio: 'ignore' });
      const bootDenied = startBackendProcess(TEMP_VAULT_DIR);
      activeProc = bootDenied.proc;
      const deniedExitCode = await waitForBackendExit(bootDenied.proc, 15000);
      const deniedLogs = bootDenied.getLogs();
      assert(deniedExitCode !== null && deniedExitCode !== 0, 'Backend falhou rápido diante de acesso negado ao cofre', `exitCode=${deniedExitCode}`);
      assert(
        deniedLogs.includes('Acesso negado') || deniedLogs.includes('UnauthorizedAccessException') || deniedLogs.includes('SecurityVaultException'),
        'Erro claro de acesso negado reportado no startup'
      );
      killProc(bootDenied.proc);
      activeProc = null;
    } finally {
      try { execSync(`icacls "${VAULT_FILE}" /remove:d "${currentUser}"`, { stdio: 'ignore' }); } catch {}
    }

  } catch (err) {
    fail('Erro inesperado durante execução do teste do cofre', err.message);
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
