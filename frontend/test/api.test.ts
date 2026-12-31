import assert from 'node:assert/strict';
import { afterEach, beforeEach, test, type TestContext } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import * as api from '../src/api.ts';
import type { Account } from '../src/api.ts';

const BASE = 'http://api.test';
const DEFAULT_MESSAGE = '처리하지 못했습니다. 연결을 확인하고 다시 시도하세요.';
const EMAIL = 'jimin@example.com';
const PASSWORD = 'plan#2027';
const account: Account = { email: EMAIL, displayName: '지민', isAdmin: false };
const LOST = { message: '로그인이 필요합니다. 다시 로그인하세요.' };

// 요청을 붙잡아 두고 시험이 순서대로 응답을 풀어 준다
function fakeServer() {
  type Call = {
    url: string; method: string; init: RequestInit; headers: Headers;
    reply(status: number, body?: unknown): void; raw(status: number, body: string): void; fail(): void;
  };
  const calls: Call[] = [];
  let taken = 0;
  globalThis.fetch = (input, init = {}) => {
    const { promise, resolve, reject } = Promise.withResolvers<Response>();
    calls.push({
      url: String(input), method: init.method ?? 'GET', init, headers: new Headers(init.headers),
      reply: (status, body) => resolve(new Response(body === undefined ? null : JSON.stringify(body),
        { status, headers: body === undefined ? {} : { 'Content-Type': 'application/json' } })),
      raw: (status, body) => resolve(new Response(body, { status, headers: { 'Content-Type': 'text/html' } })),
      fail: () => reject(new TypeError('fetch failed')),
    });
    return promise;
  };
  const drain = async () => { for (let i = 0; i < 20; i++) await setImmediate(); };
  return {
    calls,
    async next(path?: string) {
      if (calls.length <= taken) await drain();
      const call = calls[taken];
      assert.ok(call, `기대한 요청이 오지 않았다 ${path ?? ''}`);
      taken++;
      if (path) assert.equal(`${call.method} ${call.url}`, path.replace(' ', ` ${BASE}`));
      return call;
    },
    // 더 온 요청이 없어야 한다
    async quiet() {
      await drain();
      assert.deepEqual(calls.slice(taken).map((c) => `${c.method} ${c.url}`), []);
    },
    abort() { for (const call of calls) call.fail(); },
  };
}

const LOGIN = 'POST /api/auth/login';
const REFRESH = 'POST /api/auth/refresh';
const LOGOUT = 'POST /api/auth/logout';
const ACCOUNT = 'GET /api/account';

let server: ReturnType<typeof fakeServer>;

beforeEach(async () => {
  // 모듈에 남은 토큰을 비운다
  globalThis.fetch = async () => new Response(null, { status: 204 });
  await api.logOut();
  server = fakeServer();
});
afterEach(() => server.abort());

async function logInAs(token: string) {
  const done = api.logIn(EMAIL, PASSWORD);
  (await server.next(LOGIN)).reply(200, { accessToken: token });
  await done;
}

// 거부될 요청은 응답을 풀기 전에 붙잡아야 처리되지 않은 거부가 되지 않는다
function rejection(promise: Promise<unknown>) {
  return promise.then(
    () => assert.fail('거부되어야 한다'),
    (error: unknown) => {
      assert.ok(error instanceof api.ApiError, `ApiError가 아니다: ${String(error)}`);
      return error;
    },
  );
}

function watchLoginLost(t: TestContext) {
  const listener = t.mock.fn();
  t.after(api.onLoginLost(listener));
  return () => listener.mock.callCount();
}

const bearer = (call: { headers: Headers }) => call.headers.get('Authorization');

// 다음 요청이 갱신 없이 이 토큰으로 나가는지 본다
async function assertToken(token: string) {
  const result = api.getAccount();
  const call = await server.next(ACCOUNT);
  assert.equal(bearer(call), `Bearer ${token}`);
  call.reply(200, account);
  assert.deepEqual(await result, account);
}

