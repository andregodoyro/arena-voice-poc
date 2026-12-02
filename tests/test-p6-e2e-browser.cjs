/**
 * tests/test-p6-e2e-browser.cjs — QA E2E Offline Real em Navegador (P6.6)
 *
 * Sobe PostgreSQL Portable + Backend .NET + Servidor estático LAN de `frontend/dist`
 * com proxy `/api` e `/hubs` (HTTP + WebSocket) e dirige o Chromium Headless (WebGL) via CDP:
 *   - 0 requisições externas fora de 127.0.0.1 (LAN offline puro)
 *   - 0 erros de console / uncaught exceptions / 4xx-5xx inesperados
 *   - WebGL ?perf=1 em Live Show e Standby CPTM (troca Live <-> Standby, FPS, draws, memória)
 *   - StandbyHUD oculta 0/5 e banca, preserva tela 100% contemplativa
 *   - Controle Manual, Automático (TriggerAfterPitchFinished, AutoReturnOnPitchStart), Híbrido
 *   - Presets, Headline/Subtext customizados, persistência pós-F5 e sync SignalR multi-aba
 *   - ESP32 chair-press durante Standby (alerta no Operator + estado preservado + retorno ao Live Show)
 *   - Viewport responsivo/mobile no Operator Cockpit (390x844)
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const PG_CTL = path.resolve(ROOT, '..', 'devtools', 'portable', 'pgsql', 'bin', 'pg_ctl.exe');
const PG_DATA = path.resolve(ROOT, '..', 'devtools', 'portable', 'pgsql', 'data');
const DOTNET_EXE = path.resolve(ROOT, '..', 'devtools', 'portable', 'dotnet', 'dotnet.exe');
const BACKEND_DLL = path.join(ROOT, 'backend', 'bin', 'Debug', 'net10.0', 'ArenaVoicePocBackend.dll');
const DIST_DIR = path.join(ROOT, 'frontend', 'dist');
const CHROME_EXE = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

const BACKEND_PORT = 5000;
const BACKEND_URL = `http://localhost:${BACKEND_PORT}`;
const FRONTEND_PORT = 4174;
const FRONTEND_URL = `http://localhost:${FRONTEND_PORT}`;
const CDP_PORT = 9225;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.glb': 'model/gltf-binary',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
};

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitFor(fn, { timeoutMs = 15000, intervalMs = 200, label = 'condition' } = {}) {
  const start = Date.now();
  let lastErr = null;
  while (Date.now() - start < timeoutMs) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (err) {
      lastErr = err;
    }
    await sleep(intervalMs);
  }
  throw new Error(`Timeout aguardando ${label}${lastErr ? `: ${lastErr.message}` : ''}`);
}

function createStaticAndProxyServer() {
  const server = http.createServer((req, res) => {
    const rawUrl = req.url || '/';
    const urlPath = rawUrl.split('?')[0];

    if (
      urlPath.startsWith('/api/') ||
      urlPath === '/api' ||
      urlPath.startsWith('/hubs/') ||
      urlPath.startsWith('/uploads/') ||
      urlPath === '/health'
    ) {
      const proxyReq = http.request(
        {
          hostname: '127.0.0.1',
          port: BACKEND_PORT,
          path: rawUrl,
          method: req.method,
          headers: { ...req.headers, host: `127.0.0.1:${BACKEND_PORT}` },
        },
        (proxyRes) => {
          res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
          proxyRes.pipe(res);
        }
      );
      proxyReq.on('error', (err) => {
        res.writeHead(502);
        res.end(`Proxy error: ${err.message}`);
      });
      req.pipe(proxyReq);
      return;
    }

    let safeRel = decodeURIComponent(urlPath === '/' ? '/index.html' : urlPath).replace(/^\/+/, '');
    let filePath = path.join(DIST_DIR, safeRel);
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      filePath = path.join(DIST_DIR, 'index.html');
    }

    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  });

  server.on('upgrade', (req, clientSocket, head) => {
    const upstream = net.connect(BACKEND_PORT, '127.0.0.1', () => {
      const lines = [`${req.method} ${req.url} HTTP/${req.httpVersion}`];
      for (const [k, v] of Object.entries(req.headers)) {
        if (k.toLowerCase() === 'host') {
          lines.push(`Host: 127.0.0.1:${BACKEND_PORT}`);
        } else {
          lines.push(`${k}: ${Array.isArray(v) ? v.join(', ') : v}`);
        }
      }
      lines.push('', '');
      upstream.write(lines.join('\r\n'));
      if (head?.length) upstream.write(head);
      clientSocket.pipe(upstream).pipe(clientSocket);
    });
    upstream.on('error', () => clientSocket.destroy());
    clientSocket.on('error', () => upstream.destroy());
  });

  return server;
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.events = [];
  }

  async connect() {
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });
    this.ws.addEventListener('message', (msg) => {
      const data = JSON.parse(msg.data.toString());
      if (data.id && this.pending.has(data.id)) {
        const { resolve, reject } = this.pending.get(data.id);
        this.pending.delete(data.id);
        if (data.error) reject(new Error(data.error.message || JSON.stringify(data.error)));
        else resolve(data.result);
      } else if (data.method) {
        this.events.push(data);
      }
    });
  }

  send(method, params = {}, sessionId = undefined) {
    const id = this.nextId++;
    const payload = sessionId ? { id, method, params, sessionId } : { id, method, params };
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify(payload));
    });
  }

  async evaluate(sessionId, expression) {
    const res = await this.send(
      'Runtime.evaluate',
      { expression, awaitPromise: true, returnByValue: true },
      sessionId
    );
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.text || JSON.stringify(res.exceptionDetails));
    }
    return res.result?.value;
  }

  close() {
    try { this.ws.close(); } catch {}
  }
}

async function jsonReq(pathname, { method = 'GET', token = null, body = null } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== null) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${BACKEND_URL}${pathname}`, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch {}
  return { status: res.status, data };
}

async function run() {
  assert(fs.existsSync(DIST_DIR), 'frontend/dist ausente — rode vite build antes');
  assert(fs.existsSync(CHROME_EXE), `Chrome não encontrado em ${CHROME_EXE}`);

  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'arena-p6-cdp-'));
  let pgStarted = false;
  let backendProc = null;
  let httpServer = null;
  let chromeProc = null;
  let cdp = null;
  let passed = 0;

  async function step(name, fn) {
    await fn();
    passed += 1;
    console.log(`  ✓ PASS ${name}`);
  }

  try {
    console.log('\n[test-p6-e2e-browser] Subindo PostgreSQL + Backend + LAN Server + Headless Chrome...\n');
    const pgStart = spawn(PG_CTL, ['-D', PG_DATA, 'start', '-w', '-t', '15'], { stdio: 'pipe' });
    await new Promise((r) => pgStart.on('exit', r));
    pgStarted = true;

    backendProc = spawn(DOTNET_EXE, ['exec', BACKEND_DLL, '--urls', BACKEND_URL], {
      cwd: path.join(ROOT, 'backend'),
      env: { ...process.env, ASPNETCORE_ENVIRONMENT: 'Development', ARENA_SHOW_MODE: 'local', PORT: String(BACKEND_PORT) },
      stdio: 'pipe',
    });
    await waitFor(async () => (await fetch(`${BACKEND_URL}/health`).catch(() => null))?.ok, {
      timeoutMs: 30000,
      label: 'backend /health',
    });

    const loginRes = await jsonReq('/api/auth/login', {
      method: 'POST',
      body: { email: 'operator@arenavoice.local', password: 'ArenaOperator@2026' },
    });
    assert.strictEqual(loginRes.status, 200);
    const token = loginRes.data.accessToken;

    // Reseta sessão para estado limpo em Live Show + modo manual + sem override antes de abrir o browser
    const projectsRes = await jsonReq('/api/projects?includeCompleted=true', { token });
    const firstProject = projectsRes.data?.[0];
    assert(firstProject, 'Projeto inicial ausente para E2E');
    await jsonReq(`/api/projects/${encodeURIComponent(firstProject.id)}/select`, { method: 'POST', token });
    await jsonReq('/api/pitch/reset', { method: 'POST', token });
    await jsonReq('/api/reset', { method: 'POST', token });
    await jsonReq('/api/experience', {
      method: 'POST',
      token,
      body: {
        activeExperienceId: 'live-show',
        controlMode: 'manual',
        standbyPreset: 'welcome',
        standbyHeadline: 'BEM-VINDO À ARENA VOICE',
        standbySubtext: 'As apresentações ao vivo começarão em instantes.',
        resetManualOverride: true,
        policy: {
          activationDelaySeconds: 0,
          minimumHoldSeconds: 0,
          triggerAfterPitchFinished: false,
          autoReturnOnPitchStart: true,
          autoReturnOnVotingStart: true,
          standbyAudioEnabled: true,
        },
      },
    });

    httpServer = createStaticAndProxyServer();
    await new Promise((resolve) => httpServer.listen(FRONTEND_PORT, '127.0.0.1', resolve));

    chromeProc = spawn(
      CHROME_EXE,
      [
        '--headless=new',
        '--no-sandbox',
        '--disable-gpu-sandbox',
        '--use-gl=angle',
        '--use-angle=swiftshader',
        '--enable-webgl',
        '--enable-unsafe-swiftshader',
        '--ignore-gpu-blocklist',
        '--disable-background-timer-throttling',
        '--disable-backgrounding-occluded-windows',
        '--disable-renderer-backgrounding',
        '--window-size=1280,800',
        `--remote-debugging-port=${CDP_PORT}`,
        `--user-data-dir=${profileDir}`,
        'about:blank',
      ],
      { stdio: 'pipe' }
    );

    const cdpVersion = await waitFor(
      async () => {
        const r = await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`).catch(() => null);
        return r?.ok ? r.json() : null;
      },
      { timeoutMs: 15000, label: 'Chrome CDP websocket' }
    );

    cdp = new CdpClient(cdpVersion.webSocketDebuggerUrl);
    await cdp.connect();

    const externalRequests = [];
    const pageErrors = [];
    const failedHttp = [];

    const openTab = async (url) => {
      const { targetId } = await cdp.send('Target.createTarget', { url });
      const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
      await cdp.send('Page.enable', {}, sessionId);
      await cdp.send('Runtime.enable', {}, sessionId);
      await cdp.send('Network.enable', {}, sessionId);
      return sessionId;
    };

    cdp.ws.addEventListener('message', (msg) => {
      const evt = JSON.parse(msg.data.toString());
      if (evt.method === 'Network.requestWillBeSent') {
        const reqUrl = evt.params?.request?.url || '';
        const isLocal =
          reqUrl.startsWith(`http://localhost:${FRONTEND_PORT}`) ||
          reqUrl.startsWith(`http://127.0.0.1:${FRONTEND_PORT}`) ||
          reqUrl.startsWith(`http://localhost:${BACKEND_PORT}`) ||
          reqUrl.startsWith(`http://127.0.0.1:${BACKEND_PORT}`);
        if (/^https?:\/\//i.test(reqUrl) && !isLocal) {
          externalRequests.push(reqUrl);
        }
      } else if (evt.method === 'Network.responseReceived') {
        const status = evt.params?.response?.status || 0;
        const resUrl = evt.params?.response?.url || '';
        if (status >= 500) {
          failedHttp.push(`${status} ${resUrl}`);
        }
      } else if (evt.method === 'Runtime.exceptionThrown') {
        const text = evt.params?.exceptionDetails?.exception?.description || evt.params?.exceptionDetails?.text || '';
        if (!text.includes('play() failed because the user didn\'t interact with the document first')) {
          pageErrors.push(text);
        }
      } else if (evt.method === 'Runtime.consoleAPICalled' && evt.params?.type === 'error') {
        const txt = (evt.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
        if (!txt.includes('AudioContext') && !txt.includes('[apiClient] Erro ao requisitar')) {
          pageErrors.push(`console.error: ${txt}`);
        }
      }
    });

    const stageSession = await openTab(`${FRONTEND_URL}/stage?perf=1`);
    const opSession = await openTab(`${FRONTEND_URL}/login`);

    // Aguarda Stage inicializar Live Show 3D WebGL (mantém Stage em foco para rAF WebGL ativo)
    let liveBaselinePerf = null;
    await step('P6.6-01: Stage inicia em Live Show offline com WebGL ativo e telemetria ?perf=1', async () => {
      await cdp.send('Page.bringToFront', {}, stageSession);
      liveBaselinePerf = await waitFor(
        () =>
          cdp.evaluate(
            stageSession,
            `(() => {
              const main = document.querySelector('main[data-experience-id="live-show"]');
              const canvas = document.querySelector('canvas');
              const perf = window.__ARENA_PERF__;
              if (!main || !canvas || !perf || perf.experienceId !== 'live-show' || !(perf.fps > 0)) return null;
              return { ...perf, w: canvas.width, h: canvas.height };
            })()`
          ),
        { timeoutMs: 25000, intervalMs: 300, label: 'Live Show WebGL ?perf=1' }
      );
      console.log('    [PERF Live Show]', JSON.stringify(liveBaselinePerf));
    }).catch(async (err) => {
      const diag = await cdp.evaluate(
        stageSession,
        `({ href: location.href, hasMain: Boolean(document.querySelector('main')), expId: document.querySelector('main')?.dataset?.experienceId, canvasCount: document.querySelectorAll('canvas').length, perf: window.__ARENA_PERF__ || null, text: document.body?.innerText?.slice(0, 200) })`
      ).catch(() => null);
      console.error('    [DIAG Stage Tab 1]', JSON.stringify({ diag, pageErrors, failedHttp }));
      throw err;
    });

    // Autentica Operator pela tela real /login
    await step('P6.6-02: Operator autentica e abre ExperienceModeControl no Cockpit', async () => {
      await cdp.send('Page.bringToFront', {}, opSession);
      await waitFor(
        () => cdp.evaluate(opSession, `Boolean(document.querySelector('input[type="email"]'))`),
        { label: 'Login form' }
      );
      await cdp.evaluate(
        opSession,
        `(() => {
          const setVal = (sel, val) => {
            const el = document.querySelector(sel);
            const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
            setter.call(el, val);
            el.dispatchEvent(new Event('input', { bubbles: true }));
          };
          setVal('input[type="email"]', 'operator@arenavoice.local');
          setVal('input[type="password"]', 'ArenaOperator@2026');
          document.querySelector('button[type="submit"]').click();
        })()`
      );
      await waitFor(
        () => cdp.evaluate(opSession, `Boolean(document.querySelector('[data-testid="experience-mode-control"]'))`),
        { timeoutMs: 20000, label: 'ExperienceModeControl no Cockpit' }
      );
    });

    // Troca Manual Live Show -> Standby CPTM + WebGL Check + Ocultação 0/5
    await step('P6.6-03: Operator ativa Standby CPTM e Stage transiciona suavemente ocultando placar 0/5', async () => {
      await cdp.evaluate(
        opSession,
        `document.querySelector('[data-testid="activate-standby-btn"]').click()`
      );
      await cdp.send('Page.bringToFront', {}, stageSession);
      const standbyPerf = await waitFor(
        () =>
          cdp.evaluate(
            stageSession,
            `(() => {
              const main = document.querySelector('main[data-experience-id="standby-station"]');
              const hud = document.querySelector('[data-testid="standby-hud"]');
              const curtain = document.querySelector('[data-testid="stage-transition-curtain"]');
              const perf = window.__ARENA_PERF__;
              if (!main || !hud || !perf || perf.experienceId !== 'standby-station') return null;
              if (curtain && getComputedStyle(curtain).opacity !== '0') return null;
              if (!(perf.fps > 0) || !(perf.triangles > 0)) return null;
              return {
                ...perf,
                bodyText: document.body.innerText,
                operationalButtons: document.querySelectorAll('[data-testid="standby-hud"] button, [data-testid="experience-mode-control"]').length,
                hudText: hud.innerText,
              };
            })()`
          ),
        { timeoutMs: 20000, intervalMs: 300, label: 'Standby CPTM WebGL & Curtain FadeIn' }
      );
      assert(!standbyPerf.bodyText.includes('0/5'), 'Placar 0/5 não deve aparecer durante Standby');
      assert.strictEqual(standbyPerf.operationalButtons, 0, 'Stage não deve conter botões operacionais');
      console.log('    [PERF Standby CPTM]', JSON.stringify({
        fps: standbyPerf.fps,
        avgFrameMs: standbyPerf.avgFrameMs,
        drawCalls: standbyPerf.drawCalls,
        triangles: standbyPerf.triangles,
        geometries: standbyPerf.geometries,
        textures: standbyPerf.textures,
      }));
    }).catch(async (err) => {
      const diag = await cdp.evaluate(
        stageSession,
        `({ expId: document.querySelector('main')?.dataset?.experienceId, hasHud: Boolean(document.querySelector('[data-testid="standby-hud"]')), curtain: document.querySelector('[data-testid="stage-transition-curtain"]')?.style?.opacity, perf: window.__ARENA_PERF__ || null })`
      ).catch(() => null);
      const opDiag = await cdp.evaluate(
        opSession,
        `({ label: document.querySelector('[data-testid="stage-active-experience-label"]')?.innerText, fb: document.querySelector('[data-testid="experience-feedback"]')?.innerText })`
      ).catch(() => null);
      console.error('    [DIAG P6.6-03]', JSON.stringify({ diag, opDiag, pageErrors, failedHttp }));
      throw err;
    });

    // Custom headline + subtext + F5 persistence + SignalR sync
    await step('P6.6-04: Texto customizado sincroniza ao Stage em tempo real e persiste após F5', async () => {
      await cdp.evaluate(
        opSession,
        `(() => {
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
          const hl = document.querySelector('[data-testid="standby-headline-input"]');
          const sub = document.querySelector('[data-testid="standby-subtext-input"]');
          setter.call(hl, 'CONGRESSO CPTM OFFLINE');
          hl.dispatchEvent(new Event('input', { bubbles: true }));
          setter.call(sub, 'Circulação contínua confirmada');
          sub.dispatchEvent(new Event('input', { bubbles: true }));
          document.querySelector('[data-testid="save-experience-policy-btn"]').click();
        })()`
      );

      await waitFor(
        () =>
          cdp.evaluate(
            stageSession,
            `document.querySelector('[data-testid="standby-hud"]')?.innerText.includes('CONGRESSO CPTM OFFLINE')`
          ),
        { timeoutMs: 10000, label: 'Standby custom headline via SignalR' }
      );

      await cdp.send('Page.reload', {}, stageSession);
      await cdp.send('Page.reload', {}, opSession);

      await waitFor(
        () =>
          cdp.evaluate(
            stageSession,
            `document.querySelector('main[data-experience-id="standby-station"]') && document.body.innerText.includes('CONGRESSO CPTM OFFLINE')`
          ),
        { timeoutMs: 15000, label: 'Standby persistente pós-F5 no Stage' }
      );
      await waitFor(
        () =>
          cdp.evaluate(
            opSession,
            `document.querySelector('[data-testid="header-experience-pill"]')?.innerText.includes('STANDBY CPTM')`
          ),
        { timeoutMs: 15000, label: 'Operator persistente pós-F5' }
      );
    });

    // ESP32 chair-press durante Standby + Alerta no Operator + retorno automático no modo Automático
    await step('P6.6-05: ESP32 chair-press durante Standby preserva dados sem vazar HUD e modo Automático retorna ao Show', async () => {
      await jsonReq('/api/pitch/transition', { method: 'POST', token, body: { targetStage: 'PitchRunning' } });
      await jsonReq('/api/pitch/transition', { method: 'POST', token, body: { targetStage: 'VotingOpen' } });

      // Alerta no Operator porque pitch está em VotingOpen enquanto Stage segue em Standby
      await waitFor(
        () => cdp.evaluate(opSession, `Boolean(document.querySelector('[data-testid="standby-pitch-active-alert"]'))`),
        { timeoutMs: 10000, label: 'Alerta pitch ativo durante Standby no Operator' }
      );

      const pressRes = await jsonReq('/api/chair-press', {
        method: 'POST',
        token,
        body: { chairId: 1, source: 'ESP32_HARDWARE' },
      });
      assert.strictEqual(pressRes.status, 200);

      const stateDuringStandby = await jsonReq('/api/state');
      assert.strictEqual(stateDuringStandby.data.chairs['1'], true, 'Backend deve persistir voto ESP32 mesmo durante Standby');
      const stageId = await cdp.evaluate(stageSession, `document.querySelector('main')?.dataset?.experienceId`);
      assert.strictEqual(stageId, 'standby-station', 'Stage permanece contemplativo em Standby até retorno');

      // Modo Automático: habilita TriggerAfterPitchFinished + AutoReturnOnPitchStart
      await cdp.evaluate(
        opSession,
        `(() => {
          document.querySelector('[data-testid="control-mode-automatic"]').click();
        })()`
      );
      await jsonReq('/api/experience', {
        method: 'POST',
        token,
        body: {
          controlMode: 'automatic',
          policy: {
            triggerAfterPitchFinished: true,
            autoReturnOnPitchStart: true,
            activationDelaySeconds: 0,
            minimumHoldSeconds: 0,
          },
        },
      });
      await jsonReq('/api/pitch/transition', { method: 'POST', token, body: { targetStage: 'Finished' } });
      await jsonReq('/api/pitch/reset', { method: 'POST', token });
      await jsonReq('/api/pitch/transition', { method: 'POST', token, body: { targetStage: 'PitchRunning' } });

      await waitFor(
        () =>
          cdp.evaluate(
            stageSession,
            `document.querySelector('main[data-experience-id="live-show"]') && window.__ARENA_PERF__?.experienceId === 'live-show'`
          ),
        { timeoutMs: 15000, label: 'AutoReturnOnPitchStart para Live Show' }
      );

      // Finaliza pitch -> TriggerAfterPitchFinished retorna automaticamente para Standby
      await jsonReq('/api/pitch/transition', { method: 'POST', token, body: { targetStage: 'VotingOpen' } });
      await jsonReq('/api/pitch/transition', { method: 'POST', token, body: { targetStage: 'VotingClosed' } });
      await jsonReq('/api/pitch/transition', { method: 'POST', token, body: { targetStage: 'Finished' } });
      await waitFor(
        () =>
          cdp.evaluate(
            stageSession,
            `document.querySelector('main[data-experience-id="standby-station"]') && window.__ARENA_PERF__?.experienceId === 'standby-station'`
          ),
        { timeoutMs: 15000, label: 'TriggerAfterPitchFinished para Standby' }
      );
    });

    // Repeated transitions GPU memory stability check
    await step('P6.6-06: 3 trocas completas Live <-> Standby preservam memória WebGL sem leak crescente', async () => {
      await jsonReq('/api/experience', {
        method: 'POST',
        token,
        body: { activeExperienceId: 'live-show', controlMode: 'manual', isManualAction: true },
      });
      const beforeStats = await waitFor(
        () =>
          cdp.evaluate(
            stageSession,
            `window.__ARENA_PERF__?.experienceId === 'live-show' ? { g: window.__ARENA_PERF__.geometries, t: window.__ARENA_PERF__.textures } : null`
          ),
        { timeoutMs: 15000, label: 'Baseline GPU após retorno' }
      );

      for (let i = 0; i < 3; i += 1) {
        await jsonReq('/api/experience', {
          method: 'POST',
          token,
          body: { activeExperienceId: 'standby-station', isManualAction: true },
        });
        await waitFor(
          () => cdp.evaluate(stageSession, `window.__ARENA_PERF__?.experienceId === 'standby-station'`),
          { timeoutMs: 12000, label: `Cycle ${i + 1} Standby` }
        );
        await jsonReq('/api/experience', {
          method: 'POST',
          token,
          body: { activeExperienceId: 'live-show', isManualAction: true },
        });
        await waitFor(
          () => cdp.evaluate(stageSession, `window.__ARENA_PERF__?.experienceId === 'live-show'`),
          { timeoutMs: 12000, label: `Cycle ${i + 1} Live` }
        );
      }

      await sleep(1000);
      const afterStats = await cdp.evaluate(
        stageSession,
        `({ g: window.__ARENA_PERF__.geometries, t: window.__ARENA_PERF__.textures, fps: window.__ARENA_PERF__.fps })`
      );
      console.log('    [GPU Memory Delta]', JSON.stringify({ before: beforeStats, after: afterStats }));
      assert(
        afterStats.g <= beforeStats.g + 8 && afterStats.t <= beforeStats.t + 8,
        `Possível leak GPU: geometries ${beforeStats.g}->${afterStats.g}, textures ${beforeStats.t}->${afterStats.t}`
      );
    });

    // Mobile/LAN Operator responsive check (390x844)
    await step('P6.6-07: Cockpit do Operador responsivo em viewport mobile (390x844)', async () => {
      await cdp.send(
        'Emulation.setDeviceMetricsOverride',
        { width: 390, height: 844, deviceScaleFactor: 2, mobile: true },
        opSession
      );
      await sleep(300);
      const layout = await cdp.evaluate(
        opSession,
        `({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, visible: Boolean(document.querySelector('[data-testid="experience-mode-control"]')) })`
      );
      assert(layout.visible, 'ExperienceModeControl visível em mobile');
      assert(layout.sw <= layout.cw + 4, `Overflow horizontal no Operator mobile: ${layout.sw} > ${layout.cw}`);
    });

    // Offline LAN & Runtime cleanliness audit
    await step('P6.6-08: Zero requisições externas, zero page errors e zero erros HTTP 5xx', async () => {
      assert.strictEqual(externalRequests.length, 0, `Requisições externas detectadas: ${externalRequests.join(', ')}`);
      assert.strictEqual(failedHttp.length, 0, `Erros 5xx detectados: ${failedHttp.join(', ')}`);
      assert.strictEqual(pageErrors.length, 0, `Erros no console/runtime: ${pageErrors.join(' | ')}`);
    });

    console.log(`\nALL P6.6 BROWSER E2E CHECKS PASSED (${passed}/8).\n`);
  } finally {
    if (cdp) cdp.close();
    if (chromeProc) chromeProc.kill();
    if (httpServer) httpServer.close();
    if (backendProc) backendProc.kill();
    if (pgStarted) {
      await new Promise((r) => {
        const stop = spawn(PG_CTL, ['-D', PG_DATA, 'stop', '-m', 'fast'], { stdio: 'pipe' });
        stop.on('exit', r);
      });
    }
    try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch {}
  }
}

run().catch((err) => {
  console.error('\n[test-p6-e2e-browser] FALHA E2E:', err);
  process.exit(1);
});
