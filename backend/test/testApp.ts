import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import type { Express } from 'express';
import { Client } from 'pg';
import type { Pool } from 'pg';
import { createApp } from '../src/app.ts';
import type { Clock } from '../src/application/ports.ts';
import { loadConfig } from '../src/config.ts';
import type { Config } from '../src/config.ts';
import { createClock } from '../src/infrastructure/clock.ts';

export type TestApp = { url: string; config: Config; pool: Pool; close(): Promise<void> };

// T-04: 실제로 연결된 데이터베이스의 이름을 확인한 뒤에만 지운다
export async function resetDatabase(pool: Pool): Promise<void> {
  const { rows } = await pool.query<{ name: string }>('SELECT current_database() AS name');
  if (!rows[0].name.endsWith('_test')) {
    throw new Error('시험 데이터베이스의 이름은 _test로 끝나야 합니다.');
  }
  // 모든 테이블이 users를 직접 또는 거쳐서 참조한다
  await pool.query('TRUNCATE users CASCADE');
}

const account = { email: 'jimin@example.com', displayName: '지민', password: 'plan#2027' };

export function signUp(url: string, fields: Record<string, unknown> = {}): Promise<Response> {
  return fetch(`${url}/api/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...account, ...fields }),
  });
}

export async function logIn(
  { url, config }: TestApp,
  email: string = account.email,
): Promise<{ accessToken: string; refreshToken: string }> {
  const response = await fetch(`${url}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: config.frontendOrigin },
    body: JSON.stringify({ email, password: account.password }),
  });
  assert.equal(response.status, 200);
  const { accessToken } = (await response.json()) as { accessToken: string };
  const refreshToken = /^refreshToken=([^;]+)/.exec(response.headers.getSetCookie()[0] ?? '')?.[1];
  assert.ok(refreshToken, '갱신 쿠키가 없습니다.');
  return { accessToken, refreshToken };
}

// Origin과 쿠키는 보내지 않는다. 응답이 오지 않으면 시험이 멈추지 않게 끊는다
export function request(
  { url }: TestApp,
  method: string,
  path: string,
  { accessToken, body }: { accessToken?: string; body?: unknown } = {},
): Promise<Response> {
  const headers: Record<string, string> = {};
  if (accessToken !== undefined) headers.Authorization = `Bearer ${accessToken}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  return fetch(`${url}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
}

export async function listen(app: Express): Promise<{ url: string; close(): Promise<void> }> {
  const server = app.listen(0);
  await once(server, 'listening');
  return {
    url: `http://localhost:${(server.address() as AddressInfo).port}`,
    close: () => new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    }),
  };
}

export async function startTestApp(clock: Clock = createClock(), overrides: Partial<Config> = {}): Promise<TestApp> {
  const config = { ...loadConfig(), ...overrides };
  const { app, pool } = createApp(config, clock);
  try {
    await resetDatabase(pool);
  } catch (error) {
    await pool.end();
    throw error;
  }
  const { url, close } = await listen(app);
  return {
    url,
    config,
    pool,
    close: async () => {
      await close();
      await pool.end();
    },
  };
}

// 연결을 미리 열어 두지 않으면 첫 요청이 먼저 커밋해 요청이 겹치지 않는다
export async function warmPool({ pool }: TestApp, count: number) {
  await Promise.all(Array.from({ length: count }, () => pool.query('SELECT pg_sleep(0.1)')));
}

// 모든 SQL이 지나는 Client.query를 바꿔치기한다. pool.query는 콜백을 넘겨 부른다
function hookQueries(
  t: TestContext,
  hook: (text: string, run: (replaced?: string) => unknown, hasCallback: boolean) => unknown,
) {
  const connection = Client.prototype as unknown as { query(...values: unknown[]): unknown };
  const query = connection.query;
  t.mock.method(connection, 'query', function (this: Client, ...values: unknown[]) {
    const [text, ...rest] = values;
    if (typeof text !== 'string') return query.apply(this, values);
    return hook(text, (replaced = text) => query.call(this, replaced, ...rest), typeof rest.at(-1) === 'function');
  });
}

// prefix로 시작하는 SQL이 없는 테이블을 보게 해 실패시킨다
export function breakQueries(t: TestContext, prefix: string, table: string) {
  t.mock.method(console, 'error', () => {});
  hookQueries(t, (text, run) => run(text.startsWith(prefix) ? text.replace(table, 'missing_table') : text));
}

// prefix로 시작하는 첫 SQL의 앞뒤에 around를 끼운다
export function holdFirstQuery(t: TestContext, prefix: string, around: (run: () => Promise<unknown>) => Promise<unknown>) {
  let held = false;
  hookQueries(t, (text, run, hasCallback) => {
    if (held || hasCallback || !text.startsWith(prefix)) return run();
    held = true;
    return around(async () => run());
  });
}

// 다른 연결이 잠금을 기다리기 시작할 때까지 기다린다
export async function waitForLock(t: TestContext, pool: Pool): Promise<void> {
  await t.waitFor(async () => {
    const { rows } = await pool.query<{ count: number }>(
      "SELECT count(*)::integer AS count FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'");
    assert.equal(rows[0].count, 1);
  }, { timeout: 5_000 });
}

// BE-08, BE-10 시험의 준비: API 없이 공유를 바로 만든다
export async function shareCategories(pool: Pool, subscriberEmail: string, categoryIds: number[]): Promise<void> {
  const { rowCount } = await pool.query(
    `INSERT INTO share_categories (category_id, subscriber_id, owner_id)
     SELECT c.id, u.id, c.user_id FROM categories c, users u WHERE c.id = ANY($1) AND u.email = $2`,
    [categoryIds, subscriberEmail]);
  assert.equal(rowCount, categoryIds.length, '공유를 만들지 못했습니다.');
}