// 다음 요청이 갱신부터 시작하는지, 곧 토큰이 없는지 본다
async function assertNoToken() {
  const result = api.getAccount();
  (await server.next(REFRESH)).reply(200, { accessToken: 'fresh' });
  const call = await server.next(ACCOUNT);
  assert.equal(bearer(call), 'Bearer fresh');
  call.reply(200, account);
  assert.deepEqual(await result, account);
}

test('L-13 토큰과 갱신은 내보내지 않는다', () => {
  assert.deepEqual(Object.keys(api).sort(), [
    'ApiError', 'approveShareRequest', 'createCategory', 'createSchedule', 'deleteCategory', 'deleteSchedule',
    'getAccount', 'getCalendar', 'getCategories', 'getCategoryDeletion', 'getFilters', 'getSchedule', 'getSchedules',
    'getShares', 'getStats', 'logIn', 'logOut', 'moveSchedule', 'onLoginLost', 'rejectShareRequest', 'requestShare',
    'resetPassword', 'setCompletion', 'signUp', 'stopSharing', 'unsubscribe', 'updateSchedule',
  ]);
});

test('L-13 로그인은 쿠키를 받고 이후 요청은 액세스 토큰만 보낸다', async () => {
  const done = api.logIn(EMAIL, PASSWORD);
  const login = await server.next(LOGIN);
  assert.equal(login.init.credentials, 'include');
  assert.equal(login.headers.get('Content-Type'), 'application/json');
  assert.equal(bearer(login), null);
  assert.deepEqual(JSON.parse(String(login.init.body)), { email: EMAIL, password: PASSWORD });
  login.reply(200, { accessToken: 't1' });
  assert.equal(await done, undefined);

  const result = api.getAccount();
  const call = await server.next(ACCOUNT);
  assert.equal(bearer(call), 'Bearer t1');
  assert.notEqual(call.init.credentials, 'include');
  assert.equal(call.headers.get('Content-Type'), null);
  assert.equal(call.init.body ?? null, null);
  call.reply(200, account);
  assert.deepEqual(await result, account);
});

test('N-11 로그인 실패는 서버 문구를 주고 갱신하지 않으며 앞의 토큰을 유지한다', async (t) => {
  const lost = watchLoginLost(t);
  await logInAs('t1');
  for (const status of [400, 401]) {
    const failed = rejection(api.logIn(EMAIL, 'wrong'));
    (await server.next(LOGIN)).reply(status, { message: '이메일 또는 비밀번호가 맞지 않습니다.' });
    await server.quiet();
    const error = await failed;
    assert.equal(error.status, status);
    assert.equal(error.message, '이메일 또는 비밀번호가 맞지 않습니다.');
  }
  assert.equal(lost(), 0);
  await assertToken('t1');
});

test('L-13 토큰이 없으면 갱신한 뒤 요청한다', async () => {
  const result = api.getAccount();
  const refresh = await server.next(REFRESH);
  assert.equal(refresh.init.credentials, 'include');
  assert.equal(bearer(refresh), null);
  assert.equal(refresh.headers.get('Content-Type'), null);
  assert.equal(refresh.init.body ?? null, null);
  await server.quiet();
  refresh.reply(200, { accessToken: 't1' });
  const call = await server.next(ACCOUNT);
  assert.equal(bearer(call), 'Bearer t1');
  call.reply(200, account);
  assert.deepEqual(await result, account);
});

test('L-13 토큰 없이 동시에 온 요청도 갱신은 한 번이다', async () => {
  const results = Promise.all([api.getAccount(), api.getAccount(), api.getAccount()]);
  const refresh = await server.next(REFRESH);
  await server.quiet();
  refresh.reply(200, { accessToken: 't1' });
  for (let i = 0; i < 3; i++) (await server.next(ACCOUNT)).reply(200, account);
  assert.deepEqual(await results, [account, account, account]);
  await server.quiet();
});

