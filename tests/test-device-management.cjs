'use strict';
/**
 * test-device-management.cjs — Device Registry API Unit Tests
 * Tests: initialization, heartbeat, auth, validation, idempotency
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
      hostname: url.hostname,
      port: url.port || (url.protocol === 'https:' ? 443 : 80),
      path: url.pathname + url.search,
      method,
      headers: {
        'Content-Type': 'application/json',
        'X-Device-Key': DEVICE_KEY,
        ...extraHeaders,
        ...(bodyStr ? { 'Content-Length': Buffer.byteLength(bodyStr) } : {}),
      },
    };
    const r = lib.request(opts, (res) => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => {
        try { resolve({ status: res.statusCode, body: JSON.parse(data) }); }
        catch { resolve({ status: res.statusCode, body: data }); }
      });
    });
    r.on('error', err => resolve({ status: -1, error: err.message }));
    r.setTimeout(5000, () => { r.destroy(); resolve({ status: -1, error: 'timeout' }); });
    if (bodyStr) r.write(bodyStr);
    r.end();
  });
}

function test(name, condition, detail = '') {
  if (condition) {
    passed++;
    console.log(`  \x1b[32m✓ PASS\x1b[0m ${name}`);
  } else {
    failed++;
    console.log(`  \x1b[31m✗ FAIL\x1b[0m ${name}${detail ? ' — ' + detail : ''}`);
  }
}

async function main() {
  console.log('\n[test-device-management] Iniciando testes...\n');

  // T01: Health
  const health = await req('GET', '/health');
  test('T01: Backend acessível', health.status === 200, `status=${health.status}`);

  // T02: Device init
  const init = await req('POST', '/api/devices/initialize', {
    chairId: 1, macAddress: 'AA:BB:CC:DD:EE:01',
    deviceTag: 'test-chair-1', firmwareVersion: 'v0.6.0',
    hardwareRevision: 'TEST', rssiDbm: -50, uptimeMs: 1000,
  });
  test('T02: Inicialização retorna 200', init.status === 200, `status=${init.status}`);
  test('T03: Resposta contém status=READY', init.body?.status === 'READY', init.body?.status);
  test('T04: ChairId correto na resposta', init.body?.chairId === 1, `chairId=${init.body?.chairId}`);

  // T05: Invalid chairId
  const badChair = await req('POST', '/api/devices/initialize', {
    chairId: 0, macAddress: 'FF:FF:FF:FF:FF:00',
    deviceTag: 'bad', firmwareVersion: 'v0.6.0', hardwareRevision: 'TEST',
  });
  test('T05: ChairId=0 retorna 400', badChair.status === 400, `status=${badChair.status}`);

  // T06: chairId=6
  const badChair2 = await req('POST', '/api/devices/initialize', {
    chairId: 6, macAddress: 'FF:FF:FF:FF:FF:06',
    deviceTag: 'bad6', firmwareVersion: 'v0.6.0', hardwareRevision: 'TEST',
  });
  test('T06: ChairId=6 retorna 400', badChair2.status === 400, `status=${badChair2.status}`);

  // T07: Auth failure
  const noKey = await new Promise((resolve) => {
    const url = new URL(BASE_URL + '/api/devices/initialize');
    const lib = url.protocol === 'https:' ? https : http;
    const body = JSON.stringify({ chairId: 1, macAddress: 'AA:BB:CC:DD:EE:01', deviceTag: 'test', firmwareVersion: 'v0.6.0', hardwareRevision: 'TEST' });
    const r = lib.request({
      hostname: url.hostname, port: url.port || 80,
      path: url.pathname, method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Device-Key': 'WRONG-KEY', 'Content-Length': Buffer.byteLength(body) },
    }, (res) => { let d = ''; res.on('data', c => d += c); res.on('end', () => resolve({ status: res.statusCode })); });
    r.on('error', err => resolve({ status: -1 }));
    r.write(body);
    r.end();
  });
  test('T07: Chave incorreta retorna 401', noKey.status === 401, `status=${noKey.status}`);

  // T08: Heartbeat
  const hb = await req('POST', '/api/devices/heartbeat', {
    macAddress: 'AA:BB:CC:DD:EE:01', rssiDbm: -55, uptimeMs: 5000,
  });
  test('T08: Heartbeat retorna 200', hb.status === 200, `status=${hb.status}`);
  test('T09: Heartbeat retorna status=OK', hb.body?.status === 'OK', hb.body?.status);

  // T10: Heartbeat unknown device
  const hbUnknown = await req('POST', '/api/devices/heartbeat', {
    macAddress: 'ZZ:ZZ:ZZ:ZZ:ZZ:ZZ', rssiDbm: -50, uptimeMs: 1000,
  });
  test('T10: Heartbeat device desconhecido retorna 404', hbUnknown.status === 404, `status=${hbUnknown.status}`);

  // T11: Show mode status
  const showMode = await req('GET', '/api/devices/status');
  test('T11: GET /api/devices/status retorna 200', showMode.status === 200, `status=${showMode.status}`);

  // T12: Device list requires auth
  const listNoAuth = await new Promise((resolve) => {
    const url = new URL(BASE_URL + '/api/devices');
    const lib = url.protocol === 'https:' ? https : http;
    const r = lib.request({
      hostname: url.hostname, port: url.port || 80,
      path: url.pathname, method: 'GET',
      headers: { 'Content-Type': 'application/json' },
    }, (res) => { let d = ''; res.on('data', c => d += c); res.on('end', () => resolve({ status: res.statusCode })); });
    r.on('error', err => resolve({ status: -1 }));
    r.end();
  });
  test('T12: GET /api/devices sem auth retorna 401', listNoAuth.status === 401, `status=${listNoAuth.status}`);

  // T13: Idempotent re-init
  const reinit = await req('POST', '/api/devices/initialize', {
    chairId: 1, macAddress: 'AA:BB:CC:DD:EE:01',
    deviceTag: 'test-chair-1', firmwareVersion: 'v0.6.1',
    hardwareRevision: 'TEST', rssiDbm: -45, uptimeMs: 10000,
  });
  test('T13: Re-inicialização idempotente retorna 200', reinit.status === 200, `status=${reinit.status}`);

  // T14: Chair-press with device key
  const vote = await req('POST', '/api/chair-press', { chairId: 1, source: 'TEST' });
  test('T14: POST /api/chair-press com device key aceita voto', vote.status === 200 || vote.status === 409, `status=${vote.status}`);

  // Summary
  console.log(`\n[test-device-management] PASS: ${passed} | FAIL: ${failed} | TOTAL: ${passed + failed}`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch(err => { console.error(err); process.exit(1); });
