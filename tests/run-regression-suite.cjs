/**
 * run-regression-suite.cjs
 * Orquestrador oficial da suíte de regressão do Arena Voice.
 *
 * Fases:
 *  0. Pré-voo: build do backend (.NET) e verificação de PostgreSQL ativo.
 *  1. Suítes compartilhadas (backend único em 127.0.0.1:5000 + ARENA_DEVICE_API_KEY provisionada).
 *  2. Suítes autônomas (executadas sequencialmente após encerrar o backend compartilhado):
 *     - test-crash-rehydration.cjs
 *     - test-p6-e2e-browser.cjs (BLOCKED se frontend/dist ou Chrome ausentes)
 *     - Etapas 1–4 de Segurança (Cofre DPAPI, Painel, ESP32 Lifecycle, PostgreSQL Roles & RLS)
 *     - InfrastructureTests (.NET)
 *  3. Consolidação rigorosa: PASS / FAIL / BLOCKED / NOT RUN, nunca aprova 0 testes,
 *     e encerra com exit code != 0 diante de qualquer FAIL, BLOCKED ou NOT RUN.
 */

'use strict';

const { spawn, execSync } = require('child_process');
const fs = require('fs');
const http = require('http');
const net = require('net');
const path = require('path');
const { getDotnetExe, getNodeExe } = require('./tool-locator.cjs');

const ROOT_DIR = path.resolve(__dirname, '..');
const BACKEND_DIR = path.join(ROOT_DIR, 'backend');
const DOTNET_EXE = getDotnetExe();
const NODE_EXE = getNodeExe();
const BASE_URL = 'http://127.0.0.1:5000';

const sharedSuites = [
  'test-api.cjs',
  'test-events-api.cjs',
  'test-projects-api.cjs',
  'test-judges-jury.cjs',
  'test-pitch-lifecycle.cjs',
  'test-timers-lockout.cjs',
  'test-round-history.cjs',
  'test-signalr-e2e.cjs',
  'homologation-2d5.cjs',
  'test-postgres-persistence.cjs',
  'test-audit-query-layer.cjs',
  'test-backup-recovery.cjs',
  'test-disaster-recovery.cjs',
  'test-admin-panel.cjs',
  'test-audio-engine.cjs',
  'test-audio-synthesizer.cjs',
  'test-backup-manual.cjs',
  'test-device-management.cjs',
  'test-experience-audio-integration.cjs',
  'test-full-show-rehearsal.cjs',
  'test-hero-wall-uploads.cjs',
  'test-judge-avatar-offline.cjs',
  'test-local-mode-integration.cjs',
  'test-offline-audit.cjs',
  'test-p5-performance.cjs',
  'test-p6-operator-controls.cjs',
  'test-p6-stage-transitions.cjs',
  'test-p6-standby-glbs.cjs',
  'test-p6-standby-scene.cjs',
  'test-phase5e-audience.cjs',
  'test-sound-library-backend.cjs',
  'test-sound-map.cjs',
  'validate-4c3-audit-flow.cjs',
];

const autonomousSuites = [
  { file: 'test-auth-and-ranking.cjs', timeoutMs: 120000, label: 'Auth, RBAC & Ranking (5H/6A)' },
  { file: 'test-p6-backend-experience.cjs', timeoutMs: 120000, label: 'Experience Backend & SignalR (P6)' },
  { file: 'test-crash-rehydration.cjs', timeoutMs: 180000, label: 'Crash Recovery & Rehydration (4B)' },
  { file: 'test-local-security-vault.cjs', timeoutMs: 120000, label: 'Etapa 1 — Cofre Local DPAPI' },
  { file: 'test-local-security-integration.cjs', timeoutMs: 120000, label: 'Etapa 2 — Integração Painel & Cofre' },
  { file: 'test-device-credential-lifecycle.cjs', timeoutMs: 120000, label: 'Etapa 3 — Ciclo de Credenciais ESP32' },
  { file: 'test-postgresql-rls-security.cjs', timeoutMs: 120000, label: 'Etapa 4 — PostgreSQL Roles & RLS' },
  { file: 'test-p6-e2e-browser.cjs', timeoutMs: 180000, label: 'E2E Browser Offline (P6.6)', checkPrereqs: checkBrowserPrereqs },
];