test('L-13 동시에 401을 받아도 갱신은 한 번이고 모두 새 토큰으로 성공한다', async (t) => {
  const lost = watchLoginLost(t);
  await logInAs('t1');
  const results = Promise.all([api.getAccount(), api.getAccount(), api.getAccount()]);
  const first = [await server.next(ACCOUNT), await server.next(ACCOUNT), await server.next(ACCOUNT)];
  for (const call of first) call.reply(401, LOST);
  const refresh = await server.next(REFRESH);
  await server.quiet();
  refresh.reply(200, { accessToken: 't2' });
  for (let i = 0; i < 3; i++) {
    const retry = await server.next(ACCOUNT);
    assert.equal(bearer(retry), 'Bearer t2');
    retry.reply(200, account);
  }
  assert.deepEqual(await results, [account, account, account]);
  await server.quiet();
  assert.equal(server.calls.length, 1 + 7);
  assert.equal(lost(), 0);
});

test('L-13 갱신이 끝난 뒤 온 옛 토큰의 401은 갱신하지 않고 새 토큰으로 다시 보낸다', async () => {
  await logInAs('t1');
  const early = api.getAccount();
  const late = api.getAccount();
  const earlyCall = await server.next(ACCOUNT);
  const lateCall = await server.next(ACCOUNT);
  earlyCall.reply(401, LOST);
  (await server.next(REFRESH)).reply(200, { accessToken: 't2' });
  (await server.next(ACCOUNT)).reply(200, account);
  await early;

  lateCall.reply(401, LOST);
  const retry = await server.next(ACCOUNT);
  assert.equal(bearer(retry), 'Bearer t2');
  retry.reply(200, account);
  assert.deepEqual(await late, account);
  await server.quiet();
});

test('L-13 갱신이 401이면 기다리던 요청이 모두 401로 거부되고 한 번만 알린다', async (t) => {
  const lost = watchLoginLost(t);
  await logInAs('t1');
  const failed = [1, 2, 3].map(() => rejection(api.getAccount()));
  const first = [await server.next(ACCOUNT), await server.next(ACCOUNT), await server.next(ACCOUNT)];
  for (const call of first) call.reply(401, LOST);
  (await server.next(REFRESH)).reply(401, LOST);
  await server.quiet();
  for (const error of await Promise.all(failed)) assert.equal(error.status, 401);
  assert.equal(lost(), 1);
  await assertNoToken();
});

test('L-13 화면을 처음 열 때 갱신이 401이면 요청을 보내지 않고 알린다', async (t) => {
  const lost = watchLoginLost(t);
  const failed = rejection(api.getAccount());
  (await server.next(REFRESH)).reply(401, LOST);
  await server.quiet();
  assert.equal((await failed).status, 401);
  assert.equal(lost(), 1);
});

const refreshFailures = [
  ['500', 500, (call: { reply(status: number, body: unknown): void }) => call.reply(500, { message: '서버 오류' }), '서버 오류'],
  ['403', 403, (call: { reply(status: number, body: unknown): void }) => call.reply(403, { message: '허용하지 않은 주소' }), '허용하지 않은 주소'],
  ['네트워크 오류', null, (call: { fail(): void }) => call.fail(), DEFAULT_MESSAGE],
] as const;

for (const [name, status, respond, message] of refreshFailures) {
  test(`N-11 갱신이 ${name}이면 로그인을 유지하고 다음 요청이 다시 갱신한다`, async (t) => {
    const lost = watchLoginLost(t);
    await logInAs('t1');
    const failed = [rejection(api.getAccount()), rejection(api.getAccount())];
    const first = [await server.next(ACCOUNT), await server.next(ACCOUNT)];
    for (const call of first) call.reply(401, LOST);
    respond(await server.next(REFRESH));
    await server.quiet();
    for (const error of await Promise.all(failed)) {
      assert.equal(error.status, status);
      assert.equal(error.message, message);
    }
    assert.equal(lost(), 0);

    const result = api.getAccount();
    const call = await server.next(ACCOUNT);
    assert.equal(bearer(call), 'Bearer t1');
    call.reply(401, LOST);
    (await server.next(REFRESH)).reply(200, { accessToken: 't2' });
    (await server.next(ACCOUNT)).reply(200, account);
    assert.deepEqual(await result, account);
  });
}

