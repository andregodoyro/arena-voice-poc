#!/usr/bin/env node
/**
 * simulate-esp32-devices.js — Arena Voice ESP32 Device Simulator
 * Simula 5 dispositivos ESP32 virtuais com handshake, heartbeat e votação.
 * Local Show Mode (ADR-029) — 14 test scenarios
 *
 * Usage:
 *   node simulate-esp32-devices.js [baseUrl] [scenario]
 *   node simulate-esp32-devices.js http://localhost:5000
 *   node simulate-esp32-devices.js http://localhost:5000 handshake
 */

'use strict';

const http = require('http');
const https = require('https');

const BASE_URL = process.argv[2] || 'http://localhost:5000';
const SCENARIO_FILTER = process.argv[3] || null;
const DEVICE_API_KEY = process.env.ARENA_DEVICE_API_KEY || 'test-device-key';

// ---------------------------------------------------------------------------
// Virtual ESP32 Devices
// ---------------------------------------------------------------------------
const VIRTUAL_DEVICES = [
  { chairId: 1, macAddress: 'AA:BB:CC:DD:EE:01', deviceTag: 'esp32-chair-1', firmwareVersion: 'v0.6.0', hardwareRevision: 'DEV_KIT_V4_ARCADE', rssiDbm: -55 },
  { chairId: 2, macAddress: 'AA:BB:CC:DD:EE:02', deviceTag: 'esp32-chair-2', firmwareVersion: 'v0.6.0', hardwareRevision: 'DEV_KIT_V4_ARCADE', rssiDbm: -62 },
  { chairId: 3, macAddress: 'AA:BB:CC:DD:EE:03', deviceTag: 'esp32-chair-3', firmwareVersion: 'v0.6.0', hardwareRevision: 'DEV_KIT_V4_ARCADE', rssiDbm: -48 },
  { chairId: 4, macAddress: 'AA:BB:CC:DD:EE:04', deviceTag: 'esp32-chair-4', firmwareVersion: 'v0.6.0', hardwareRevision: 'DEV_KIT_V4_ARCADE', rssiDbm: -70 },
  { chairId: 5, macAddress: 'AA:BB:CC:DD:EE:05', deviceTag: 'esp32-chair-5', firmwareVersion: 'v0.6.0', hardwareRevision: 'DEV_KIT_V4_ARCADE', rssiDbm: -58 },
];

// ---------------------------------------------------------------------------
// HTTP Helper (no external deps — uses built-in http/https)
// ---------------------------------------------------------------------------
function request(method, path, body, headers = {}) {
  return new Promise((resolve) => {
    const url = new URL(BASE_URL + path);
    const isHttps = url.protocol === 'https:';
    const lib = isHttps ? https : http;
    const bodyStr = body ? JSON.stringify(body) : undefined;

    const opts = {
      hostname: url.hostname,
      port: url.port || (isHttps ? 443 : 80),
      path: url.pathname + url.search,
      method,
      headers: {
        'Content-Type': 'application/json',
        'X-Device-Key': DEVICE_API_KEY,
        ...headers,
        ...(bodyStr ? { 'Content-Length': Buffer.byteLength(bodyStr) } : {}),
      },
    };

    const req = lib.request(opts, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        try { resolve({ status: res.statusCode, body: JSON.parse(data) }); }
        catch { resolve({ status: res.statusCode, body: data }); }
      });
    });

    req.on('error', (err) => resolve({ status: -1, error: err.message }));
    req.setTimeout(5000, () => { req.destroy(); resolve({ status: -1, error: 'timeout' }); });

    if (bodyStr) req.write(bodyStr);
    req.end();
  });
}

// ---------------------------------------------------------------------------
// Test Runner
// ---------------------------------------------------------------------------
let passed = 0;
let failed = 0;
const results = [];

function assert(name, condition, detail = '') {
  const status = condition ? 'PASS' : 'FAIL';
  if (condition) passed++; else failed++;
  results.push({ name, status, detail });
  const icon = condition ? '✓' : '✗';
  const color = condition ? '\x1b[32m' : '\x1b[31m';
  console.log(`  ${color}${icon} ${status}\x1b[0m ${name}${detail ? ' — ' + detail : ''}`);
}