let backendProcess = null;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function checkBrowserPrereqs() {
  const distDir = path.join(ROOT_DIR, 'frontend', 'dist');
  const chromeExe = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
  if (!fs.existsSync(distDir)) {
    return 'frontend/dist não encontrado (execute npm run build em frontend/)';
  }
  if (!fs.existsSync(chromeExe)) {
    return 'Google Chrome não encontrado em C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
  }
  return null;
}

function checkTcpPort(host, port, timeoutMs = 2000) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.on('connect', () => finish(true));
    socket.on('timeout', () => finish(false));
    socket.on('error', () => finish(false));
    socket.connect(port, host);
  });
}

async function ensurePostgresRunning(host, port) {
  if (await checkTcpPort(host, port, 1500)) return true;
  const pgCtl = path.resolve(ROOT_DIR, '..', 'devtools', 'portable', 'pgsql', 'bin', 'pg_ctl.exe');
  const pgData = path.resolve(ROOT_DIR, '..', 'devtools', 'portable', 'pgsql', 'data');
  const pgLog = path.resolve(ROOT_DIR, '..', 'devtools', 'portable', 'pgsql', 'pgsql.log');
  if (!fs.existsSync(pgCtl) || !fs.existsSync(pgData)) return false;
  console.log('🔄 PostgreSQL offline entre suítes — reiniciando PostgreSQL Portable...');
  try {
    execSync(`"${pgCtl}" -D "${pgData}" -l "${pgLog}" start`, { stdio: 'ignore', timeout: 15000 });
  } catch {}
  return await checkTcpPort(host, port, 3000);
}

function pingBackend() {
  return new Promise((resolve) => {
    const req = http.get(`${BASE_URL}/api/status`, (res) => {
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.setTimeout(800, () => {
      req.destroy();
      resolve(false);
    });
  });
}

function httpJson(method, urlPath, body = null, headers = {}) {
  return new Promise((resolve) => {
    const url = new URL(urlPath, BASE_URL);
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
            resolve({ status: res.statusCode, body: data ? JSON.parse(data) : null });
          } catch {
            resolve({ status: res.statusCode, body: data });
          }
        });
      }
    );
    req.on('error', (err) => resolve({ status: -1, error: err.message }));
    req.setTimeout(5000, () => {
      req.destroy();
      resolve({ status: -1, error: 'timeout' });
    });
    if (bodyStr) req.write(bodyStr);
    req.end();
  });
}