test('N-11 토큰 없이 갱신에 실패한 뒤의 요청은 다시 갱신한다', async () => {
  const failed = rejection(api.getAccount());
  (await server.next(REFRESH)).fail();
  await server.quiet();
  assert.equal((await failed).status, null);
  await assertNoToken();
});

test('L-13 다시 보낸 요청도 401이면 다시 갱신하지 않고 로그인이 풀린다', async (t) => {
  const lost = watchLoginLost(t);
  await logInAs('t1');
  const failed = rejection(api.getAccount());
  (await server.next(ACCOUNT)).reply(401, LOST);
  (await server.next(REFRESH)).reply(200, { accessToken: 't2' });
  (await server.next(ACCOUNT)).reply(401, LOST);
  await server.quiet();
  assert.equal((await failed).status, 401);
  assert.equal(lost(), 1);
  await assertNoToken();
});

const lateRefreshes = [['성공', 200, { accessToken: 't2' }], ['401', 401, LOST]] as const;

for (const [name, status, body] of lateRefreshes) {
  test(`L-13 갱신 중에 로그아웃하면 늦게 온 갱신 ${name}은 버리고 다시 보내지 않는다`, async (t) => {
    const lost = watchLoginLost(t);
    await logInAs('t1');
    const failed = rejection(api.getAccount());
    (await server.next(ACCOUNT)).reply(401, LOST);
    const refresh = await server.next(REFRESH);
    const loggedOut = api.logOut();
    (await server.next(LOGOUT)).reply(204);
    await loggedOut;
    refresh.reply(status, body);
    await server.quiet();
    assert.equal((await failed).status, 401);
    assert.equal(lost(), 0);
    await assertNoToken();
  });
}

test('L-13 401을 기다리는 동안 로그아웃하면 갱신도 다시 보내기도 하지 않는다', async (t) => {
  const lost = watchLoginLost(t);
  await logInAs('t1');
  const failed = rejection(api.getAccount());
  const call = await server.next(ACCOUNT);
  const loggedOut = api.logOut();
  (await server.next(LOGOUT)).reply(204);
  await loggedOut;
  call.reply(401, LOST);
  await server.quiet();
  assert.equal((await failed).status, 401);
  assert.equal(lost(), 0);
});

test('L-13 401을 기다리는 동안 다른 사용자가 로그인하면 그 토큰으로 다시 보내지 않는다', async (t) => {
  const lost = watchLoginLost(t);
  await logInAs('t1');
  const failed = rejection(api.getAccount());
  const call = await server.next(ACCOUNT);
  await logInAs('other');
  call.reply(401, LOST);
  await server.quiet();
  assert.equal((await failed).status, 401);
  assert.equal(lost(), 0);
  await assertToken('other');
});

test('L-13 갱신 중에 다른 사용자가 로그인하면 늦은 갱신 결과를 버린다', async (t) => {
  const lost = watchLoginLost(t);
  await logInAs('t1');
  const failed = rejection(api.getAccount());
  (await server.next(ACCOUNT)).reply(401, LOST);
  const refresh = await server.next(REFRESH);
  await logInAs('other');
  refresh.reply(200, { accessToken: 't2' });
  await server.quiet();
  assert.equal((await failed).status, 401);
  assert.equal(lost(), 0);
  await assertToken('other');
});

