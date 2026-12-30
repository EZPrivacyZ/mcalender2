import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { format } from 'node:util';
import { SignJWT, UnsecuredJWT } from 'jose';
import type { JWTPayload } from 'jose';
import type { Pool } from 'pg';
import { createClock } from '../src/infrastructure/clock.ts';
import { createPasswordHasher } from '../src/infrastructure/passwordHasher.ts';
import {
  breakQueries, holdFirstQuery, logIn, request, resetDatabase, signUp, startTestApp, waitForLock, warmPool,
} from './testApp.ts';
import type { TestApp } from './testApp.ts';

const T0 = '2027-01-04T00:00:00.000Z';
const days = (count: number) => count * 24 * 60 * 60 * 1000;
let now = T0;
const clock = createClock(() => Temporal.Instant.from(now));
// 앱이 읽는 시각을 T0에서 지정한 만큼 지난 때로 바꾼다
const passTime = (milliseconds: number) => {
  now = Temporal.Instant.from(T0).add({ milliseconds }).toString({ smallestUnit: 'millisecond' });
};

const unauthorized = { message: '로그인이 필요합니다. 다시 로그인하세요.' };
const loginFailure = { message: '이메일 또는 비밀번호가 맞지 않습니다. 확인하고 다시 입력하세요.' };
const badRequest = { message: '요청 형식이 올바르지 않습니다.' };
const forbiddenOrigin = { message: '허용하지 않은 주소에서 보낸 요청입니다.' };
const emailTaken = { fieldErrors: { email: '이미 가입된 이메일입니다. 로그인하거나 다른 이메일을 입력하세요.' } };
const emailProblem = '이메일 주소 형식으로 입력하세요.';
const displayNameProblem = '표시 이름을 1~20자로 입력하세요.';
const credentials = { email: 'jimin@example.com', password: 'plan#2027' };
const newPassword = 'mcalendar2027';
const wrongCurrentPassword = '현재 비밀번호가 맞지 않습니다. 다시 입력하세요.';
const wrong = { fieldErrors: { currentPassword: wrongCurrentPassword } };

async function useApp(t: TestContext, { cookieSecure = false } = {}) {
  passTime(0);
  const testApp = await startTestApp(clock, { accessTokenMinutes: 15, refreshTokenDays: 7, cookieSecure });
  t.after(() => testApp.close(), { timeout: 5_000 });
  return testApp;
}

async function useAccount(t: TestContext) {
  const testApp = await useApp(t);
  assert.equal((await signUp(testApp.url)).status, 204);
  return testApp;
}

