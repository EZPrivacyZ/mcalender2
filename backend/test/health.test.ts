import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:net';
import type { AddressInfo, Socket } from 'node:net';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { format } from 'node:util';
import { createApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { createClock } from '../src/infrastructure/clock.ts';
import { listen, request, startTestApp } from './testApp.ts';

const failed = { status: 'error', checks: { database: 'error' } };

// 연결할 수 없는 데이터베이스로 앱을 띄운다
async function checkHealth(t: TestContext, databaseUrl: string): Promise<Response> {
  const { app, pool } = createApp({ ...loadConfig(), databaseUrl }, createClock());
  const { url, close } = await listen(app);
  t.after(async () => {
    await close();
    await pool.end();
  }, { timeout: 5_000 });
  return fetch(`${url}/api/health`, { signal: AbortSignal.timeout(10_000) });
}

test('O-22 데이터베이스에 연결되면 로그인하지 않아도 200으로 답한다', async (t) => {
  const testApp = await startTestApp();
  t.after(() => testApp.close(), { timeout: 5_000 });
  const response = await request(testApp, 'GET', '/api/health');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: 'ok', checks: { database: 'ok' } });
});

test('O-22 데이터베이스에 연결하지 못하면 503으로 답하고 접속 정보를 남기지 않는다', async (t) => {
  const errors: string[] = [];
  t.mock.method(console, 'error', (...values: unknown[]) => { errors.push(format(...values)); });
  const response = await checkHealth(t, 'postgres://u:secret@localhost:1/x_test');
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), failed);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /^\[error\] .*code=ECONNREFUSED/);
  assert.doesNotMatch(errors[0], /secret/);
});

test('O-22 데이터베이스가 응답하지 않으면 계속 기다리지 않고 503으로 답한다', async (t) => {
  t.mock.method(console, 'error', () => {});
  const sockets: Socket[] = [];
  const silent = createServer((socket) => { sockets.push(socket.on('error', () => {})); }).listen(0);
  await once(silent, 'listening');
  t.after(() => {
    for (const socket of sockets) socket.destroy();
    silent.close();
  });
  const response = await checkHealth(t, `postgres://u:p@localhost:${(silent.address() as AddressInfo).port}/x_test`);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), failed);
});