test('L-13 첫 갱신을 기다리던 요청은 그사이 로그인한 사용자의 토큰으로 나가지 않는다', async () => {
  const failed = rejection(api.getAccount());
  const refresh = await server.next(REFRESH);
  await logInAs('other');
  refresh.reply(200, { accessToken: 't1' });
  await server.quiet();
  assert.equal((await failed).status, 401);
  await assertToken('other');
});

test('L-13 로그아웃하면 토큰을 버리고 알리지 않는다', async (t) => {
  const lost = watchLoginLost(t);
  await logInAs('t1');
  const done = api.logOut();
  const call = await server.next(LOGOUT);
  assert.equal(call.init.credentials, 'include');
  assert.equal(bearer(call), null);
  assert.equal(call.headers.get('Content-Type'), null);
  assert.equal(call.init.body ?? null, null);
  call.reply(204);
  assert.equal(await done, undefined);
  assert.equal(lost(), 0);
  await assertNoToken();
});

test('N-11 로그아웃이 실패하면 거부되고 로그인을 유지한다', async (t) => {
  const lost = watchLoginLost(t);
  await logInAs('t1');
  for (const respond of [
    (call: { reply(status: number, body: unknown): void; fail(): void }) => call.reply(500, { message: '서버 오류' }),
    (call: { fail(): void }) => call.fail(),
  ]) {
    const failed = rejection(api.logOut());
    respond(await server.next(LOGOUT));
    await server.quiet();
    await failed;
    await assertToken('t1');
  }
  assert.equal(lost(), 0);
});

test('N-11 ApiError는 Error이고 fieldErrors의 기본값은 빈 객체이다', () => {
  const error = new api.ApiError(null, '문구');
  assert.ok(error instanceof Error);
  assert.deepEqual([error.status, error.message, error.fieldErrors], [null, '문구', {}]);
});

const errorCases: [string, number, string, string, Record<string, string>][] = [
  ['서버 문구', 409, '{"message":"이미 있습니다."}', '이미 있습니다.', {}],
  ['칸별 오류', 400, '{"fieldErrors":{"email":"형식이 아닙니다."}}', '', { email: '형식이 아닙니다.' }],
  ['문구 없는 오류', 500, '{}', DEFAULT_MESSAGE, {}],
  ['JSON이 아닌 오류', 502, '<h1>Bad Gateway</h1>', DEFAULT_MESSAGE, {}],
  ['본문 없는 오류', 503, '', DEFAULT_MESSAGE, {}],
  ['JSON이 아닌 200', 200, '<!doctype html>', DEFAULT_MESSAGE, {}],
];

for (const [name, status, body, message, fieldErrors] of errorCases) {
  test(`N-11 ${name}(${status})는 ApiError로 바꾼다`, async () => {
    await logInAs('t1');
    for (const [path, request] of [[LOGIN, () => api.logIn(EMAIL, PASSWORD)], [ACCOUNT, () => api.getAccount()]] as const) {
      const failed = rejection(request());
      (await server.next(path)).raw(status, body);
      await server.quiet();
      const error = await failed;
      assert.deepEqual([error.status, error.message, error.fieldErrors], [status, message, fieldErrors]);
    }
    await assertToken('t1');
  });
}

test('N-11 응답을 받지 못하면 status가 null인 ApiError이다', async () => {
  await logInAs('t1');
  const failed = rejection(api.getAccount());
  (await server.next(ACCOUNT)).fail();
  await server.quiet();
  const error = await failed;
  assert.deepEqual([error.status, error.message, error.fieldErrors], [null, DEFAULT_MESSAGE, {}]);
});

test('L-13 해제한 리스너는 부르지 않는다', async (t) => {
  const kept = watchLoginLost(t);
  const removed = t.mock.fn();
  api.onLoginLost(removed)();
  const failed = rejection(api.getAccount());
  (await server.next(REFRESH)).reply(401, LOST);
  await failed;
  assert.equal(removed.mock.callCount(), 0);
  assert.equal(kept(), 1);
});