// origin이 null이면 Origin 헤더를 보내지 않는다
function post(
  { url, config }: TestApp,
  path: 'login' | 'refresh' | 'logout',
  { body, cookie, origin = config.frontendOrigin }: { body?: unknown; cookie?: string; origin?: string | null } = {},
) {
  const headers: Record<string, string> = {};
  if (origin !== null) headers.Origin = origin;
  if (cookie !== undefined) headers.Cookie = `refreshToken=${cookie}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  return fetch(`${url}/api/auth/${path}`, {
    method: 'POST',
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
}

function readCookie(response: Response): string {
  const cookies = response.headers.getSetCookie();
  assert.equal(cookies.length, 1);
  const value = /^refreshToken=([^;]+)/.exec(cookies[0])?.[1];
  assert.ok(value, '갱신 쿠키가 없습니다.');
  return value;
}

async function readAccessToken(response: Response): Promise<string> {
  assert.equal(response.status, 200);
  return ((await response.json()) as { accessToken: string }).accessToken;
}

async function rotate(testApp: TestApp, refreshToken: string): Promise<string> {
  const response = await post(testApp, 'refresh', { cookie: refreshToken });
  assert.equal(response.status, 200);
  const next = readCookie(response);
  assert.notEqual(next, refreshToken);
  return next;
}

async function assertRejected(response: Response, status: number, body: unknown, label?: string) {
  assert.equal(response.status, status, label);
  assert.deepEqual(await response.json(), body, label);
  assert.deepEqual(response.headers.getSetCookie(), [], label);
}

// 특정 API에 기대지 않도록 없는 경로를 쓴다. 401이면 거부, 404이면 로그인 확인 통과
function requestProtected({ url }: TestApp, authorization?: string) {
  const headers: Record<string, string> = authorization === undefined ? {} : { Authorization: authorization };
  return fetch(`${url}/none`, { headers });
}

async function assertAccepted(testApp: TestApp, accessToken: string) {
  assert.equal((await requestProtected(testApp, `Bearer ${accessToken}`)).status, 404);
}

function readClaims(accessToken: string): JWTPayload & { loginId: number } {
  return JSON.parse(Buffer.from(accessToken.split('.')[1], 'base64url').toString());
}

const loginIdOf = (tokens: { accessToken: string }) => readClaims(tokens.accessToken).loginId;

async function readRows(pool: Pool, table: 'users' | 'logins' | 'categories') {
  const { rows } = await pool.query(`SELECT * FROM ${table} ORDER BY id`);
  return rows;
}

const logInWith = (testApp: TestApp, password: string) =>
  post(testApp, 'login', { body: { ...credentials, password } });

const getAccount = (testApp: TestApp, accessToken?: string) =>
  request(testApp, 'GET', '/api/account', { accessToken });

const resetPassword = (testApp: TestApp, accessToken?: string, body?: unknown) =>
  request(testApp, 'POST', '/api/account/password', { accessToken, body });

const validReset = { currentPassword: credentials.password, newPassword };

test("FR-01 가입하고 로그인하면 '기본' 카테고리가 있다", async (t) => {
  const testApp = await useApp(t);
  const signedUp = await signUp(testApp.url);
  assert.equal(signedUp.status, 204);
  assert.equal(await signedUp.text(), '');
  assert.deepEqual(signedUp.headers.getSetCookie(), []);

  const loggedIn = await post(testApp, 'login', { body: credentials });
  assert.equal(loggedIn.status, 200);
  assert.deepEqual(Object.keys((await loggedIn.json()) as object), ['accessToken']);
  readCookie(loggedIn);

  const { rows } = await testApp.pool.query(
    'SELECT c.name FROM categories c JOIN users u ON u.id = c.user_id WHERE u.email = $1', [credentials.email]);
  assert.deepEqual(rows, [{ name: '기본' }]);
});

test('FR-01 비밀번호는 경계값까지 가입되고 규칙에 어긋나면 문구와 함께 거부한다', async (t) => {
  const testApp = await useApp(t);
  const accepted = ['plan#202', 'abcdefgh2027', `${'a'.repeat(60)}2027`];
  for (const [index, password] of accepted.entries()) {
    const response = await signUp(testApp.url, { email: `user${index}@example.com`, password });
    assert.equal(response.status, 204, password);
  }

  const length = '비밀번호는 8~64자로 입력하세요.';
  const characters = '영문, 숫자, 키보드 특수문자만 쓸 수 있습니다. 공백과 한글을 빼고 입력하세요.';
  const rejected: [password: string, problem: string][] = [
    ['plan#20', length],
    ['abcdefg2027', '8~11자 비밀번호에는 영문, 숫자, 특수문자를 모두 넣으세요.'],
    ['abcdefghijkl', '영문, 숫자, 특수문자 중 2종류 이상을 넣으세요.'],
    [`${'a'.repeat(61)}2027`, length],
    ['plan 2027', characters],
    ['비밀번호#2027a', characters],
  ];
  for (const [password, problem] of rejected) {
    await assertRejected(await signUp(testApp.url, { password }), 400, { fieldErrors: { password: problem } }, password);
  }
  assert.equal((await readRows(testApp.pool, 'users')).length, accepted.length);
});

test('FR-01 이미 가입한 이메일은 대소문자와 공백이 달라도 409이다', async (t) => {
  const testApp = await useApp(t);
  assert.equal((await signUp(testApp.url, { email: ' Jimin@Example.COM ' })).status, 204);
  await assertRejected(await signUp(testApp.url, { email: ' JIMIN@Example.com ' }), 409, emailTaken);

  const users = await readRows(testApp.pool, 'users');
  assert.deepEqual(users.map((user) => user.email), [credentials.email]);
  assert.equal((await readRows(testApp.pool, 'categories')).length, 1);
  await logIn(testApp, ' JIMIN@Example.com ');
});

test('FR-01 동시에 두 번 가입하면 하나만 성공한다', async (t) => {
  const testApp = await useApp(t);
  await warmPool(testApp, 2);
  const responses = await Promise.all([signUp(testApp.url), signUp(testApp.url)]);
  assert.deepEqual(responses.map((response) => response.status).sort(), [204, 409]);
  for (const response of responses) {
    if (response.status === 409) assert.deepEqual(await response.json(), emailTaken);
  }
  assert.equal((await readRows(testApp.pool, 'users')).length, 1);
  assert.equal((await readRows(testApp.pool, 'categories')).length, 1);
});

test("FR-01 '기본' 카테고리를 만들지 못하면 사용자도 만들지 않는다", async (t) => {
  const testApp = await useApp(t);
  breakQueries(t, 'INSERT INTO categories', 'categories');
  assert.equal((await signUp(testApp.url)).status, 500);
  assert.equal((await readRows(testApp.pool, 'users')).length, 0);
});

test('FR-01 이메일 형식이 아니거나 254자를 넘으면 거부한다', async (t) => {
  const testApp = await useApp(t);
  const emailOfLength = (length: number) => `${'a'.repeat(length - '@example.com'.length)}@example.com`;
  for (const email of ['', 'a@b', '지민@example.com', emailOfLength(255)]) {
    await assertRejected(await signUp(testApp.url, { email }), 400, { fieldErrors: { email: emailProblem } }, email);
  }
  assert.equal((await readRows(testApp.pool, 'users')).length, 0);
  assert.equal((await signUp(testApp.url, { email: emailOfLength(254) })).status, 204);
});

test('FR-01 표시 이름은 공백을 빼고 1~20자이며 이모지도 한 글자로 센다', async (t) => {
  const testApp = await useApp(t);
  for (const displayName of ['', '   ', '가'.repeat(21), '😀'.repeat(21)]) {
    const response = await signUp(testApp.url, { displayName });
    await assertRejected(response, 400, { fieldErrors: { displayName: displayNameProblem } }, displayName);
  }
  assert.equal((await readRows(testApp.pool, 'users')).length, 0);

  assert.equal((await signUp(testApp.url, { displayName: ` ${'😀'.repeat(20)} ` })).status, 204);
  const users = await readRows(testApp.pool, 'users');
  assert.deepEqual(users.map((user) => user.display_name), ['😀'.repeat(20)]);
});

test('FR-01 여러 칸이 틀리면 함께 알려 주고 읽을 수 없는 본문은 거부한다', async (t) => {
  const testApp = await useApp(t);
  const empty = await signUp(testApp.url, { email: undefined, displayName: undefined, password: undefined });
  await assertRejected(empty, 400, { fieldErrors: { email: emailProblem, displayName: displayNameProblem } });
  const noBody = await fetch(`${testApp.url}/api/auth/signup`, { method: 'POST' });
  await assertRejected(noBody, 400, badRequest);
  await assertRejected(await signUp(testApp.url, { displayName: '지\0민' }), 400, badRequest);
  assert.equal((await readRows(testApp.pool, 'users')).length, 0);
});

test('FR-19 가입 요청에 관리자 여부를 넣어도 관리자가 되지 않는다', async (t) => {
  const testApp = await useApp(t);
  assert.equal((await signUp(testApp.url, { isAdmin: true, is_admin: true })).status, 204);
  const users = await readRows(testApp.pool, 'users');
  assert.deepEqual(users.map((user) => user.is_admin), [false]);
});

test('FR-01 없는 이메일과 틀린 비밀번호는 같은 문구의 400이다', async (t) => {
  const testApp = await useAccount(t);
  const bodies = [
    { ...credentials, email: 'nobody@example.com' },
    { ...credentials, password: 'plan#2028' },
    { ...credentials, email: 1 },
    {},
  ];
  for (const body of bodies) {
    await assertRejected(await post(testApp, 'login', { body }), 400, loginFailure, JSON.stringify(body));
  }
  assert.equal((await readRows(testApp.pool, 'logins')).length, 0);
  // 응답 시간은 흔들려 재지 않고, 없는 사용자의 확인이 거짓인 것만 본다
  assert.equal(await createPasswordHasher().verify(credentials.password, undefined), false);
});

test('BR-01 토큰이 없거나 틀리면 401이다', async (t) => {
  const testApp = await useAccount(t);
  const { accessToken } = await logIn(testApp);
  const claims = readClaims(accessToken);
  const key = testApp.config.jwtPrivateKey;
  const sign = (payload: JWTPayload, signingKey = key, alg = 'ES256') =>
    new SignJWT(payload).setProtectedHeader({ alg }).sign(signingKey);
  // 대조군: 같은 방법으로 서명한 토큰은 통과해야 아래의 거부가 의미 있다
  await assertAccepted(testApp, await sign(claims));

  const otherKey = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey;
  const cases: [label: string, authorization: string | undefined][] = [
    ['헤더 없음', undefined],
    ['Bearer 없음', accessToken],
    ['깨진 토큰', 'Bearer not-a-token'],
    ['바뀐 서명', `Bearer ${accessToken.slice(0, accessToken.lastIndexOf('.'))}.${'A'.repeat(86)}`],
    ['다른 키', `Bearer ${await sign(claims, otherKey)}`],
    ['다른 발급자', `Bearer ${await sign({ ...claims, iss: 'other' })}`],
    ['다른 대상', `Bearer ${await sign({ ...claims, aud: 'other' })}`],
    ['HS256', `Bearer ${await new SignJWT(claims).setProtectedHeader({ alg: 'HS256' }).sign(Buffer.alloc(32, 1))}`],
    ['서명 없음', `Bearer ${new UnsecuredJWT(claims).encode()}`],
  ];
  for (const [label, authorization] of cases) {
    await assertRejected(await requestProtected(testApp, authorization), 401, unauthorized, label);
  }
});

test('BR-01 액세스 토큰은 15분에 만료되고 사용자와 로그인의 ID만 담는다', async (t) => {
  const testApp = await useAccount(t);
  const { accessToken } = await logIn(testApp);
  const [user] = await readRows(testApp.pool, 'users');
  const [login] = await readRows(testApp.pool, 'logins');

  const claims = readClaims(accessToken);
  assert.deepEqual(Object.keys(claims).sort(), ['aud', 'exp', 'iat', 'iss', 'loginId', 'sub']);
  const issuedAt = Temporal.Instant.from(T0).epochMilliseconds / 1000;
  assert.deepEqual(claims, {
    sub: String(user.id), loginId: login.id, iss: 'mcalendar', aud: 'mcalendar-api', iat: issuedAt, exp: issuedAt + 900,
  });

  passTime(15 * 60 * 1000 - 1);
  await assertAccepted(testApp, accessToken);
  passTime(15 * 60 * 1000);
  await assertRejected(await requestProtected(testApp, `Bearer ${accessToken}`), 401, unauthorized);
});

test('FR-01 같은 토큰으로 동시에 갱신해도 로그인이 풀리지 않는다', async (t) => {
  const testApp = await useAccount(t);
  const { refreshToken } = await logIn(testApp);
  await warmPool(testApp, 5);
  const responses = await Promise.all(Array.from({ length: 5 }, () => post(testApp, 'refresh', { cookie: refreshToken })));
  assert.deepEqual(responses.map((response) => response.status), [200, 200, 200, 200, 200]);
  const rotated = responses.filter((response) => response.headers.getSetCookie().length > 0);
  assert.equal(rotated.length, 1);
  assert.equal((await readRows(testApp.pool, 'logins')).length, 1);
  await rotate(testApp, readCookie(rotated[0]));
});

test('FR-01 교체한 지 30초까지는 앞 토큰에 액세스 토큰만 준다', async (t) => {
  const testApp = await useAccount(t);
  const { refreshToken: first } = await logIn(testApp);
  const second = await rotate(testApp, first);
  const before = await readRows(testApp.pool, 'logins');

  passTime(30_000);
  const response = await post(testApp, 'refresh', { cookie: first });
  assert.deepEqual(response.headers.getSetCookie(), []);
  await assertAccepted(testApp, await readAccessToken(response));
  assert.deepEqual(await readRows(testApp.pool, 'logins'), before);
  await rotate(testApp, second);
});

test('FR-01 30초가 지난 앞 토큰이 오면 그 로그인을 삭제하고 401이다', async (t) => {
  const testApp = await useAccount(t);
  const stolen = await logIn(testApp);
  const other = await logIn(testApp);
  const second = await rotate(testApp, stolen.refreshToken);

  passTime(30_001);
  await assertRejected(await post(testApp, 'refresh', { cookie: stolen.refreshToken }), 401, unauthorized);
  // 401로 답하면서 삭제가 되돌려지지 않았는지 데이터베이스에서 확인한다
  const logins = await readRows(testApp.pool, 'logins');
  assert.deepEqual(logins.map((login) => login.id), [loginIdOf(other)]);
  await assertRejected(await post(testApp, 'refresh', { cookie: second }), 401, unauthorized);
  await rotate(testApp, other.refreshToken);
});

test('FR-01 두 번 전의 토큰은 401이고 로그인은 남는다', async (t) => {
  const testApp = await useAccount(t);
  const { refreshToken: first } = await logIn(testApp);
  const third = await rotate(testApp, await rotate(testApp, first));
  const before = await readRows(testApp.pool, 'logins');

  for (const cookie of [first, 'unknown-token', '', undefined]) {
    await assertRejected(await post(testApp, 'refresh', { cookie }), 401, unauthorized, String(cookie));
  }
  assert.deepEqual(await readRows(testApp.pool, 'logins'), before);
  await rotate(testApp, third);
});

test('FR-01 갱신 토큰은 마지막으로 쓴 지 7일에 만료된다', async (t) => {
  const testApp = await useAccount(t);
  const { refreshToken: almost } = await logIn(testApp);
  const { refreshToken: expired } = await logIn(testApp);

  passTime(days(7) - 1);
  await rotate(testApp, almost);
  passTime(days(7));
  const before = await readRows(testApp.pool, 'logins');
  await assertRejected(await post(testApp, 'refresh', { cookie: expired }), 401, unauthorized);
  assert.deepEqual(await readRows(testApp.pool, 'logins'), before);

  passTime(0);
  const { refreshToken } = await logIn(testApp);
  passTime(days(6));
  const next = await rotate(testApp, refreshToken);
  passTime(days(12));
  await rotate(testApp, next);
});

test('FR-01 다시 로그인하면 만료된 로그인을 지운다', async (t) => {
  const testApp = await useAccount(t);
  await logIn(testApp);
  passTime(days(1));
  const second = await logIn(testApp);
  passTime(days(7));
  const third = await logIn(testApp);
  const logins = await readRows(testApp.pool, 'logins');
  assert.deepEqual(logins.map((login) => login.id), [loginIdOf(second), loginIdOf(third)]);
});

test('FR-01 로그아웃하면 그 기기의 갱신만 거부한다', async (t) => {
  const testApp = await useAccount(t);
  const device = await logIn(testApp);
  const other = await logIn(testApp);

  for (const cookie of [device.refreshToken, undefined]) {
    const response = await post(testApp, 'logout', { cookie });
    assert.equal(response.status, 204);
    const cookies = response.headers.getSetCookie();
    assert.equal(cookies.length, 1);
    assert.match(cookies[0], /^refreshToken=;.*Max-Age=0(;|$)/);
  }
  await assertRejected(await post(testApp, 'refresh', { cookie: device.refreshToken }), 401, unauthorized);
  await rotate(testApp, other.refreshToken);

  // 교체되기 전의 토큰으로 로그아웃해도 로그인이 지워진다
  const stale = await logIn(testApp);
  const current = await rotate(testApp, stale.refreshToken);
  assert.equal((await post(testApp, 'logout', { cookie: stale.refreshToken })).status, 204);
  await assertRejected(await post(testApp, 'refresh', { cookie: current }), 401, unauthorized);
  const logins = await readRows(testApp.pool, 'logins');
  assert.deepEqual(logins.map((login) => login.id), [loginIdOf(other)]);
});

test('FR-01 다른 주소의 로그인, 갱신, 로그아웃은 403이다', async (t) => {
  const testApp = await useApp(t);
  // 가입은 Origin 없이 된다
  assert.equal((await signUp(testApp.url)).status, 204);
  const { refreshToken } = await logIn(testApp);
  const before = await readRows(testApp.pool, 'logins');

  for (const origin of ['http://other.example', null]) {
    for (const path of ['login', 'refresh', 'logout'] as const) {
      const body = path === 'login' ? credentials : undefined;
      const response = await post(testApp, path, { origin, body, cookie: refreshToken });
      await assertRejected(response, 403, forbiddenOrigin, `${path} ${origin}`);
    }
  }
  assert.deepEqual(await readRows(testApp.pool, 'logins'), before);
});

test('FR-01 갱신 쿠키의 속성을 정하고 COOKIE_SECURE가 true이면 Secure를 붙인다', async (t) => {
  for (const cookieSecure of [false, true]) {
    const testApp = await useApp(t, { cookieSecure });
    assert.equal((await signUp(testApp.url)).status, 204);
    const assertAttributes = (response: Response, maxAge: number) => {
      const [, ...attributes] = response.headers.getSetCookie()[0].split('; ');
      const label = `${response.url} secure=${cookieSecure}`;
      // Expires는 실제 시각으로 붙으므로 비교하지 않는다
      assert.deepEqual(attributes.filter((attribute) => !attribute.startsWith('Expires=')).sort(),
        ['HttpOnly', `Max-Age=${maxAge}`, 'Path=/api/auth', 'SameSite=Lax', ...(cookieSecure ? ['Secure'] : [])], label);
    };

    const loggedIn = await post(testApp, 'login', { body: credentials });
    assertAttributes(loggedIn, 604_800);
    const refreshed = await post(testApp, 'refresh', { cookie: readCookie(loggedIn) });
    assertAttributes(refreshed, 604_800);
    assertAttributes(await post(testApp, 'logout', { cookie: readCookie(refreshed) }), 0);
  }
});

test('FR-01 비밀번호와 갱신 토큰의 원문을 저장하지 않고 해시를 응답에 넣지 않는다', async (t) => {
  const testApp = await useApp(t);
  const responses = [await signUp(testApp.url), await signUp(testApp.url, { email: 'other@example.com' })];
  const loggedIn = await post(testApp, 'login', { body: credentials });
  const first = readCookie(loggedIn);
  const refreshed = await post(testApp, 'refresh', { cookie: first });
  const second = readCookie(refreshed);
  for (const response of [...responses, loggedIn, refreshed]) {
    assert.doesNotMatch(await response.text(), /scrypt\$|passwordHash|password_hash/);
  }

  const users = await readRows(testApp.pool, 'users');
  const stored = JSON.stringify([users, await readRows(testApp.pool, 'logins')]);
  for (const secret of [credentials.password, first, second]) assert.ok(!stored.includes(secret));
  assert.equal(users.length, 2);
  for (const user of users) assert.match(user.password_hash, /^scrypt\$/);
  assert.notEqual(users[0].password_hash, users[1].password_hash);
});

test('O-11 인증의 업무 사건은 ID만 로그에 남긴다', async (t) => {
  const testApp = await useApp(t);
  const lines: string[] = [];
  for (const method of ['log', 'error'] as const) {
    t.mock.method(console, method, (...values: unknown[]) => { lines.push(format(...values)); });
  }

  await signUp(testApp.url);
  await signUp(testApp.url);
  await post(testApp, 'login', { body: { ...credentials, password: 'wrong#2027' } });
  await post(testApp, 'login', { body: { ...credentials, email: 'nobody@example.com' } });
  const first = await logIn(testApp);
  const second = await rotate(testApp, first.refreshToken);
  passTime(30_001);
  await post(testApp, 'refresh', { cookie: first.refreshToken });
  const again = await logIn(testApp);
  await post(testApp, 'logout', { cookie: again.refreshToken });
  await post(testApp, 'logout', { cookie: again.refreshToken });

  const [{ id: userId }] = await readRows(testApp.pool, 'users');
  await t.waitFor(() => assert.deepEqual(lines.filter((line) => line.startsWith('[event]')), [
    `[event] signedUp userId=${userId}`,
    `[event] loginFailed userId=${userId}`,
    '[event] loginFailed',
    `[event] loggedIn userId=${userId} loginId=${loginIdOf(first)}`,
    `[event] refreshTokenReused userId=${userId} loginId=${loginIdOf(first)}`,
    `[event] loggedIn userId=${userId} loginId=${loginIdOf(again)}`,
    `[event] loggedOut userId=${userId} loginId=${loginIdOf(again)}`,
  ]));
  const output = lines.join('\n');
  const secrets = ['@example.com', '지민', credentials.password, 'wrong#2027',
    first.accessToken, first.refreshToken, second, again.accessToken, again.refreshToken];
  for (const secret of secrets) assert.ok(!output.includes(secret));
});

test('FR-19 내 정보를 조회하고 관리자로 바꾸면 같은 토큰에 바로 반영된다', async (t) => {
  const testApp = await useAccount(t);
  const { accessToken } = await logIn(testApp);
  const assertAccount = async (isAdmin: boolean) => {
    const response = await getAccount(testApp, accessToken);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { email: credentials.email, displayName: '지민', isAdmin });
  };

  await assertAccount(false);
  await testApp.pool.query('UPDATE users SET is_admin = true');
  await assertAccount(true);
});

test('FR-20 재설정하면 새 비밀번호로만 로그인된다', async (t) => {
  const testApp = await useAccount(t);
  const { accessToken } = await logIn(testApp);

  const response = await resetPassword(testApp, accessToken, validReset);
  assert.equal(response.status, 204);
  assert.equal(await response.text(), '');
  assert.deepEqual(response.headers.getSetCookie(), []);

  assert.equal((await logInWith(testApp, newPassword)).status, 200);
  await assertRejected(await logInWith(testApp, credentials.password), 400, loginFailure);
  const [user] = await readRows(testApp.pool, 'users');
  assert.match(user.password_hash, /^scrypt\$/);
  for (const secret of [credentials.password, newPassword]) assert.ok(!JSON.stringify(user).includes(secret));
});

test('FR-20 현재 비밀번호가 틀리거나 새 비밀번호가 규칙에 어긋나면 400이고 그대로다', async (t) => {
  const testApp = await useAccount(t);
  const { accessToken } = await logIn(testApp);
  await logIn(testApp);
  const readState = async () => [await readRows(testApp.pool, 'users'), await readRows(testApp.pool, 'logins')];
  const before = await readState();

  const currentPassword = credentials.password;
  const rejected: [body: unknown, expected: unknown][] = [
    [{ currentPassword: 'plan#2028', newPassword }, wrong],
    [{ currentPassword, newPassword: 'mcalendar27' },
      { fieldErrors: { newPassword: '8~11자 비밀번호에는 영문, 숫자, 특수문자를 모두 넣으세요.' } }],
    [{ currentPassword, newPassword: 'mcalendar 2027' },
      { fieldErrors: { newPassword: '영문, 숫자, 키보드 특수문자만 쓸 수 있습니다. 공백과 한글을 빼고 입력하세요.' } }],
    [{}, { fieldErrors: { currentPassword: wrongCurrentPassword, newPassword: '비밀번호는 8~64자로 입력하세요.' } }],
    [undefined, badRequest],
  ];
  for (const [body, expected] of rejected) {
    await assertRejected(await resetPassword(testApp, accessToken, body), 400, expected, JSON.stringify(body));
  }
  assert.deepEqual(await readState(), before);
});

test('FR-20 재설정하면 지금 기기만 남고 다른 기기의 갱신은 401이다', async (t) => {
  const testApp = await useAccount(t);
  assert.equal((await signUp(testApp.url, { email: 'other@example.com' })).status, 204);
  const current = await logIn(testApp);
  const other = await logIn(testApp);
  const stranger = await logIn(testApp, 'other@example.com');
  const rotated = await rotate(testApp, current.refreshToken);

  // 갱신하기 전에 받은 액세스 토큰도 같은 기기이다
  assert.equal((await resetPassword(testApp, current.accessToken, validReset)).status, 204);

  const logins = await readRows(testApp.pool, 'logins');
  assert.deepEqual(logins.map((login) => login.id), [loginIdOf(current), loginIdOf(stranger)]);
  await rotate(testApp, rotated);
  await assertRejected(await post(testApp, 'refresh', { cookie: other.refreshToken }), 401, unauthorized);
  await rotate(testApp, stranger.refreshToken);
  // O-18: 액세스 토큰은 만료까지 유효하다
  assert.equal((await getAccount(testApp, other.accessToken)).status, 200);
});

test('FR-20 다른 기기의 로그인을 지우지 못하면 비밀번호도 바꾸지 않는다', async (t) => {
  const testApp = await useAccount(t);
  const { accessToken } = await logIn(testApp);
  await logIn(testApp);
  const readState = async () => [await readRows(testApp.pool, 'users'), await readRows(testApp.pool, 'logins')];
  const before = await readState();

  breakQueries(t, 'DELETE FROM logins', 'logins');
  assert.equal((await resetPassword(testApp, accessToken, validReset)).status, 500);
  assert.deepEqual(await readState(), before);
});

test('FR-20 동시에 두 번 재설정하면 하나만 성공한다', { timeout: 30_000 }, async (t) => {
  const testApp = await useAccount(t);
  const devices = [await logIn(testApp), await logIn(testApp)];
  const passwords = ['first#2027', 'second#2027'];
  await warmPool(testApp, 2);

  const responses = await Promise.all(devices.map((device, index) => resetPassword(
    testApp, device.accessToken, { currentPassword: credentials.password, newPassword: passwords[index] })));
  assert.deepEqual(responses.map((response) => response.status).sort(), [204, 400]);
  const winner = responses[0].status === 204 ? 0 : 1;
  assert.deepEqual(await responses[1 - winner].json(), wrong);

  const logins = await readRows(testApp.pool, 'logins');
  assert.deepEqual(logins.map((login) => login.id), [loginIdOf(devices[winner])]);
  assert.equal((await logInWith(testApp, passwords[winner])).status, 200);
  await assertRejected(await logInWith(testApp, passwords[1 - winner]), 400, loginFailure);
});

test('FR-20 로그인을 확인하는 사이에 재설정하면 옛 비밀번호의 로그인을 만들지 않는다', { timeout: 30_000 }, async (t) => {
  const testApp = await useAccount(t);
  const device = await logIn(testApp);
  let resetStatus: number | undefined;
  // 로그인이 비밀번호를 확인하고 트랜잭션을 열기 직전에 재설정을 끝낸다
  holdFirstQuery(t, 'BEGIN', async (run) => {
    resetStatus = (await resetPassword(testApp, device.accessToken, validReset)).status;
    return run();
  });

  await assertRejected(await logInWith(testApp, credentials.password), 400, loginFailure);
  assert.equal(resetStatus, 204);
  const logins = await readRows(testApp.pool, 'logins');
  assert.deepEqual(logins.map((login) => login.id), [loginIdOf(device)]);
});

test('FR-20 로그인을 등록하는 사이에 재설정하면 그 로그인도 지운다', { timeout: 30_000 }, async (t) => {
  const testApp = await useAccount(t);
  const device = await logIn(testApp);
  let reset: Promise<Response> | undefined;
  // 로그인 행을 넣고 커밋하기 전에 재설정을 보내, 재설정이 잠금을 기다리는 것을 확인한 뒤 커밋한다
  holdFirstQuery(t, 'INSERT INTO logins', async (run) => {
    const result = await run();
    reset = resetPassword(testApp, device.accessToken, validReset);
    await waitForLock(t, testApp.pool);
    return result;
  });

  const loggedIn = await logInWith(testApp, credentials.password);
  assert.equal(loggedIn.status, 200);
  assert.ok(reset, '로그인 행을 등록하지 않았습니다.');
  assert.equal((await reset).status, 204);
  const logins = await readRows(testApp.pool, 'logins');
  assert.deepEqual(logins.map((login) => login.id), [loginIdOf(device)]);
  await assertRejected(await post(testApp, 'refresh', { cookie: readCookie(loggedIn) }), 401, unauthorized);
});

test('BR-01 내 정보와 재설정은 토큰이 없거나 사용자가 없으면 401이다', async (t) => {
  const testApp = await useAccount(t);
  const assertBothRejected = async (accessToken: string | undefined, label: string) => {
    await assertRejected(await getAccount(testApp, accessToken), 401, unauthorized, label);
    await assertRejected(await resetPassword(testApp, accessToken, validReset), 401, unauthorized, label);
  };

  await assertBothRejected(undefined, '토큰 없음');
  const { accessToken } = await logIn(testApp);
  await resetDatabase(testApp.pool);
  await assertBothRejected(accessToken, '사용자 없음');
});

test('O-11 비밀번호 재설정은 ID만 로그에 남긴다', async (t) => {
  const testApp = await useAccount(t);
  const tokens = await logIn(testApp);
  const [{ id: userId }] = await readRows(testApp.pool, 'users');
  const lines: string[] = [];
  for (const method of ['log', 'error'] as const) {
    t.mock.method(console, method, (...values: unknown[]) => { lines.push(format(...values)); });
  }

  const failed = await resetPassword(testApp, tokens.accessToken, { currentPassword: 'wrong#2027', newPassword });
  assert.equal(failed.status, 400);
  assert.equal((await resetPassword(testApp, tokens.accessToken, validReset)).status, 204);

  await t.waitFor(() => assert.deepEqual(lines.filter((line) => line.startsWith('[event]')), [
    `[event] passwordReset userId=${userId} loginId=${loginIdOf(tokens)}`,
  ]));
  const output = lines.join('\n');
  for (const secret of [credentials.password, newPassword, 'wrong#2027', tokens.accessToken]) {
    assert.ok(!output.includes(secret));
  }
});

const forbidden = { message: '관리자만 볼 수 있는 화면입니다.' };

const getStats = (testApp: TestApp, accessToken?: string) =>
  request(testApp, 'GET', '/api/admin/stats', { accessToken });

const setAdmin = (pool: Pool, isAdmin: boolean) =>
  pool.query('UPDATE users SET is_admin = $2 WHERE email = $1', [credentials.email, isAdmin]);

async function assertStats(testApp: TestApp, accessToken: string, userCount: number, averageScheduleCount: number) {
  const response = await getStats(testApp, accessToken);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(),
    { userCount, userCountTarget: 1000, averageScheduleCount, averageScheduleCountTarget: 10 });
}

async function addSchedule(testApp: TestApp, accessToken: string, recurrence = 'none'): Promise<number> {
  const body = { title: '자료 정리', startDate: '2027-01-13', endDate: '2027-01-14', recurrence };
  const response = await request(testApp, 'POST', '/api/schedules', { accessToken, body });
  assert.equal(response.status, 201);
  return ((await response.json()) as { id: number }).id;
}

async function signUpOthers(testApp: TestApp, emails: string[]) {
  for (const email of emails) assert.equal((await signUp(testApp.url, { email })).status, 204, email);
}

test('FR-19 관리자는 사용자 수와 평균 일정 수를 목표와 함께 본다', { timeout: 30_000 }, async (t) => {
  const testApp = await useAccount(t);
  // third와 fourth는 일정이 0건이다
  await signUpOthers(testApp, ['other@example.com', 'third@example.com', 'fourth@example.com']);
  await setAdmin(testApp.pool, true);
  const { accessToken } = await logIn(testApp);
  const { accessToken: otherToken } = await logIn(testApp, 'other@example.com');

  const id = await addSchedule(testApp, accessToken, 'weekly');
  for (const token of [accessToken, accessToken, accessToken, otherToken, otherToken]) {
    await addSchedule(testApp, token);
  }
  await assertStats(testApp, accessToken, 4, 1.5);

  assert.equal((await request(testApp, 'DELETE', `/api/schedules/${id}`, { accessToken })).status, 204);
  await assertStats(testApp, accessToken, 4, 1.25);
});

test('FR-19 평균은 소수 둘째 자리까지 반올림한다', async (t) => {
  const testApp = await useAccount(t);
  await signUpOthers(testApp, ['other@example.com', 'third@example.com']);
  await setAdmin(testApp.pool, true);
  const { accessToken } = await logIn(testApp);

  await assertStats(testApp, accessToken, 3, 0);
  await addSchedule(testApp, accessToken);
  await assertStats(testApp, accessToken, 3, 0.33);
  await addSchedule(testApp, accessToken);
  await assertStats(testApp, accessToken, 3, 0.67);
});

test('BR-24 관리자가 아니면 403이고 통계가 없다', async (t) => {
  const testApp = await useAccount(t);
  const { accessToken } = await logIn(testApp);
  await assertRejected(await getStats(testApp, accessToken), 403, forbidden);
  await setAdmin(testApp.pool, true);
  await assertStats(testApp, accessToken, 1, 0);
  await setAdmin(testApp.pool, false);
  await assertRejected(await getStats(testApp, accessToken), 403, forbidden);
});

test('BR-01 통계는 토큰이 없거나 사용자가 없으면 401이다', async (t) => {
  const testApp = await useAccount(t);
  await setAdmin(testApp.pool, true);
  await assertRejected(await getStats(testApp), 401, unauthorized, '토큰 없음');
  const { accessToken } = await logIn(testApp);
  await resetDatabase(testApp.pool);
  await assertRejected(await getStats(testApp, accessToken), 401, unauthorized, '사용자 없음');
});
