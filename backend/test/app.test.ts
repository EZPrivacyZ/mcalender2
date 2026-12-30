import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { format } from 'node:util';
import express from 'express';
import type { Express } from 'express';
import type { Pool, PoolClient } from 'pg';
import { AppError } from '../src/application/errors.ts';
import type { AppErrorKind, FieldErrors } from '../src/application/errors.ts';
import { logEvent } from '../src/application/log.ts';
import { loadConfig } from '../src/config.ts';
import { createClock } from '../src/infrastructure/clock.ts';
import { createPool, runTransaction } from '../src/infrastructure/db.ts';
import { errorHandler } from '../src/presentation/errorHandler.ts';
import { requestLog } from '../src/presentation/requestLog.ts';
import { listen, logIn, request, resetDatabase, signUp, startTestApp } from './testApp.ts';

const privateEmail = 'private@example.com';

function createPem(namedCurve: string): string {
  return generateKeyPairSync('ec', { namedCurve }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
}

const toBase64 = (text: string) => Buffer.from(text).toString('base64');

const validPem = createPem('P-256');
const validEnv = {
  NODE_ENV: 'development',
  DATABASE_URL: 'postgres://user:password@localhost:5432/example_test',
  PORT: '3000',
  FRONTEND_ORIGIN: 'http://localhost:5173',
  JWT_PRIVATE_KEY: toBase64(validPem),
  ACCESS_TOKEN_MINUTES: '15',
  REFRESH_TOKEN_DAYS: '7',
  COOKIE_SECURE: 'false',
  SWAGGER_UI: 'false',
};

function captureLogs(t: TestContext) {
  const lines: { log: string[]; error: string[] } = { log: [], error: [] };
  t.mock.method(console, 'log', (...values: unknown[]) => { lines.log.push(format(...values)); });
  t.mock.method(console, 'error', (...values: unknown[]) => { lines.error.push(format(...values)); });
  return lines;
}

async function useTestApp(t: TestContext) {
  const testApp = await startTestApp();
  // 반납되지 않은 연결이 있으면 close가 끝나지 않으므로 시험이 멈추지 않고 실패하게 한다
  t.after(() => testApp.close(), { timeout: 5_000 });
  return testApp;
}

// 실제 앱에는 시험용 경로를 두지 않으므로 같은 미들웨어로 작은 앱을 만든다
async function useSmallApp(t: TestContext, addRoutes: (app: Express) => void) {
  const app = express().use(requestLog).use(express.json());
  addRoutes(app);
  app.use(errorHandler);
  const server = await listen(app);
  t.after(() => server.close());
  return server.url;
}

function useSecondPool(t: TestContext, databaseUrl: string) {
  const pool = createPool(databaseUrl);
  t.after(() => pool.end());
  return pool;
}

function runServer(t: TestContext, env: NodeJS.ProcessEnv) {
  // process.env를 펼쳐 넘겨야 커버리지가 자식까지 이어진다
  const child = spawn(process.execPath, ['src/server.ts'], {
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const output = { stdout: '', stderr: '' };
  child.stdout.setEncoding('utf8').on('data', (text: string) => { output.stdout += text; });
  child.stderr.setEncoding('utf8').on('data', (text: string) => { output.stderr += text; });
  const closed = once(child, 'close');
  t.after(async () => {
    child.kill();
    await closed;
  });
  return { output, closed };
}

function insertUser(client: Pool | PoolClient, email: string) {
  return client.query('INSERT INTO users (email, display_name, password_hash) VALUES ($1, $2, $3)', [email, '시험', 'hash']);
}

async function countUsers(pool: Pool): Promise<number> {
  const { rows } = await pool.query<{ count: number }>('SELECT count(*)::integer AS count FROM users');
  return rows[0].count;
}

async function readPid(client: Pool | PoolClient): Promise<number> {
  const { rows } = await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
  return rows[0].pid;
}

test('O-02 올바른 환경 변수를 정해진 타입으로 바꾼다', () => {
  const { jwtPrivateKey, ...rest } = loadConfig(validEnv);
  assert.deepEqual(rest, {
    mode: 'development',
    databaseUrl: validEnv.DATABASE_URL,
    port: 3000,
    frontendOrigin: 'http://localhost:5173',
    accessTokenMinutes: 15,
    refreshTokenDays: 7,
    cookieSecure: false,
    swaggerUi: false,
  });
  assert.equal(jwtPrivateKey.export({ type: 'pkcs8', format: 'pem' }), validPem);
  assert.equal(loadConfig({ ...validEnv, COOKIE_SECURE: 'true' }).cookieSecure, true);
  assert.equal(loadConfig({ ...validEnv, SWAGGER_UI: 'true' }).swaggerUi, true);
});

test('O-02 빠진 환경 변수의 이름을 모두 알려 준다', () => {
  const missing = (name: string) => `환경 변수 ${name}: 값이 없습니다.`;
  const names = Object.keys(validEnv);
  for (const name of names) {
    for (const value of [undefined, '']) {
      assert.throws(() => loadConfig({ ...validEnv, [name]: value }), { message: missing(name) });
    }
  }
  assert.throws(() => loadConfig({}), { message: names.map(missing).join('\n') });
});

test('O-02 형식이 틀린 환경 변수를 값 없이 알려 준다', () => {
  const positiveInteger = '1 이상의 정수여야 합니다.';
  const cases: [name: string, problem: string, values: string[]][] = [
    ['NODE_ENV', 'development 또는 production이어야 합니다.', ['prod', 'test']],
    ['DATABASE_URL', 'postgres://사용자:비밀번호@호스트:포트/데이터베이스 형식이어야 합니다.',
      ['mysql://h/db', 'postgres://localhost', 'not-a-url']],
    ['PORT', '1~65535의 정수여야 합니다.', ['0', '65536', '3000a']],
    ['FRONTEND_ORIGIN', '경로와 끝의 / 없이 http://호스트:포트 형식이어야 합니다.',
      ['http://localhost:5173/', 'http://localhost:5173/app', '*', 'ftp://a.b']],
    ['JWT_PRIVATE_KEY', 'ES256(P-256) 개인 키 PEM을 base64 한 줄로 바꾼 값이어야 합니다.',
      ['not-a-key', validPem, toBase64(createPem('P-384'))]],
    ['ACCESS_TOKEN_MINUTES', positiveInteger, ['0', '-1', '1.5']],
    ['REFRESH_TOKEN_DAYS', positiveInteger, ['0', '-1', '1.5']],
    ['COOKIE_SECURE', 'true 또는 false여야 합니다.', ['TRUE', '1']],
    ['SWAGGER_UI', 'true 또는 false여야 합니다.', ['TRUE', '1']],
  ];
  for (const [name, problem, values] of cases) {
    for (const value of values) {
      // 문구 전체가 같으므로 넣은 값이 섞이지 않은 것도 함께 확인된다
      assert.throws(() => loadConfig({ ...validEnv, [name]: value }), { message: `환경 변수 ${name}: ${problem}` });
    }
  }
});

test('O-21 운영 모드는 개발용 설정이 남아 있으면 거부한다', () => {
  const production = { ...validEnv, NODE_ENV: 'production', COOKIE_SECURE: 'true' };
  const insecureCookie = '환경 변수 COOKIE_SECURE: 운영 모드에서는 true여야 합니다.';
  const openDocs = '환경 변수 SWAGGER_UI: 운영 모드에서는 false여야 합니다.';
  assert.equal(loadConfig(production).mode, 'production');
  assert.throws(() => loadConfig({ ...production, COOKIE_SECURE: 'false' }), { message: insecureCookie });
  assert.throws(() => loadConfig({ ...production, SWAGGER_UI: 'true' }), { message: openDocs });
  assert.throws(() => loadConfig({ ...production, COOKIE_SECURE: 'false', SWAGGER_UI: 'true' }),
    { message: `${insecureCookie}\n${openDocs}` });
});

test('O-02 환경 변수가 빠지면 서버가 시작하지 않는다', { timeout: 15_000 }, async (t) => {
  const { output, closed } = runServer(t, { PORT: undefined });
  const [exitCode] = await closed;
  assert.equal(exitCode, 1);
  assert.equal(output.stderr.trim(), '환경 변수 PORT: 값이 없습니다.');
  assert.doesNotMatch(output.stdout, /\[event\]/);
});

test('O-12 데이터베이스에 연결하지 못하면 비밀번호를 남기지 않고 끝난다', { timeout: 15_000 }, async (t) => {
  const { output, closed } = runServer(t, { DATABASE_URL: 'postgres://u:secret@localhost:1/x_test' });
  const [exitCode] = await closed;
  assert.equal(exitCode, 1);
  assert.match(output.stderr, /^\[error\] .*code=ECONNREFUSED/m);
  assert.doesNotMatch(output.stdout + output.stderr, /secret|serverStarted/);
});

test('O-02 데이터베이스에 연결한 뒤 서버를 시작한다', { timeout: 15_000 }, async (t) => {
  const placeholder = await listen(express());
  await placeholder.close();
  const port = new URL(placeholder.url).port;

  const { output } = runServer(t, { PORT: port });
  await t.waitFor(() => assert.match(output.stdout, new RegExp(`^\\[event\\] serverStarted port=${port} production=false$`, 'm')), { timeout: 10_000 });
  assert.match(output.stdout, /^\[event\] databaseConnected serverVersion=17\d{4}$/m);
  assert.equal((await fetch(`${placeholder.url}/none`)).status, 401);
});

test('T-04 데이터베이스 이름이 _test로 끝나지 않으면 지우기 전에 멈춘다', async () => {
  const queries: string[] = [];
  const pool = {
    query: async (text: string) => {
      queries.push(text);
      return { rows: [{ name: 'mcalendar' }] };
    },
  } as unknown as Pool;
  await assert.rejects(resetDatabase(pool), { message: '시험 데이터베이스의 이름은 _test로 끝나야 합니다.' });
  assert.deepEqual(queries, ['SELECT current_database() AS name']);
});

test('N-06 date 열은 서버의 시간대와 관계없이 같은 문자열이다', async (t) => {
  const { pool } = await useTestApp(t);
  const originalTimeZone = process.env.TZ;
  t.after(() => {
    if (originalTimeZone === undefined) delete process.env.TZ;
    else process.env.TZ = originalTimeZone;
  });
  for (const timeZone of ['UTC', 'Asia/Seoul', 'America/New_York']) {
    process.env.TZ = timeZone;
    const { rows } = await pool.query("SELECT DATE '2027-01-04' AS date");
    assert.deepEqual(rows, [{ date: '2027-01-04' }], timeZone);
  }
});

test('L-11 트랜잭션이 성공하면 커밋하고 결과를 돌려준다', async (t) => {
  const { pool, config } = await useTestApp(t);
  const result = await runTransaction(pool, async (client) => {
    await insertUser(client, privateEmail);
    return 'result';
  });
  assert.equal(result, 'result');
  // 커밋했는지는 다른 연결에서만 알 수 있다
  assert.equal(await countUsers(useSecondPool(t, config.databaseUrl)), 1);
});

test('L-11 트랜잭션에서 오류가 나면 되돌리고 같은 오류를 던진다', async (t) => {
  const { pool } = await useTestApp(t);
  const failure = new Error('실패');
  await assert.rejects(runTransaction(pool, async (client) => {
    await insertUser(client, privateEmail);
    throw failure;
  }), (error) => error === failure);
  assert.equal(await countUsers(pool), 0);
});

test('L-11 트랜잭션에서 SQL 오류를 삼키면 거부한다', async (t) => {
  const { pool } = await useTestApp(t);
  await assert.rejects(runTransaction(pool, async (client) => {
    await insertUser(client, privateEmail);
    await client.query('SELECT 1/0').catch(() => {});
  }));
  assert.equal(await countUsers(pool), 0);
});

test('L-11 트랜잭션 중에 연결이 끊겨도 다음 쿼리는 된다', { timeout: 10_000 }, async (t) => {
  const { pool } = await useTestApp(t);
  await assert.rejects(runTransaction(pool, async (client) => {
    await insertUser(client, privateEmail);
    const ended = new Promise<void>((resolve) => { client.once('end', resolve); });
    await pool.query('SELECT pg_terminate_backend($1)', [await readPid(client)]);
    await ended;
    await client.query('SELECT 1');
  }));
  assert.equal(await countUsers(pool), 0);
});

test('N-07 시계는 한국 날짜와 시각을 분까지 돌려준다', () => {
  const instant = '2026-12-31T15:00:59.999Z';
  assert.deepEqual(createClock(() => Temporal.Instant.from(instant)).now(), {
    currentDate: '2027-01-01',
    currentTime: '00:00',
    currentAt: instant,
  });

  const now = createClock().now();
  assert.match(now.currentDate, /^\d{4}-\d{2}-\d{2}$/);
  assert.match(now.currentTime, /^\d{2}:\d{2}$/);
  assert.match(now.currentAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
});

test('O-09 프론트엔드 주소에만 CORS를 허용한다', async (t) => {
  captureLogs(t);
  const { url, config } = await useTestApp(t);
  const origins = [config.frontendOrigin, 'http://other.example', `${config.frontendOrigin}/`, undefined];
  for (const origin of origins) {
    for (const method of ['GET', 'OPTIONS']) {
      const response = await fetch(`${url}/none`, { method, headers: origin === undefined ? {} : { Origin: origin } });
      const label = `${method} ${origin}`;
      assert.equal(response.status, method === 'OPTIONS' ? 204 : 401, label);
      assert.equal(response.headers.get('Vary'), 'Origin', label);
      if (method === 'OPTIONS') assert.equal(await response.text(), '', label);

      if (origin === config.frontendOrigin) {
        assert.equal(response.headers.get('Access-Control-Allow-Origin'), origin, label);
        assert.equal(response.headers.get('Access-Control-Allow-Credentials'), 'true', label);
        if (method === 'OPTIONS') {
          assert.equal(response.headers.get('Access-Control-Allow-Methods'), 'GET, POST, PUT, DELETE');
          assert.equal(response.headers.get('Access-Control-Allow-Headers'), 'Authorization, Content-Type');
        }
      } else {
        const allowed = [...response.headers.keys()].filter((name) => name.startsWith('access-control-'));
        assert.deepEqual(allowed, [], label);
      }
    }
  }
});

test('N-11 없는 경로는 404, 읽을 수 없는 본문은 400으로 답한다', async (t) => {
  const lines = captureLogs(t);
  const testApp = await useTestApp(t);
  const { url } = testApp;
  assert.equal((await signUp(url)).status, 204);
  const { accessToken } = await logIn(testApp);
  const missing = await fetch(`${url}/none`, { headers: { Authorization: `Bearer ${accessToken}` } });
  assert.equal(missing.status, 404);
  assert.deepEqual(await missing.json(), { message: '요청한 주소를 찾을 수 없습니다.' });

  const brokenJson = `{"email": ${privateEmail}`;
  const largeJson = JSON.stringify({ email: privateEmail, title: 'x'.repeat(100 * 1024) });
  for (const body of [brokenJson, largeJson]) {
    const response = await fetch(`${url}/none`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { message: '요청 형식이 올바르지 않습니다.' });
  }

  // 가입과 로그인의 기록이 섞이므로 없는 경로의 줄만 센다
  await t.waitFor(() => assert.equal(lines.log.filter((line) => line.includes('/none')).length, 3));
  assert.doesNotMatch(lines.log.join('\n'), /private/);
  assert.deepEqual(lines.error, []);
});

test('N-12 AppError의 종류를 응답 코드로 바꾼다', async (t) => {
  const lines = captureLogs(t);
  const cases: [kind: AppErrorKind, detail: string | FieldErrors, status: number, body: unknown][] = [
    ['invalidInput', { email: '칸 문구' }, 400, { fieldErrors: { email: '칸 문구' } }],
    ['unauthorized', '로그인 문구', 401, { message: '로그인 문구' }],
    ['forbidden', '권한 문구', 403, { message: '권한 문구' }],
    ['notFound', '대상 문구', 404, { message: '대상 문구' }],
    ['conflict', '충돌 문구', 409, { message: '충돌 문구' }],
  ];
  const url = await useSmallApp(t, (app) => {
    for (const [kind, detail] of cases) app.get(`/${kind}`, () => { throw new AppError(kind, detail); });
  });
  for (const [kind, , status, body] of cases) {
    const response = await fetch(`${url}/${kind}`);
    assert.equal(response.status, status, kind);
    assert.deepEqual(await response.json(), body);
  }
  assert.deepEqual(lines.error, []);
});

test('O-12 예상하지 못한 오류는 500으로 답하고 정한 항목만 로그에 남긴다', async (t) => {
  const lines = captureLogs(t);
  const { pool } = await useTestApp(t);
  const url = await useSmallApp(t, (app) => {
    app.post('/cast', async () => { await pool.query('SELECT $1::integer', [privateEmail]); });
    app.post('/duplicate', async () => {
      await insertUser(pool, privateEmail);
      await insertUser(pool, privateEmail);
    });
    app.post('/text', () => { throw privateEmail; });
    // 문구의 둘째 줄이 스택의 줄처럼 보이는 오류
    app.post('/multiline', () => { throw new Error(`실패\n    at ${privateEmail}`); });
  });
  for (const path of ['/cast', '/duplicate', '/text', '/multiline']) {
    const response = await fetch(url + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: privateEmail }),
    });
    assert.equal(response.status, 500, path);
    assert.deepEqual(await response.json(), { message: '처리하지 못했습니다. 연결을 확인하고 다시 시도하세요.' });
  }

  const [castError, duplicateError, textError, multilineError] = lines.error;
  assert.equal(lines.error.length, 4);
  assert.match(castError, /^\[error\] name=error code=22P02\n\s+at /);
  assert.match(duplicateError, /^\[error\] name=error code=23505 constraint=users_email_key\n\s+at /);
  assert.equal(textError, '[error] name=unknown');
  assert.match(multilineError, /^\[error\] name=Error\n\s+at /);
  await t.waitFor(() => assert.equal(lines.log.length, 4));
  assert.doesNotMatch([...lines.log, ...lines.error].join('\n'), /private@/);
});

test('O-11 요청 로그에는 메서드, 경로, 응답 코드, 걸린 시간만 남긴다', async (t) => {
  const lines = captureLogs(t);
  const { url } = await useTestApp(t);
  await fetch(`${url}/none?email=${privateEmail}`, {
    headers: { Authorization: 'Bearer private-token', Cookie: 'refreshToken=private-cookie' },
  });
  await t.waitFor(() => assert.equal(lines.log.length, 1));
  assert.match(lines.log[0], /^\[request\] GET \/none 401 \d+ms$/);
  assert.deepEqual(lines.error, []);
});

test('O-11 사건 로그에는 이름과 값만 남긴다', (t) => {
  const lines = captureLogs(t);
  logEvent('signedUp', { userId: 1, isAdmin: false });
  logEvent('serverStopped');
  assert.deepEqual(lines.log, ['[event] signedUp userId=1 isAdmin=false', '[event] serverStopped']);
});

test('O-12 쉬는 연결이 끊겨도 오류만 남기고 다음 쿼리는 된다', async (t) => {
  const lines = captureLogs(t);
  const { pool, config } = await useTestApp(t);
  const pid = await readPid(pool);
  await useSecondPool(t, config.databaseUrl).query('SELECT pg_terminate_backend($1)', [pid]);
  await t.waitFor(() => assert.match(lines.error.join('\n'), /^\[error\] .*code=57P01/m));
  assert.notEqual(await readPid(pool), pid);
});

test('O-20 API 문서 화면은 SWAGGER_UI가 true일 때만 열린다', async (t) => {
  for (const swaggerUi of [true, false]) {
    const testApp = await startTestApp(undefined, { swaggerUi });
    t.after(() => testApp.close(), { timeout: 5_000 });
    const page = await request(testApp, 'GET', '/api-docs/');
    const spec = await request(testApp, 'GET', '/api-docs/swagger.yaml');
    // 꺼져 있으면 없는 경로와 같다 (L-04)
    assert.deepEqual([page.status, spec.status], swaggerUi ? [200, 200] : [401, 401]);
    // 이 화면의 주소에서도 켜져 있을 때만 로그인할 수 있다. 다른 주소는 늘 거부한다
    const logInFrom = async (origin: string) => (await fetch(`${testApp.url}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin },
      body: '{}',
    })).status;
    assert.equal(await logInFrom(`http://localhost:${testApp.config.port}`), swaggerUi ? 400 : 403);
    assert.equal(await logInFrom('http://localhost:1'), 403);
    assert.equal(await logInFrom(testApp.config.frontendOrigin), 400);
    if (swaggerUi) {
      assert.match(await page.text(), /id="swagger-ui"/);
      assert.equal(await spec.text(), await readFile('swagger.yaml', 'utf8'));
    }
  }
});