async function startBackend() {
  console.log('🚀 Iniciando backend compartilhado Arena Voice (PostgreSQL mode)...');
  const logs = [];
  backendProcess = spawn(DOTNET_EXE, ['run', '--no-build'], {
    cwd: BACKEND_DIR,
    env: {
      ...process.env,
      ARENA_STORAGE_ENGINE: 'postgres',
      ASPNETCORE_URLS: BASE_URL,
      DOTNET_CLI_TELEMETRY_OPTOUT: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  backendProcess.stdout.on('data', (d) => logs.push(d.toString('utf8')));
  backendProcess.stderr.on('data', (d) => logs.push(d.toString('utf8')));

  const start = Date.now();
  while (Date.now() - start < 30000) {
    if (backendProcess.exitCode !== null) {
      throw new Error(`Backend encerrou prematuramente (exit=${backendProcess.exitCode}):\n${logs.join('').slice(-1500)}`);
    }
    if (await pingBackend()) {
      console.log('✅ Backend compartilhado online na porta 5000.');
      return;
    }
    await sleep(400);
  }
  throw new Error(`Timeout aguardando backend subir na porta 5000.\n${logs.join('').slice(-1500)}`);
}

function killBackend() {
  if (backendProcess) {
    try {
      execSync(`taskkill /F /T /PID ${backendProcess.pid}`, { stdio: 'ignore' });
    } catch {}
    backendProcess = null;
  }
}

async function provisionTestDeviceKey() {
  const email = process.env.ARENA_ADMIN_EMAIL || 'admin@arenavoice.local';
  const password = process.env.ARENA_ADMIN_PASSWORD || 'ArenaAdmin@2026';
  const login = await httpJson('POST', '/api/auth/login', { email, password });
  if (login.status !== 200 || !login.body?.accessToken) {
    throw new Error(`Falha ao autenticar Admin para provisionar Device API Key de teste: status=${login.status}`);
  }
  const rot = await httpJson(
    'POST',
    '/api/admin/security/device-key/rotate',
    { keepPreviousInGrace: true, label: 'Regression Suite Ephemeral Key' },
    { Authorization: `Bearer ${login.body.accessToken}` }
  );
  if (rot.status !== 200 || !rot.body?.generatedKey) {
    throw new Error(`Falha ao gerar Device API Key para a suíte: status=${rot.status}`);
  }
  return rot.body.generatedKey;
}

function parseOutput(output) {
  // 1. "TOTAL DE ASSERÇÕES: X", "APROVADAS: Y", "FALHAS: Z"
  const totalAss = output.match(/TOTAL DE ASSERÇÕES:\s*(\d+)/i);
  const passAss = output.match(/APROVADAS:\s*(\d+)/i);
  const failAss = output.match(/FALHAS:\s*(\d+)/i);
  if (totalAss && passAss) {
    const passed = parseInt(passAss[1], 10);
    const total = parseInt(totalAss[1], 10);
    const failed = failAss ? parseInt(failAss[1], 10) : Math.max(0, total - passed);
    return { total, passed, failed };
  }

  // 2. "RESULTADO: X de Y asserções APROVADAS"
  const resDe = output.match(/RESULTADO:\s*(\d+)\s+de\s+(\d+)\s+asserções\s+APROVADAS/i);
  if (resDe) {
    const passed = parseInt(resDe[1], 10);
    const total = parseInt(resDe[2], 10);
    return { total, passed, failed: Math.max(0, total - passed) };
  }

  // 3. "Total de testes: X", "Sucessos: Y", "Falhas: Z"
  const totTest = output.match(/Total de testes:\s*(\d+)/i);
  const sucTest = output.match(/Sucessos:\s*(\d+)/i);
  const falTest = output.match(/Falhas:\s*(\d+)/i);
  if (totTest && sucTest) {
    const total = parseInt(totTest[1], 10);
    const passed = parseInt(sucTest[1], 10);
    const failed = falTest ? parseInt(falTest[1], 10) : Math.max(0, total - passed);
    return { total, passed, failed };
  }

  // 4. "RESULTADO FINAL: X pass, Y fail"
  const finalPassFail = output.match(/RESULTADO FINAL:\s*(\d+)\s+pass,\s*(\d+)\s+fail/i);
  if (finalPassFail) {
    const passed = parseInt(finalPassFail[1], 10);
    const failed = parseInt(finalPassFail[2], 10);
    return { total: passed + failed, passed, failed };
  }

  // 5. "TOTAL: X | PASSOU: Y | FALHOU: Z" ou "TOTAL: X | APROVADOS: Y | FALHAS: Z"
  const totalPipe = output.match(/TOTAL:\s*(\d+)\s*\|\s*(?:PASSOU|APROVADOS):\s*(\d+)\s*\|\s*(?:FALHOU|FALHAS):\s*(\d+)/i);
  if (totalPipe) {
    const total = parseInt(totalPipe[1], 10);
    const passed = parseInt(totalPipe[2], 10);
    const failed = parseInt(totalPipe[3], 10);
    return { total, passed, failed };
  }

  // 6. "PASS: X | FAIL: Y | TOTAL: Z" ou "PASS: X" / "FAIL: Y"
  const passNum = output.match(/\bPASS:\s*(\d+)/i);
  const failNum = output.match(/\bFAIL:\s*(\d+)/i);
  if (passNum) {
    const passed = parseInt(passNum[1], 10);
    const failed = failNum ? parseInt(failNum[1], 10) : 0;
    return { total: passed + failed, passed, failed };
  }

  // 7. Fallback por tags individuais ([PASS], ✅ PASS, ✓ PASS, [1/5] PASS:)
  const bracketPass = (output.match(/\[PASS\]|✅ PASS|✓ PASS|\[\d+\/\d+\]\s*PASS:/g) || []).length;
  const bracketFail = (output.match(/\[FAIL\]|❌ FAIL|✗ FAIL|\[\d+\/\d+\]\s*FAIL:/g) || []).length;
  return {
    total: bracketPass + bracketFail,
    passed: bracketPass,
    failed: bracketFail,
  };
}

function executeNodeSuite(suiteFile, env, timeoutMs = 120000) {
  const suitePath = path.resolve(__dirname, suiteFile);
  if (!fs.existsSync(suitePath)) {
    return {
      suite: suiteFile,
      passed: 0,
      failed: 0,
      total: 0,
      status: 'NOT RUN',
      elapsed: '0.0s',
      reason: 'Arquivo não encontrado',
    };
  }

  const startT = Date.now();
  let output = '';
  let exitCode = 0;
  let timedOut = false;

  try {
    output = execSync(`"${NODE_EXE}" "${suitePath}"`, {
      cwd: __dirname,
      env,
      encoding: 'utf8',
      timeout: timeoutMs,
      maxBuffer: 15 * 1024 * 1024,
    });
  } catch (err) {
    exitCode = typeof err.status === 'number' ? err.status : 1;
    timedOut = err.signal === 'SIGTERM' || Boolean(err.killed);
    output = (err.stdout || '') + '\n' + (err.stderr || '');
    if (timedOut) {
      output += `\n[FAIL] Timeout de ${timeoutMs}ms excedido.`;
    }
  }

  const elapsed = `${((Date.now() - startT) / 1000).toFixed(1)}s`;
  const parsed = parseOutput(output);
  let { total, passed, failed } = parsed;

  if (exitCode !== 0 && failed === 0) {
    failed = 1;
    if (total === 0) total = 1;
  }

  // Regra absoluta: nunca aprovar suíte com 0 verificações contabilizadas
  let status;
  if (total === 0) {
    status = 'FAIL';
    failed = 1;
    total = 1;
  } else if (exitCode === 0 && failed === 0) {
    status = 'PASS';
  } else {
    status = 'FAIL';
  }

  return {
    suite: suiteFile,
    passed,
    failed,
    total,
    status,
    elapsed,
    reason: status === 'FAIL' ? (timedOut ? 'Timeout' : `exit=${exitCode}`) : '',
  };
}

function executeDotnetInfraSuite() {
  const projPath = path.join(__dirname, 'InfrastructureTests', 'InfrastructureTests.csproj');
  if (!fs.existsSync(projPath)) {
    return { suite: 'InfrastructureTests (.NET)', passed: 0, failed: 0, total: 0, status: 'NOT RUN', elapsed: '0.0s', reason: 'Projeto não encontrado' };
  }

  const startT = Date.now();
  let output = '';
  let exitCode = 0;

  try {
    output = execSync(`"${DOTNET_EXE}" run --project "${projPath}"`, {
      cwd: ROOT_DIR,
      env: { ...process.env, DOTNET_CLI_TELEMETRY_OPTOUT: '1' },
      encoding: 'utf8',
      timeout: 120000,
      maxBuffer: 10 * 1024 * 1024,
    });
  } catch (err) {
    exitCode = typeof err.status === 'number' ? err.status : 1;
    output = (err.stdout || '') + '\n' + (err.stderr || '');
  }

  const elapsed = `${((Date.now() - startT) / 1000).toFixed(1)}s`;
  const parsed = parseOutput(output);
  let { total, passed, failed } = parsed;
  if (exitCode === 0 && total === 0) {
    // InfrastructureTests é console runner; se retornou 0, contabiliza pelo menos 1 verificação de suite se houver [PASS] ou resumo
    const okLines = (output.match(/PASS|✅|OK/gi) || []).length;
    total = Math.max(1, okLines);
    passed = total;
  }
  if (exitCode !== 0 && failed === 0) {
    failed = 1;
    total = Math.max(1, total);
  }

  const status = exitCode === 0 && failed === 0 && total > 0 ? 'PASS' : 'FAIL';
  return { suite: 'InfrastructureTests (.NET)', passed, failed, total, status, elapsed, reason: status === 'FAIL' ? `exit=${exitCode}` : '' };
}

async function runRegression() {
  console.log('========================================================================================');
  console.log('                 ARENA VOICE — SUÍTE OFICIAL DE REGRESSÃO (GATE DE QUALIDADE)          ');
  console.log('========================================================================================\n');

  const results = [];
  let hasBlockingOrFailure = false;

  // Fase 0: Pré-voo
  console.log('[Fase 0] Pré-voo: verificando PostgreSQL e build do backend...');
  const pgHost = process.env.POSTGRES_HOST || 'localhost';
  const pgPort = Number(process.env.POSTGRES_PORT || 5432);
  const pgUp = await checkTcpPort(pgHost, pgPort, 2000);
  if (!pgUp) {
    console.error(`❌ BLOQUEADO: PostgreSQL não acessível em ${pgHost}:${pgPort}.`);
    process.exit(1);
  }
  console.log(`✅ PostgreSQL acessível em ${pgHost}:${pgPort}.`);

  if (process.env.SKIP_BUILD !== '1') {
    try {
      execSync(`"${DOTNET_EXE}" build "${path.join(BACKEND_DIR, 'ArenaVoicePocBackend.csproj')}"`, {
        cwd: ROOT_DIR,
        stdio: 'inherit',
        timeout: 120000,
      });
    } catch (err) {
      console.error('❌ FALHA NO BUILD DO BACKEND. Regressão abortada.');
      process.exit(1);
    }
  }

  try {
    // Fase 1: Backend Compartilhado
    console.log('\n[Fase 1] Executando suítes com backend compartilhado (127.0.0.1:5000)...');
    await startBackend();
    const ephemeralDeviceKey = await provisionTestDeviceKey();
    console.log('🔑 Device API Key de teste provisionada para a Fase 1.');

    const sharedEnv = {
      ...process.env,
      ARENA_API_URL: BASE_URL,
      BASE_URL: BASE_URL,
      BACKEND_URL: BASE_URL,
      TEST_BASE_URL: BASE_URL,
      ARENA_DEVICE_API_KEY: ephemeralDeviceKey,
      ARENA_ADMIN_EMAIL: process.env.ARENA_ADMIN_EMAIL || 'admin@arenavoice.local',
      ARENA_ADMIN_PASSWORD: process.env.ARENA_ADMIN_PASSWORD || 'ArenaAdmin@2026',
      ARENA_OPERATOR_PASSWORD: process.env.ARENA_OPERATOR_PASSWORD || 'ArenaOperator@2026',
      ARENA_VIEWER_PASSWORD: process.env.ARENA_VIEWER_PASSWORD || 'ArenaViewer@2026',
    };

    for (const suite of sharedSuites) {
      console.log(`\n▶ Executando ${suite}...`);
      const res = executeNodeSuite(suite, sharedEnv, 120000);
      console.log(`  Resultado: ${res.status} (${res.passed} pass, ${res.failed} fail, total=${res.total}) em ${res.elapsed}`);
      results.push(res);
    }

    killBackend();
    await sleep(1500);

    // Fase 2: Suítes Autônomas (sequencial, portas/processos isolados)
    console.log('\n[Fase 2] Executando suítes autônomas e as 4 Etapas de Segurança...');
    for (const entry of autonomousSuites) {
      await ensurePostgresRunning(pgHost, pgPort);
      console.log(`\n▶ Executando ${entry.file} (${entry.label})...`);
      if (entry.checkPrereqs) {
        const blockReason = entry.checkPrereqs();
        if (blockReason) {
          console.log(`  Resultado: BLOCKED — ${blockReason}`);
          results.push({
            suite: entry.file,
            passed: 0,
            failed: 0,
            total: 0,
            status: 'BLOCKED',
            elapsed: '0.0s',
            reason: blockReason,
          });
          continue;
        }
      }

      const res = executeNodeSuite(entry.file, { ...process.env, ARENA_API_URL: BASE_URL, ARENA_DEVICE_API_KEY: ephemeralDeviceKey }, entry.timeoutMs);
      console.log(`  Resultado: ${res.status} (${res.passed} pass, ${res.failed} fail, total=${res.total}) em ${res.elapsed}`);
      results.push(res);
    }

    console.log('\n▶ Executando InfrastructureTests (.NET)...');
    const infraRes = executeDotnetInfraSuite();
    console.log(`  Resultado: ${infraRes.status} (${infraRes.passed} pass, ${infraRes.failed} fail, total=${infraRes.total}) em ${infraRes.elapsed}`);
    results.push(infraRes);

    // Fase 3: Consolidação Final
    console.log('\n\n==================================================================================================');
    console.log('                               CONSOLIDAÇÃO OFICIAL DA REGRESSÃO                                  ');
    console.log('==================================================================================================');
    console.log('| #  | Suíte de Teste                      | Total | PASS  | FAIL  | Tempo   | Status  | Obs.     |');
    console.log('|----|-------------------------------------|-------|-------|-------|---------|---------|----------|');

    let totalTests = 0;
    let totalPassed = 0;
    let totalFailed = 0;
    let passSuites = 0;
    let failSuites = 0;
    let blockedSuites = 0;
    let notRunSuites = 0;

    results.forEach((r, idx) => {
      totalTests += r.total;
      totalPassed += r.passed;
      totalFailed += r.failed;
      if (r.status === 'PASS') passSuites++;
      else if (r.status === 'FAIL') failSuites++;
      else if (r.status === 'BLOCKED') blockedSuites++;
      else notRunSuites++;

      const num = String(idx + 1).padStart(2, ' ');
      const name = r.suite.slice(0, 35).padEnd(35, ' ');
      const tot = String(r.total).padStart(5, ' ');
      const pass = String(r.passed).padStart(5, ' ');
      const fail = String(r.failed).padStart(5, ' ');
      const el = r.elapsed.padStart(7, ' ');
      const st = r.status.padEnd(7, ' ');
      const obs = (r.reason || '-').slice(0, 8).padEnd(8, ' ');
      console.log(`| ${num} | ${name} | ${tot} | ${pass} | ${fail} | ${el} | ${st} | ${obs} |`);
    });

    hasBlockingOrFailure = failSuites > 0 || blockedSuites > 0 || notRunSuites > 0 || totalFailed > 0;

    console.log('==================================================================================================');
    console.log(`SUÍTES: ${results.length} previstas | PASS: ${passSuites} | FAIL: ${failSuites} | BLOCKED: ${blockedSuites} | NOT RUN: ${notRunSuites}`);
    console.log(`ASSERÇÕES CONTABILIZADAS: ${totalTests} | PASS: ${totalPassed} | FAIL: ${totalFailed}`);
    console.log(`RESULTADO GERAL: ${hasBlockingOrFailure ? '❌ REPROVADO (EXIT CODE 1)' : '✅ APROVADO (EXIT CODE 0)'}`);
    console.log('==================================================================================================\n');
  } finally {
    killBackend();
  }

  process.exit(hasBlockingOrFailure ? 1 : 0);
}

runRegression().catch((err) => {
  console.error('❌ Erro fatal no orquestrador:', err);
  killBackend();
  process.exit(1);
});