// 로그인, 401, 갱신 401, 연결 실패를 차례로 일으킨다
async function loseLogin() {
  await logInAs('secret-token');
  const failed = rejection(api.getAccount());
  (await server.next(ACCOUNT)).reply(401, LOST);
  (await server.next(REFRESH)).reply(401, LOST);
  await failed;
  const offline = rejection(api.logOut());
  (await server.next(LOGOUT)).fail();
  await offline;
}

test('O-11 개발 로그는 메서드, 경로, 결과, 시간만 남긴다', async (t) => {
  const log = t.mock.method(console, 'log', () => {});
  t.after(() => { process.env.DEV = ''; });
  process.env.DEV = 'true';
  await loseLogin();
  const lines = log.mock.calls.map((call) => {
    assert.equal(call.arguments.length, 1);
    return String(call.arguments[0]);
  });
  assert.deepEqual(lines.map((line) => line.replace(/ \d+ms$/, ' Nms')), [
    '[api] POST /api/auth/login 200 Nms',
    '[api] GET /api/account 401 Nms',
    '[api] POST /api/auth/refresh 401 Nms',
    '[api] 로그인이 풀림',
    '[api] POST /api/auth/logout 연결 실패 Nms',
  ]);
  for (const secret of [EMAIL, PASSWORD, 'secret-token', LOST.message]) {
    assert.ok(!lines.join('\n').includes(secret), `로그에 ${secret}이 있다`);
  }
});

test('O-11 개발 환경이 아니면 로그를 남기지 않는다', async (t) => {
  const log = t.mock.method(console, 'log', () => {});
  await loseLogin();
  assert.equal(log.mock.callCount(), 0);
});

const input: api.ScheduleInput = {
  title: '주간 보고', startDate: '2027-01-04', endDate: '2027-01-04',
  startTime: null, endTime: null, categoryId: 4, recurrence: 'weekly',
};
const saved = { id: 7, ...input, categoryName: '업무' };
const moved = { startDate: '2027-01-05', droppedDate: '2027-01-12', hasOccurrence: true, nextOccurrenceDate: '2027-01-12' };
const deletion = { scheduleCount: 2, sharedWith: [], endsShareWith: [], defaultSharedWith: [] };
const shares = { receivedRequests: [], sentRequests: [], subscribers: [], owners: [] };

type Endpoint = {
  name: string; run(): Promise<unknown>; method: string; path: string;
  query?: Record<string, string>; body?: unknown; status?: number; reply?: unknown;
};