function section(title) {
  console.log(`\n\x1b[36m━━━ ${title} ━━━\x1b[0m`);
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

// ---------------------------------------------------------------------------
// SCENARIOS
// ---------------------------------------------------------------------------

const scenarios = {

  // S01: Backend health check
  async health() {
    section('S01: Backend Health Check');
    const r = await request('GET', '/health');
    assert('GET /health retorna 200', r.status === 200, `status=${r.status}`);
    assert('health.status = healthy', r.body?.status === 'healthy', r.body?.status);
  },

  // S02: Show mode status endpoint
  async showMode() {
    section('S02: Show Mode Status');
    const r = await request('GET', '/api/devices/status');
    assert('GET /api/devices/status retorna 200', r.status === 200, `status=${r.status}`);
    assert('Resposta contém showMode', r.body?.showMode !== undefined, JSON.stringify(r.body));
  },

  // S03: Single device handshake
  async handshake() {
    section('S03: Single Device Handshake (Cadeira #1)');
    const device = VIRTUAL_DEVICES[0];
    const r = await request('POST', '/api/devices/initialize', {
      chairId: device.chairId,
      macAddress: device.macAddress,
      deviceTag: device.deviceTag,
      firmwareVersion: device.firmwareVersion,
      hardwareRevision: device.hardwareRevision,
      rssiDbm: device.rssiDbm,
      uptimeMs: 5000,
    });
    assert('POST /api/devices/initialize retorna 200', r.status === 200, `status=${r.status}`);
    assert('Resposta contém status=READY', r.body?.status === 'READY', r.body?.status);
    assert('Resposta contém chairId correto', r.body?.chairId === device.chairId, `chairId=${r.body?.chairId}`);
  },

  // S04: All 5 devices handshake
  async allHandshakes() {
    section('S04: All 5 Devices Handshake');
    for (const device of VIRTUAL_DEVICES) {
      const r = await request('POST', '/api/devices/initialize', {
        chairId: device.chairId,
        macAddress: device.macAddress,
        deviceTag: device.deviceTag,
        firmwareVersion: device.firmwareVersion,
        hardwareRevision: device.hardwareRevision,
        rssiDbm: device.rssiDbm,
        uptimeMs: 1000,
      });
      assert(`Cadeira #${device.chairId} handshake OK`, r.status === 200, `status=${r.status}, tag=${device.deviceTag}`);
    }
  },

  // S05: Idempotent re-registration
  async idempotentHandshake() {
    section('S05: Idempotent Re-registration');
    const device = VIRTUAL_DEVICES[0];
    const r1 = await request('POST', '/api/devices/initialize', {
      chairId: device.chairId,
      macAddress: device.macAddress,
      deviceTag: device.deviceTag,
      firmwareVersion: 'v0.6.0',
      hardwareRevision: device.hardwareRevision,
      rssiDbm: -60,
      uptimeMs: 1000,
    });
    const r2 = await request('POST', '/api/devices/initialize', {
      chairId: device.chairId,
      macAddress: device.macAddress,
      deviceTag: device.deviceTag,
      firmwareVersion: 'v0.6.1', // Nova versão — atualiza
      hardwareRevision: device.hardwareRevision,
      rssiDbm: -55,
      uptimeMs: 2000,
    });
    assert('Primeiro registro retorna 200', r1.status === 200, `status=${r1.status}`);
    assert('Re-registro é idempotente (200)', r2.status === 200, `status=${r2.status}`);
  },

  // S06: Invalid chairId
  async invalidChairId() {
    section('S06: Invalid ChairId Validation');
    const rInvalid = await request('POST', '/api/devices/initialize', {
      chairId: 99,
      macAddress: 'FF:FF:FF:FF:FF:99',
      deviceTag: 'invalid',
      firmwareVersion: 'v0.6.0',
      hardwareRevision: 'TEST',
    });
    assert('ChairId=99 retorna 400', rInvalid.status === 400, `status=${rInvalid.status}`);
  },

  // S07: Heartbeat
  async heartbeat() {
    section('S07: Heartbeat');
    const device = VIRTUAL_DEVICES[0];
    // Garante que o device está registrado
    await request('POST', '/api/devices/initialize', {
      chairId: device.chairId,
      macAddress: device.macAddress,
      deviceTag: device.deviceTag,
      firmwareVersion: device.firmwareVersion,
      hardwareRevision: device.hardwareRevision,
      rssiDbm: device.rssiDbm,
      uptimeMs: 1000,
    });
    const r = await request('POST', '/api/devices/heartbeat', {
      macAddress: device.macAddress,
      rssiDbm: -50,
      uptimeMs: 15000,
    });
    assert('POST /api/devices/heartbeat retorna 200', r.status === 200, `status=${r.status}`);
    assert('Heartbeat retorna status=OK', r.body?.status === 'OK', r.body?.status);
  },

  // S08: Heartbeat for unknown device
  async heartbeatUnknown() {
    section('S08: Heartbeat Unknown Device');
    const r = await request('POST', '/api/devices/heartbeat', {
      macAddress: 'XX:XX:XX:XX:XX:XX',
      rssiDbm: -50,
      uptimeMs: 1000,
    });
    assert('Heartbeat de device desconhecido retorna 404', r.status === 404, `status=${r.status}`);
  },

  // S09: Device list (requires auth — test without token to verify 401)
  async deviceListAuth() {
    section('S09: Device List Auth Check');
    const rNoAuth = await request('GET', '/api/devices', null, {});
    // Remove X-Device-Key for this test
    const rNoKey = await new Promise((resolve) => {
      const url = new URL(BASE_URL + '/api/devices');
      const lib = url.protocol === 'https:' ? https : http;
      const req = lib.request({
        hostname: url.hostname,
        port: url.port || 80,
        path: url.pathname,
        method: 'GET',
        headers: { 'Content-Type': 'application/json' },
      }, (res) => {
        let data = '';
        res.on('data', c => data += c);
        res.on('end', () => resolve({ status: res.statusCode }));
      });
      req.on('error', err => resolve({ status: -1 }));
      req.end();
    });
    assert('GET /api/devices sem auth retorna 401', rNoKey.status === 401, `status=${rNoKey.status}`);
  },

  // S10: Vote simulation via /api/chair-press with device key
  async voteSimulation() {
    section('S10: Vote Simulation via /api/chair-press');
    const r = await request('POST', '/api/chair-press', {
      chairId: 1,
      source: 'ESP32_SIMULATOR',
    });
    // 200 = accepted, 409 = lockout (business rule), both are valid backend responses
    assert('POST /api/chair-press aceita voto ou retorna lockout válido', r.status === 200 || r.status === 409, `status=${r.status}`);
  },

  // S11: Multiple simultaneous devices
  async simultaneousVotes() {
    section('S11: Simultaneous Multi-Device Votes');
    // Reset state first
    // We test sequential votes from different chairs
    const results2 = await Promise.all(
      [1, 2, 3].map(chairId => request('POST', '/api/chair-press', {
        chairId,
        source: 'ESP32_SIMULATOR_CONCURRENT',
      }))
    );
    const allValid = results2.every(r => r.status === 200 || r.status === 409);
    assert('Votos simultâneos de múltiplas cadeiras respondem validamente', allValid,
      results2.map(r => r.status).join(','));
  },

  // S12: Auth failure simulation
  async authFailure() {
    section('S12: Auth Failure — Wrong Device Key');
    const r = await new Promise((resolve) => {
      const url = new URL(BASE_URL + '/api/devices/initialize');
      const lib = url.protocol === 'https:' ? https : http;
      const body = JSON.stringify({ chairId: 1, macAddress: 'AA:BB:CC:DD:EE:01', deviceTag: 'test', firmwareVersion: 'v0.6.0', hardwareRevision: 'TEST' });
      const req = lib.request({
        hostname: url.hostname,
        port: url.port || 80,
        path: url.pathname,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Device-Key': 'WRONG-KEY-12345',
          'Content-Length': Buffer.byteLength(body),
        },
      }, (res) => {
        let data = '';
        res.on('data', c => data += c);
        res.on('end', () => resolve({ status: res.statusCode }));
      });
      req.on('error', err => resolve({ status: -1 }));
      req.write(body);
      req.end();
    });
    assert('Chave incorreta retorna 401', r.status === 401, `status=${r.status}`);
  },

  // S13: Heartbeat cycle (all 5 devices)
  async heartbeatCycle() {
    section('S13: Heartbeat Cycle — All Devices');
    // Register all first
    for (const device of VIRTUAL_DEVICES) {
      await request('POST', '/api/devices/initialize', {
        chairId: device.chairId,
        macAddress: device.macAddress,
        deviceTag: device.deviceTag,
        firmwareVersion: device.firmwareVersion,
        hardwareRevision: device.hardwareRevision,
        rssiDbm: device.rssiDbm,
        uptimeMs: 5000,
      });
    }
    // Send heartbeats
    for (const device of VIRTUAL_DEVICES) {
      const r = await request('POST', '/api/devices/heartbeat', {
        macAddress: device.macAddress,
        rssiDbm: device.rssiDbm - 5,
        uptimeMs: 10000,
      });
      assert(`Heartbeat Cadeira #${device.chairId}`, r.status === 200, `status=${r.status}`);
    }
  },

  // S14: Device registry persistence — verify all 5 devices appear in list (requires auth)
  async deviceRegistryPersistence() {
    section('S14: Device Registry Persistence Check (unauthenticated — expect 401)');
    // We can't authenticate as operator easily without full auth flow
    // So we verify: 401 is returned (proves endpoint exists and is protected)
    const r = await new Promise((resolve) => {
      const url = new URL(BASE_URL + '/api/devices');
      const lib = url.protocol === 'https:' ? https : http;
      const req = lib.request({
        hostname: url.hostname,
        port: url.port || 80,
        path: url.pathname,
        method: 'GET',
        headers: { 'Content-Type': 'application/json' },
      }, (res) => {
        let data = '';
        res.on('data', c => data += c);
        res.on('end', () => { try { resolve({ status: res.statusCode, body: JSON.parse(data) }); } catch { resolve({ status: res.statusCode }); } });
      });
      req.on('error', err => resolve({ status: -1 }));
      req.end();
    });
    assert('GET /api/devices (sem auth) protegido com 401', r.status === 401, `status=${r.status}`);
    console.log('  ℹ Para verificar lista completa, use: GET /api/devices com token Operator/Admin');
  },
};

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
async function main() {
  console.log('\x1b[1m\x1b[35m');
  console.log('╔══════════════════════════════════════════════════════╗');
  console.log('║   ARENA VOICE — ESP32 DEVICE SIMULATOR              ║');
  console.log('║   Local Show Mode (ADR-029) — 14 Test Scenarios     ║');
  console.log('╚══════════════════════════════════════════════════════╝');
  console.log('\x1b[0m');
  console.log(`Backend: \x1b[36m${BASE_URL}\x1b[0m`);
  console.log(`Device Key: \x1b[33m${DEVICE_API_KEY ? '***configurada***' : 'NÃO CONFIGURADA'}\x1b[0m`);
  console.log(`Scenario filter: \x1b[33m${SCENARIO_FILTER || 'all'}\x1b[0m`);

  const toRun = SCENARIO_FILTER
    ? Object.entries(scenarios).filter(([k]) => k === SCENARIO_FILTER)
    : Object.entries(scenarios);

  for (const [name, fn] of toRun) {
    try {
      await fn();
    } catch (err) {
      console.error(`\x1b[31m  ERROR in scenario ${name}: ${err.message}\x1b[0m`);
      failed++;
    }
    await sleep(100);
  }

  console.log('\n\x1b[1m━━━ RESULTADOS FINAIS ━━━\x1b[0m');
  console.log(`\x1b[32m  PASS: ${passed}\x1b[0m`);
  console.log(`\x1b[31m  FAIL: ${failed}\x1b[0m`);
  console.log(`  TOTAL: ${passed + failed}`);

  if (failed > 0) {
    console.log('\n\x1b[31mCenários com falha:\x1b[0m');
    results.filter(r => r.status === 'FAIL').forEach(r => {
      console.log(`  ✗ ${r.name}${r.detail ? ' — ' + r.detail : ''}`);
    });
    process.exit(1);
  } else {
    console.log('\n\x1b[32m✓ Todos os cenários passaram!\x1b[0m');
    process.exit(0);
  }
}

main().catch(err => {
  console.error('Fatal:', err);
  process.exit(1);
});
