'use strict';
/**
 * test-local-mode-integration.cjs — Local Show Mode Integration Tests
 * Tests: show mode detection, LAN CORS, device lifecycle, offline detection concept
 */

const http = require('http');
const https = require('https');

const BASE_URL = process.env.BACKEND_URL || 'http://localhost:5000';
const DEVICE_KEY = process.env.ARENA_DEVICE_API_KEY || 'test-device-key';

let passed = 0, failed = 0;

function req(method, path, body, extraHeaders = {}) {
  return new Promise((resolve) => {
    const url = new URL(BASE_URL + path);
    const lib = url.protocol === 'https:' ? https : http;
    const bodyStr = body ? JSON.stringify(body) : undefined;
    const opts = {
      hostname: url.hostname, port: url.port || (url.protocol === 'https:' ? 443 : 80),
      path: url.pathname + url.search, method,
      headers: { 'Content-Type': 'application/json', 'X-Device-Key': DEVICE_KEY, ...extraHeaders,
        ...(bodyStr ? { 'Content-Length': Buffer.byteLength(bodyStr) } : {}) },
    };
    const r = lib.request(opts, (res) => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => { try { resolve({ status: res.statusCode, body: JSON.parse(data), headers: res.headers }); } catch { resolve({ status: res.statusCode, body: data, headers: res.headers }); } });
    });
    r.on('error', err => resolve({ status: -1, error: err.message }));
    r.setTimeout(5000, () => { r.destroy(); resolve({ status: -1, error: 'timeout' }); });
    if (bodyStr) r.write(bodyStr);
    r.end();
  });
}

function test(name, condition, detail = '') {
  if (condition) { passed++; console.log(`  \x1b[32m✓ PASS\x1b[0m ${name}`); }
  else { failed++; console.log(`  \x1b[31m✗ FAIL\x1b[0m ${name}${detail ? ' — ' + detail : ''}`); }
}

async function main() {
  console.log('\n[test-local-mode-integration] Iniciando testes...\n');

  // L01: Backend reachable
  const h = await req('GET', '/health');
  test('L01: Backend acessível', h.status === 200, `status=${h.status}`);
  test('L02: Health retorna environment', h.body?.environment !== undefined, h.body?.environment);

  // L03: Show mode endpoint
  const sm = await req('GET', '/api/devices/status');
  test('L03: /api/devices/status acessível', sm.status === 200, `status=${sm.status}`);
  test('L04: showMode presente na resposta', sm.body?.showMode !== undefined, JSON.stringify(sm.body));

  // L05: CORS header present
  const corsRes = await new Promise((resolve) => {
    const url = new URL(BASE_URL + '/health');
    const lib = url.protocol === 'https:' ? https : http;
    const r = lib.request({
      hostname: url.hostname, port: url.port || 80,
      path: url.pathname, method: 'OPTIONS',
      headers: { 'Origin': 'http://192.168.1.100:5173', 'Access-Control-Request-Method': 'GET' },
    }, (res) => { let d = ''; res.on('data', c => d += c); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers })); });
    r.on('error', err => resolve({ status: -1 }));
    r.end();
  });
  // We just verify the endpoint is reachable — CORS in local mode depends on ARENA_SHOW_MODE=local
  test('L05: Backend responde a OPTIONS request', corsRes.status !== -1, `status=${corsRes.status}`);

  // L06: Full device lifecycle
  const mac = 'BB:CC:DD:EE:FF:01';
  const initR = await req('POST', '/api/devices/initialize', {
    chairId: 2, macAddress: mac, deviceTag: 'integration-test-chair-2',
    firmwareVersion: 'v0.6.0', hardwareRevision: 'INTEGRATION_TEST',
    rssiDbm: -60, uptimeMs: 3000,
  });
  test('L06: Device init (chairId=2)', initR.status === 200, `status=${initR.status}`);

  const hbR = await req('POST', '/api/devices/heartbeat', {
    macAddress: mac, rssiDbm: -58, uptimeMs: 13000,
  });
  test('L07: Device heartbeat após init', hbR.status === 200, `status=${hbR.status}`);

  // L08: Multiple devices concurrent init
  const concurrent = await Promise.all([3,4,5].map(id => req('POST', '/api/devices/initialize', {
    chairId: id, macAddress: `BB:CC:DD:EE:FF:0${id}`,
    deviceTag: `integration-chair-${id}`, firmwareVersion: 'v0.6.0', hardwareRevision: 'INTEGRATION_TEST',
    rssiDbm: -65, uptimeMs: 2000,
  })));
  test('L08: Init concorrente (cadeiras 3,4,5)', concurrent.every(r => r.status === 200), concurrent.map(r => r.status).join(','));

  // L09: Vote after registration
  const voteR = await req('POST', '/api/chair-press', { chairId: 2, source: 'INTEGRATION_TEST' });
  test('L09: Voto após registro aceito (200 ou 409)', voteR.status === 200 || voteR.status === 409, `status=${voteR.status}`);

  // L10: State endpoint still works
  const stateR = await req('GET', '/api/state');
  test('L10: GET /api/state ainda funcional', stateR.status === 200, `status=${stateR.status}`);

  console.log(`\n[test-local-mode-integration] PASS: ${passed} | FAIL: ${failed} | TOTAL: ${passed + failed}`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch(err => { console.error(err); process.exit(1); });