// status와 reply가 없으면 204이다
const endpoints: Endpoint[] = [
  { name: 'resetPassword', run: () => api.resetPassword({ currentPassword: PASSWORD, newPassword: 'mcalendar2027' }),
    method: 'POST', path: '/api/account/password', body: { currentPassword: PASSWORD, newPassword: 'mcalendar2027' } },
  { name: 'getCategories', run: () => api.getCategories(), method: 'GET', path: '/api/categories',
    reply: [{ id: 1, name: '기본', isDefault: true }] },
  { name: 'createCategory', run: () => api.createCategory('업무'), method: 'POST', path: '/api/categories',
    body: { name: '업무' }, status: 201, reply: { id: 4, name: '업무', isDefault: false } },
  { name: 'getCategoryDeletion', run: () => api.getCategoryDeletion(4), method: 'GET', path: '/api/categories/4/deletion', reply: deletion },
  { name: 'deleteCategory(처리 방법 없음)', run: () => api.deleteCategory(4), method: 'DELETE', path: '/api/categories/4' },
  { name: 'deleteCategory(move)', run: () => api.deleteCategory(4, 'move'), method: 'DELETE', path: '/api/categories/4', query: { schedules: 'move' } },
  { name: 'deleteCategory(delete)', run: () => api.deleteCategory(4, 'delete'), method: 'DELETE', path: '/api/categories/4', query: { schedules: 'delete' } },
  { name: 'getSchedules(정렬만)', run: () => api.getSchedules({ sort: 'start' }), method: 'GET', path: '/api/schedules',
    query: { sort: 'start' }, reply: [] },
  { name: 'getSchedules(모든 조건)', run: () => api.getSchedules({
      period: { from: '2027-01-01', to: '2027-01-31' }, categoryIds: [2, 6, 4], statuses: ['overdue', 'done'], sort: 'owner',
    }), method: 'GET', path: '/api/schedules',
    query: { from: '2027-01-01', to: '2027-01-31', categoryIds: '2,6,4', statuses: 'overdue,done', sort: 'owner' }, reply: [] },
  { name: 'getSchedule(회차 없음)', run: () => api.getSchedule(7), method: 'GET', path: '/api/schedules/7', reply: { id: 7 } },
  { name: 'getSchedule(0번 회차)', run: () => api.getSchedule(7, 0), method: 'GET', path: '/api/schedules/7',
    query: { occurrenceIndex: '0' }, reply: { id: 7 } },
  { name: 'createSchedule', run: () => api.createSchedule(input), method: 'POST', path: '/api/schedules', body: input, status: 201, reply: saved },
  { name: 'updateSchedule', run: () => api.updateSchedule(7, input), method: 'PUT', path: '/api/schedules/7', body: input, status: 200, reply: saved },
  { name: 'updateSchedule(주기 변경 확인)', run: () => api.updateSchedule(7, { ...input, confirmRecurrenceChange: true }),
    method: 'PUT', path: '/api/schedules/7', body: { ...input, confirmRecurrenceChange: true }, status: 200, reply: saved },
  { name: 'deleteSchedule', run: () => api.deleteSchedule(7), method: 'DELETE', path: '/api/schedules/7' },
  { name: 'setCompletion(true)', run: () => api.setCompletion(7, 0, true), method: 'PUT', path: '/api/schedules/7/completions/0' },
  { name: 'setCompletion(false)', run: () => api.setCompletion(7, 3, false), method: 'DELETE', path: '/api/schedules/7/completions/3' },
  { name: 'moveSchedule', run: () => api.moveSchedule(7, { days: -1, occurrenceIndex: 2 }), method: 'POST',
    path: '/api/schedules/7/move', body: { days: -1, occurrenceIndex: 2 }, status: 200, reply: moved },
  { name: 'getCalendar(전체)', run: () => api.getCalendar({ from: '2026-12-27', to: '2027-02-06' }), method: 'GET',
    path: '/api/calendar', query: { from: '2026-12-27', to: '2027-02-06' }, reply: [] },
  { name: 'getCalendar(카테고리)', run: () => api.getCalendar({ from: '2027-01-03', to: '2027-01-09', categoryIds: [4] }), method: 'GET',
    path: '/api/calendar', query: { from: '2027-01-03', to: '2027-01-09', categoryIds: '4' }, reply: [] },
  { name: 'getFilters', run: () => api.getFilters(), method: 'GET', path: '/api/filters', reply: [] },
  { name: 'getShares', run: () => api.getShares(), method: 'GET', path: '/api/shares', reply: shares },
  { name: 'requestShare', run: () => api.requestShare({ email: EMAIL, reason: '회의' }), method: 'POST',
    path: '/api/share-requests', body: { email: EMAIL, reason: '회의' } },
  { name: 'approveShareRequest', run: () => api.approveShareRequest(3, [4, 5]), method: 'POST',
    path: '/api/share-requests/3/approve', body: { categoryIds: [4, 5] } },
  { name: 'rejectShareRequest', run: () => api.rejectShareRequest(3), method: 'POST', path: '/api/share-requests/3/reject' },
  { name: 'stopSharing', run: () => api.stopSharing(9), method: 'DELETE', path: '/api/shares/subscribers/9' },
  { name: 'unsubscribe', run: () => api.unsubscribe(9), method: 'DELETE', path: '/api/shares/owners/9' },
  { name: 'getStats', run: () => api.getStats(), method: 'GET', path: '/api/admin/stats', reply: { userCount: 5 } },
];

for (const { name, run, method, path, query = {}, body, status = 200, reply } of endpoints) {
  test(`L-13 ${name}는 ${method} ${path}를 토큰과 함께 보낸다`, async () => {
    await logInAs('t1');
    const done = run();
    const call = await server.next();
    const url = new URL(call.url);
    assert.equal(`${call.method} ${url.origin}${url.pathname}`, `${method} ${BASE}${path}`);
    assert.deepEqual(Object.fromEntries(url.searchParams), query);
    assert.equal(bearer(call), 'Bearer t1');
    assert.notEqual(call.init.credentials, 'include');
    if (body === undefined) assert.equal(call.init.body ?? null, null);
    else {
      assert.equal(call.headers.get('Content-Type'), 'application/json');
      assert.deepEqual(JSON.parse(String(call.init.body)), body);
    }
    if (reply === undefined) call.reply(204);
    else call.reply(status, reply);
    assert.deepEqual(await done, reply);
    await server.quiet();
  });
}

const SIGNUP = 'POST /api/auth/signup';
const newUser = { email: EMAIL, displayName: '지민', password: PASSWORD };

test('FR-01 signUp은 로그인해 있어도 토큰과 쿠키 없이 보내고 로그인 상태를 바꾸지 않는다', async () => {
  await logInAs('t1');
  const done = api.signUp(newUser);
  const call = await server.next(SIGNUP);
  assert.equal(bearer(call), null);
  assert.notEqual(call.init.credentials, 'include');
  assert.equal(call.headers.get('Content-Type'), 'application/json');
  assert.deepEqual(JSON.parse(String(call.init.body)), newUser);
  call.reply(204);
  assert.equal(await done, undefined);
  await assertToken('t1');
});

test('FR-01 signUp은 토큰이 없어도 갱신하지 않고, 실패해도 갱신하거나 로그인 풀림을 알리지 않는다', async (t) => {
  const lost = watchLoginLost(t);
  for (const [status, reply] of [[400, { fieldErrors: { password: '짧다' } }], [409, { fieldErrors: { email: '있다' } }], [401, LOST]] as const) {
    const failed = rejection(api.signUp(newUser));
    (await server.next(SIGNUP)).reply(status, reply);
    await server.quiet();
    const error = await failed;
    assert.equal(error.status, status);
    assert.deepEqual(error.fieldErrors, 'fieldErrors' in reply ? reply.fieldErrors : {});
  }
  assert.equal(lost(), 0);
});

const jwt = (sub: string, id: number) => `h.${btoa(JSON.stringify({ sub, id }))}.s`;

test('L-13 갱신한 토큰이 다른 사용자의 것이면 쓰지 않고 로그인이 풀린 것으로 본다', async (t) => {
  const lost = watchLoginLost(t);
  await logInAs(jwt('1', 1));
  const failed = rejection(api.getAccount());
  (await server.next(ACCOUNT)).reply(401, LOST);
  (await server.next(REFRESH)).reply(200, { accessToken: jwt('2', 2) });
  assert.equal((await failed).status, 401);
  assert.equal(lost(), 1);
});

test('L-13 갱신한 토큰이 같은 사용자의 것이면 다시 보낸다', async (t) => {
  const lost = watchLoginLost(t);
  await logInAs(jwt('1', 1));
  const result = api.getAccount();
  (await server.next(ACCOUNT)).reply(401, LOST);
  (await server.next(REFRESH)).reply(200, { accessToken: jwt('1', 2) });
  const call = await server.next(ACCOUNT);
  assert.equal(bearer(call), `Bearer ${jwt('1', 2)}`);
  call.reply(200, account);
  await result;
  assert.equal(lost(), 0);
});
