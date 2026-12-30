import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { format } from 'node:util';
import { createClock } from '../src/infrastructure/clock.ts';
import { holdFirstQuery, logIn, request, signUp, startTestApp, waitForLock, warmPool } from './testApp.ts';
import type { TestApp } from './testApp.ts';

type Account = { email: string; name: string; token: string; userId: number; basicId: number };
type Person = { displayName: string; email: string };
type Shares = {
  receivedRequests: { id: number; subscriber: Person; reason: string }[];
  sentRequests: { id: number; owner: Person; reason: string; status: string }[];
  subscribers: (Person & { userId: number; categoryNames: string[] })[];
  owners: (Person & { userId: number; categoryNames: string[] })[];
};
type Item = { title: string; categoryName: string; status: string; isMine: boolean };
type Ids = { basic: number; work: number; personal: number; seojun: number };

const maxId = 2_147_483_647;
const limit = { timeout: 60_000 };
const reason = '회의 날짜를 맞추고 싶습니다';

const unauthorized = { message: '로그인이 필요합니다. 다시 로그인하세요.' };
const badRequest = { message: '요청 형식이 올바르지 않습니다.' };
const scheduleNotFound = { message: '일정을 찾을 수 없습니다. 삭제되었거나 공유가 끝났습니다.' };
const categoryNotFound = { message: '카테고리를 찾을 수 없습니다. 이미 삭제되었을 수 있습니다.' };
const requestNotFound = { message: '공유 요청을 찾을 수 없습니다.' };
const alreadyHandled = { message: '이미 처리한 요청입니다.' };
const shareNotFound = { message: '진행 중인 공유를 찾을 수 없습니다. 이미 끝났을 수 있습니다.' };

const reasonProblem = '이유를 1~200자로 입력하세요.';
const unknownEmail = '가입하지 않은 이메일입니다. 주소를 확인하세요.';
const ownEmail = '자신에게는 요청할 수 없습니다. 상대의 이메일을 입력하세요.';
const emailFormat = '이메일 주소 형식으로 입력하세요.';
const pendingExists = { fieldErrors: { email: '이 상대에게 보낸 요청이 대기 중입니다. 승인이나 거절을 기다리세요.' } };
const alreadyShared = {
  fieldErrors: { email: "이미 이 상대의 일정을 공유받고 있습니다. '내가 공유받는 상대'에서 확인하세요." },
};

async function join(testApp: TestApp, id: string, name: string): Promise<Account> {
  const email = `${id}@example.com`;
  assert.equal((await signUp(testApp.url, { email, displayName: name })).status, 204);
  const token = (await logIn(testApp, email)).accessToken;
  const { rows } = await testApp.pool.query<{ userId: number; basicId: number }>(
    `SELECT u.id AS "userId", c.id AS "basicId" FROM users u
     JOIN categories c ON c.user_id = u.id AND c.name = '기본' WHERE u.email = $1`, [email]);
  return { email, name, token, ...rows[0] };
}

async function useApp(t: TestContext) {
  const testApp = await startTestApp(createClock(() => Temporal.Instant.from('2027-01-08T00:00:00.000Z')));
  t.after(() => testApp.close(), { timeout: 5_000 });
  const jimin = await join(testApp, 'jimin', '지민');
  const seojun = await join(testApp, 'seojun', '서준');
  return { testApp, jimin, seojun };
}

async function assertResponse(response: Response, status: number, body: unknown, label?: string) {
  assert.equal(response.status, status, label);
  assert.deepEqual(await response.json(), body, label);
}

async function assertEmpty(response: Response, label?: string) {
  assert.equal(response.status, 204, label);
  assert.equal(await response.text(), '', label);
}

async function get<T>(testApp: TestApp, account: Account, path: string): Promise<T> {
  const response = await request(testApp, 'GET', path, { accessToken: account.token });
  assert.equal(response.status, 200, path);
  return (await response.json()) as T;
}

async function post(testApp: TestApp, account: Account, path: string, body: unknown): Promise<number> {
  const response = await request(testApp, 'POST', path, { accessToken: account.token, body });
  assert.equal(response.status, 201, JSON.stringify(body));
  return ((await response.json()) as { id: number }).id;
}

const addCategory = (testApp: TestApp, account: Account, name: string) =>
  post(testApp, account, '/api/categories', { name });

const scheduleBody = (title: string, day: number, categoryId: number) => ({
  title, startDate: `2027-01-${day}`, endDate: `2027-01-${day}`, recurrence: 'none', categoryId,
});

const addSchedule = (testApp: TestApp, account: Account, title: string, day: number, categoryId: number) =>
  post(testApp, account, '/api/schedules', scheduleBody(title, day, categoryId));

// 지민의 '기본', '업무', '개인'과 서준의 '기본'에 일정이 하나씩 있다
async function useSchedules(t: TestContext) {
  const base = await useApp(t);
  const { testApp, jimin, seojun } = base;
  const work = await addCategory(testApp, jimin, '업무');
  const personal = await addCategory(testApp, jimin, '개인');
  const schedules: Ids = {
    basic: await addSchedule(testApp, jimin, '지민 기본', 11, jimin.basicId),
    work: await addSchedule(testApp, jimin, '지민 업무', 12, work),
    personal: await addSchedule(testApp, jimin, '지민 개인', 13, personal),
    seojun: await addSchedule(testApp, seojun, '서준 기본', 14, seojun.basicId),
  };
  return { ...base, work, personal, schedules };
}

const ask = (testApp: TestApp, subscriber: Account, email: string, why: unknown = reason) =>
  request(testApp, 'POST', '/api/share-requests', { accessToken: subscriber.token, body: { email, reason: why } });
const approve = (testApp: TestApp, owner: Account, id: number | string, categoryIds: number[]) =>
  request(testApp, 'POST', `/api/share-requests/${id}/approve`,
    { accessToken: owner.token, body: { categoryIds } });
const reject = (testApp: TestApp, owner: Account, id: number | string) =>
  request(testApp, 'POST', `/api/share-requests/${id}/reject`, { accessToken: owner.token });
const stop = (testApp: TestApp, owner: Account, subscriberId: number | string) =>
  request(testApp, 'DELETE', `/api/shares/subscribers/${subscriberId}`, { accessToken: owner.token });
const leave = (testApp: TestApp, subscriber: Account, ownerId: number | string) =>
  request(testApp, 'DELETE', `/api/shares/owners/${ownerId}`, { accessToken: subscriber.token });

const shares = (testApp: TestApp, account: Account) => get<Shares>(testApp, account, '/api/shares');

// 요청을 보내고 소유자의 받은 요청에서 ID를 찾는다
async function pendingRequest(testApp: TestApp, subscriber: Account, owner: Account, why = reason) {
  await assertEmpty(await ask(testApp, subscriber, owner.email, why));
  const found = (await shares(testApp, owner)).receivedRequests
    .find((received) => received.subscriber.email === subscriber.email);
  assert.ok(found, '받은 요청이 없습니다.');
  return found.id;
}

async function share(testApp: TestApp, subscriber: Account, owner: Account, categoryIds: number[]) {
  const id = await pendingRequest(testApp, subscriber, owner);
  await assertEmpty(await approve(testApp, owner, id, categoryIds));
  return id;
}

async function readRequests(testApp: TestApp) {
  const { rows } = await testApp.pool.query<{ id: number; reason: string; status: string }>(
    'SELECT id, owner_id, subscriber_id, reason, status FROM share_requests ORDER BY id');
  return rows;
}

const statuses = async (testApp: TestApp) => (await readRequests(testApp)).map((row) => row.status);

async function readShares(testApp: TestApp) {
  const { rows } = await testApp.pool.query<{ category_id: number; subscriber_id: number; owner_id: number }>(
    'SELECT category_id, subscriber_id, owner_id FROM share_categories ORDER BY owner_id, category_id, subscriber_id');
  return rows;
}

// 조회 API 넷에 보이는 것을 한꺼번에 모은다. 볼 수 없는 일정의 한 건 조회는 404여야 한다
async function readVisible(testApp: TestApp, account: Account, schedules: Ids) {
  const list = await get<Item[]>(testApp, account, '/api/schedules');
  const calendar = await get<Item[]>(testApp, account, '/api/calendar?from=2027-01-01&to=2027-01-31');
  const filters = await get<{ owner: Person; categories: { name: string }[] }[]>(testApp, account, '/api/filters');
  const details: string[] = [];
  for (const id of Object.values(schedules)) {
    const response = await request(testApp, 'GET', `/api/schedules/${id}`, { accessToken: account.token });
    if (response.status === 200) details.push(((await response.json()) as Item).title);
    else await assertResponse(response, 404, scheduleNotFound, `한 건 ${id}`);
  }
  return {
    list: list.map((item) => item.title),
    calendar: calendar.map((item) => item.title),
    filters: filters.map((group) => [group.owner.displayName, group.categories.map((category) => category.name)]),
    details,
  };
}

const visible = (titles: string[], filters: [string, string[]][]) =>
  ({ list: titles, calendar: titles, filters, details: titles });

const jiminOnly = visible(['지민 기본', '지민 업무', '지민 개인'], [['지민', ['기본', '업무', '개인']]]);
const seojunOnly = visible(['서준 기본'], [['서준', ['기본']]]);

// 첫 요청을 커밋 직전에 멈추고, 둘째 요청이 잠금을 기다리는 것을 확인한 뒤 커밋한다
async function overlap(
  t: TestContext,
  testApp: TestApp,
  first: () => Promise<Response>,
  second: () => Promise<Response>,
): Promise<[Response, Response]> {
  await warmPool(testApp, 3);
  let later: Promise<Response> | undefined;
  holdFirstQuery(t, 'COMMIT', async (run) => {
    later = second();
    await waitForLock(t, testApp.pool);
    return run();
  });
  const response = await first();
  assert.ok(later, `첫 요청이 커밋하지 않았습니다. 응답 ${response.status}`);
  return [response, await later];
}

// 트랜잭션을 쓰지 않는 거절은 직접 연 연결에서 커밋하지 않은 채 둔다
async function whileRejecting(t: TestContext, testApp: TestApp, id: number, send: () => Promise<Response>) {
  await warmPool(testApp, 3);
  const client = await testApp.pool.connect();
  let pending: Promise<Response>;
  try {
    await client.query('BEGIN');
    await client.query("UPDATE share_requests SET status = 'rejected' WHERE id = $1", [id]);
    pending = send();
    await waitForLock(t, testApp.pool);
    await client.query('COMMIT');
  } finally {
    // 실패해 커밋하지 못했으면 연결을 버려 되돌린다
    client.release(true);
  }
  return pending;
}

test('BR-09 승인한 카테고리의 일정만 공유 중에 보인다', limit, async (t) => {
  const { testApp, jimin, seojun, work, personal, schedules } = await useSchedules(t);
  const assertVisible = async (forSeojun: unknown, label: string) => {
    assert.deepEqual(await readVisible(testApp, seojun, schedules), forSeojun, `서준, ${label}`);
    assert.deepEqual(await readVisible(testApp, jimin, schedules), jiminOnly, `지민, ${label}`);
  };

  await assertVisible(seojunOnly, '요청 전');
  const id = await pendingRequest(testApp, seojun, jimin);
  await assertVisible(seojunOnly, '대기 중');
  await assertEmpty(await approve(testApp, jimin, id, [work]));
  await assertVisible(
    visible(['지민 업무', '서준 기본'], [['서준', ['기본']], ['지민', ['업무']]]), '승인 후');
  await assertEmpty(await stop(testApp, jimin, seojun.userId));
  await assertVisible(seojunOnly, '중지 후');
  // US-10: 새 요청에서 고른 카테고리로 다시 공유하고, 구독자가 해제한다
  await share(testApp, seojun, jimin, [work, personal]);
  await assertVisible(visible(['지민 업무', '지민 개인', '서준 기본'],
    [['서준', ['기본']], ['지민', ['업무', '개인']]]), '다시 승인 후');
  await assertEmpty(await leave(testApp, seojun, jimin.userId));
  await assertVisible(seojunOnly, '해제 후');
});

test('BR-19 공유한 뒤 추가하거나 옮겨 온 일정도 완료 여부와 함께 보인다', limit, async (t) => {
  const { testApp, jimin, seojun, work, personal, schedules } = await useSchedules(t);
  await share(testApp, seojun, jimin, [work]);
  const update = async (categoryId: number) => {
    const response = await request(testApp, 'PUT', `/api/schedules/${schedules.personal}`,
      { accessToken: jimin.token, body: scheduleBody('지민 개인', 13, categoryId) });
    assert.equal(response.status, 200);
  };
  const shared = async (path: string) => (await get<Item[]>(testApp, seojun, path))
    .filter((item) => !item.isMine)
    .map((item) => [item.title, item.categoryName, item.status]);
  const assertShared = async (expected: string[][]) => {
    assert.deepEqual(await shared('/api/schedules'), expected);
    assert.deepEqual(await shared('/api/calendar?from=2027-01-01&to=2027-01-31'), expected);
  };

  await addSchedule(testApp, jimin, '새 업무', 15, work);
  await update(work);
  await assertEmpty(await request(testApp, 'PUT', `/api/schedules/${schedules.work}/completions/0`,
    { accessToken: jimin.token }));
  await assertShared([['지민 업무', '업무', 'done'], ['지민 개인', '업무', 'notStarted'], ['새 업무', '업무', 'notStarted']]);
  const detail = await get<{ categoryName: string; occurrence: { status: string } }>(
    testApp, seojun, `/api/schedules/${schedules.work}`);
  assert.deepEqual([detail.categoryName, detail.occurrence.status], ['업무', 'done']);

  await update(personal);
  await assertShared([['지민 업무', '업무', 'done'], ['새 업무', '업무', 'notStarted']]);
  await assertResponse(
    await request(testApp, 'GET', `/api/schedules/${schedules.personal}`, { accessToken: seojun.token }),
    404, scheduleNotFound);
});

test('BR-02 구독자가 바꾸려 하면 404이고 그대로다', limit, async (t) => {
  const { testApp, jimin, seojun, work, schedules } = await useSchedules(t);
  await share(testApp, seojun, jimin, [work]);
  await assertEmpty(await request(testApp, 'PUT', `/api/schedules/${schedules.work}/completions/0`,
    { accessToken: jimin.token }));
  const readState = async () => [
    (await testApp.pool.query('SELECT * FROM schedules ORDER BY id')).rows,
    (await testApp.pool.query('SELECT * FROM completions ORDER BY schedule_id, occurrence_index')).rows,
  ];
  const before = await readState();

  const path = `/api/schedules/${schedules.work}`;
  const attempts: [method: string, path: string, body?: unknown][] = [
    ['PUT', path, scheduleBody('바꾼 제목', 20, seojun.basicId)],
    ['DELETE', path],
    ['PUT', `${path}/completions/0`],
    ['DELETE', `${path}/completions/0`],
    ['POST', `${path}/move`, { days: 1, occurrenceIndex: 0 }],
  ];
  for (const [method, target, body] of attempts) {
    await assertResponse(await request(testApp, method, target, { accessToken: seojun.token, body }),
      404, scheduleNotFound, `${method} ${target}`);
  }
  // 공유받은 카테고리에는 등록할 수 없다
  await assertResponse(await request(testApp, 'POST', '/api/schedules',
    { accessToken: seojun.token, body: scheduleBody('끼워 넣기', 20, work) }), 404, categoryNotFound);
  assert.deepEqual(await readState(), before);
});

test('BR-08 요청은 입력을 확인하고 이유를 저장한다', limit, async (t) => {
  const { testApp, jimin, seojun } = await useApp(t);
  const rejected: [email: string, why: unknown, fieldErrors: Record<string, string>][] = [
    ...['', '   ', '가'.repeat(201), '😀'.repeat(201), 1].map(
      (why): [string, unknown, Record<string, string>] => [jimin.email, why, { reason: reasonProblem }]),
    [seojun.email, reason, { email: ownEmail }],
    [' SEOJUN@example.com ', reason, { email: ownEmail }],
    ['nobody@example.com', reason, { email: unknownEmail }],
    ['jimin', reason, { email: emailFormat }],
    ['jimin', '', { email: emailFormat, reason: reasonProblem }],
  ];
  for (const [email, why, fieldErrors] of rejected) {
    await assertResponse(await ask(testApp, seojun, email, why), 400, { fieldErrors }, `${email} ${String(why)}`);
  }
  assert.deepEqual(await readRequests(testApp), []);

  await assertEmpty(await ask(testApp, seojun, ' JIMIN@example.com ', ` ${'😀'.repeat(200)} `));
  const rows = await readRequests(testApp);
  assert.deepEqual(rows, [{
    id: rows[0]?.id, owner_id: jimin.userId, subscriber_id: seojun.userId,
    reason: '😀'.repeat(200), status: 'pending',
  }]);
});

test('BR-08 대기 중이거나 공유 중이면 다시 요청할 수 없다', limit, async (t) => {
  const { testApp, jimin, seojun } = await useApp(t);
  const first = await pendingRequest(testApp, seojun, jimin);
  await assertResponse(await ask(testApp, seojun, jimin.email), 409, pendingExists);
  // 반대 방향
  await assertEmpty(await ask(testApp, jimin, seojun.email));

  await assertEmpty(await reject(testApp, jimin, first));
  await share(testApp, seojun, jimin, [jimin.basicId]);
  const before = await readRequests(testApp);
  await assertResponse(await ask(testApp, seojun, jimin.email), 409, alreadyShared);
  assert.deepEqual(await readRequests(testApp), before);

  await assertEmpty(await stop(testApp, jimin, seojun.userId));
  await assertEmpty(await ask(testApp, seojun, jimin.email));
});

test('BR-08 동시에 두 번 요청하면 하나만 등록된다', limit, async (t) => {
  const { testApp, jimin, seojun } = await useApp(t);
  const send = () => ask(testApp, seojun, jimin.email);

  const [first, second] = await overlap(t, testApp, send, send);
  await assertEmpty(first);
  await assertResponse(second, 409, pendingExists);
  assert.deepEqual(await statuses(testApp), ['pending']);
});

test('BR-08 승인이나 거절과 겹친 새 요청은 결과를 보고 정한다', limit, async (t) => {
  const { testApp, jimin, seojun } = await useApp(t);

  await t.test('승인이 먼저이면 공유 중이라 409이다', async (s) => {
    const id = await pendingRequest(testApp, seojun, jimin);
    const before = (await readRequests(testApp)).length;
    const [approved, asked] = await overlap(s, testApp,
      () => approve(testApp, jimin, id, [jimin.basicId]), () => ask(testApp, seojun, jimin.email));
    await assertEmpty(approved);
    await assertResponse(asked, 409, alreadyShared);
    assert.equal((await readRequests(testApp)).length, before);
  });

  await t.test('거절이 먼저이면 새 요청이 등록된다', async (s) => {
    const id = await pendingRequest(testApp, jimin, seojun);
    const before = (await readRequests(testApp)).length;
    await assertEmpty(await whileRejecting(s, testApp, id, () => ask(testApp, jimin, seojun.email)));
    const rows = await readRequests(testApp);
    assert.equal(rows.length, before + 1);
    assert.deepEqual(rows.slice(-2).map((row) => row.status), ['rejected', 'pending']);
  });
});

test('BR-09 카테고리가 틀리면 승인하지 않고 대기로 남는다', limit, async (t) => {
  const { testApp, jimin, seojun } = await useApp(t);
  const id = await pendingRequest(testApp, seojun, jimin);
  const mine = jimin.basicId;
  const assertUnchanged = async (categoryIds: unknown, status: number, body: unknown) => {
    const label = JSON.stringify(categoryIds) ?? '없음';
    await assertResponse(await request(testApp, 'POST', `/api/share-requests/${id}/approve`,
      { accessToken: jimin.token, body: { categoryIds } }), status, body, label);
    assert.deepEqual(await statuses(testApp), ['pending'], label);
    assert.deepEqual(await readShares(testApp), [], label);
  };

  for (const categoryIds of [undefined, null, [], mine, String(mine)]) {
    await assertUnchanged(categoryIds, 400, { fieldErrors: { categoryIds: '공유할 카테고리를 하나 이상 고르세요.' } });
  }
  for (const categoryIds of [[0], [String(mine)], [1.5], [mine, mine]]) {
    await assertUnchanged(categoryIds, 400, { fieldErrors: { categoryIds: badRequest.message } });
  }
  for (const categoryIds of [[seojun.basicId], [maxId], [mine, seojun.basicId]]) {
    await assertUnchanged(categoryIds, 404, categoryNotFound);
  }
});

test('BR-08 요청받은 사람만 한 번 처리할 수 있다', limit, async (t) => {
  const { testApp, jimin, seojun } = await useApp(t);
  const harin = await join(testApp, 'harin', '하린');
  const approved = await pendingRequest(testApp, seojun, jimin);
  const rejected = await pendingRequest(testApp, harin, jimin);
  const readState = async () => [await readRequests(testApp), await readShares(testApp)];
  const assertBoth = async (account: Account, id: number, status: number, body: unknown) => {
    const before = await readState();
    const label = `${account.name} ${id}`;
    await assertResponse(await approve(testApp, account, id, [account.basicId]), status, body, `승인 ${label}`);
    await assertResponse(await reject(testApp, account, id), status, body, `거절 ${label}`);
    assert.deepEqual(await readState(), before, label);
  };

  await assertBoth(seojun, approved, 404, requestNotFound);
  await assertBoth(harin, approved, 404, requestNotFound);
  await assertBoth(jimin, maxId, 404, requestNotFound);

  await assertEmpty(await approve(testApp, jimin, approved, [jimin.basicId]));
  await assertEmpty(await reject(testApp, jimin, rejected));
  await assertBoth(jimin, approved, 409, alreadyHandled);
  await assertBoth(jimin, rejected, 409, alreadyHandled);
  // 요청의 상태가 카테고리보다 먼저이다
  await assertResponse(await approve(testApp, jimin, approved, [seojun.basicId]), 409, alreadyHandled);
});

test('BR-09 승인과 거절이 겹치면 하나만 된다', limit, async (t) => {
  const { testApp, jimin, seojun } = await useApp(t);
  const statusOf = async (id: number) => (await readRequests(testApp)).find((row) => row.id === id)?.status;
  const sharedBy = async (owner: Account) =>
    (await readShares(testApp)).filter((row) => row.owner_id === owner.userId).length;

  await t.test('승인이 먼저이면 거절은 409이다', async (s) => {
    const id = await pendingRequest(testApp, seojun, jimin);
    const [approved, rejected] = await overlap(s, testApp,
      () => approve(testApp, jimin, id, [jimin.basicId]), () => reject(testApp, jimin, id));
    await assertEmpty(approved);
    await assertResponse(rejected, 409, alreadyHandled);
    assert.equal(await statusOf(id), 'approved');
    assert.equal(await sharedBy(jimin), 1);
  });

  await t.test('거절이 먼저이면 승인은 409이고 공유가 없다', async (s) => {
    const id = await pendingRequest(testApp, jimin, seojun);
    await assertResponse(
      await whileRejecting(s, testApp, id, () => approve(testApp, seojun, id, [seojun.basicId])),
      409, alreadyHandled);
    assert.equal(await statusOf(id), 'rejected');
    assert.equal(await sharedBy(seojun), 0);
  });
});

test('BR-10 소유자나 구독자가 끝내면 그 방향만 끝나고 요청은 승인으로 남는다', limit, async (t) => {
  const { testApp, jimin, seojun } = await useApp(t);
  const work = await addCategory(testApp, jimin, '업무');
  await share(testApp, jimin, seojun, [seojun.basicId]);

  const ways: [name: string, end: () => Promise<Response>, again: () => Promise<Response>][] = [
    ['소유자의 중지', () => stop(testApp, jimin, seojun.userId), () => leave(testApp, seojun, jimin.userId)],
    ['구독자의 해제', () => leave(testApp, seojun, jimin.userId), () => stop(testApp, jimin, seojun.userId)],
  ];
  for (const [name, end, again] of ways) {
    await share(testApp, seojun, jimin, [jimin.basicId, work]);
    await assertEmpty(await end(), name);
    const reverse = [{ category_id: seojun.basicId, subscriber_id: jimin.userId, owner_id: seojun.userId }];
    assert.deepEqual(await readShares(testApp), reverse, name);
    // 다시 끝내기와, 같은 공유를 상대 쪽에서 끝내기
    await assertResponse(await end(), 404, shareNotFound, name);
    await assertResponse(await again(), 404, shareNotFound, name);
    assert.deepEqual(await readShares(testApp), reverse, name);
  }
  assert.deepEqual((await shares(testApp, seojun)).sentRequests.map((sent) => sent.status), ['approved', 'approved']);
});

test('BR-10 공유 화면의 네 목록이 규칙과 같다', limit, async (t) => {
  const { testApp, jimin, seojun } = await useApp(t);
  const harin = await join(testApp, 'harin', '하린');
  const doyun = await join(testApp, 'doyun', '도윤');
  assert.deepEqual(await shares(testApp, jimin),
    { receivedRequests: [], sentRequests: [], subscribers: [], owners: [] });

  const work = await addCategory(testApp, jimin, '업무');
  const personal = await addCategory(testApp, jimin, '개인');
  // '기본'이 ID 순서가 아니라 이름 때문에 먼저인지 본다
  const { rows } = await testApp.pool.query<{ id: number }>(
    'UPDATE categories SET id = DEFAULT WHERE id = $1 RETURNING id', [jimin.basicId]);

  const toHarin = await pendingRequest(testApp, jimin, harin, '거절될 요청');
  await assertEmpty(await reject(testApp, harin, toHarin));
  const toSeojun = await share(testApp, jimin, seojun, [seojun.basicId]);
  const toDoyun = await pendingRequest(testApp, jimin, doyun, '대기 중인 요청');
  // 나중에 가입한 하린을 먼저 승인해 상대가 사용자 ID 순인지 본다
  await share(testApp, harin, jimin, [work]);
  await share(testApp, seojun, jimin, [personal, work, rows[0].id]);
  const received = await pendingRequest(testApp, doyun, jimin, '받은 요청');

  const person = ({ name, email }: Account) => ({ displayName: name, email });
  const partner = (account: Account, categoryNames: string[]) =>
    ({ userId: account.userId, ...person(account), categoryNames });
  assert.deepEqual(await shares(testApp, jimin), {
    receivedRequests: [{ id: received, subscriber: person(doyun), reason: '받은 요청' }],
    sentRequests: [
      { id: toDoyun, owner: person(doyun), reason: '대기 중인 요청', status: 'pending' },
      { id: toSeojun, owner: person(seojun), reason, status: 'approved' },
      { id: toHarin, owner: person(harin), reason: '거절될 요청', status: 'rejected' },
    ],
    subscribers: [partner(seojun, ['기본', '업무', '개인']), partner(harin, ['업무'])],
    owners: [partner(seojun, ['기본'])],
  });
});

test('BR-24 관리자도 공유받지 않은 일정은 볼 수 없다', limit, async (t) => {
  const { testApp, seojun, schedules } = await useSchedules(t);
  await testApp.pool.query('UPDATE users SET is_admin = true WHERE id = $1', [seojun.userId]);
  assert.deepEqual(await readVisible(testApp, seojun, schedules), seojunOnly);
});

test('O-05 경로가 틀리면 400, 토큰이 없으면 401이다', limit, async (t) => {
  const { testApp, jimin, seojun } = await useApp(t);
  await share(testApp, jimin, seojun, [seojun.basicId]);
  const id = await pendingRequest(testApp, seojun, jimin);
  const readState = async () => [await readRequests(testApp), await readShares(testApp)];
  const before = await readState();

  for (const bad of ['0', '01', 'abc', '2147483648']) {
    const responses = [
      await approve(testApp, jimin, bad, [jimin.basicId]),
      await reject(testApp, jimin, bad),
      await stop(testApp, jimin, bad),
      await leave(testApp, jimin, bad),
    ];
    for (const response of responses) await assertResponse(response, 400, badRequest, `${response.url} ${bad}`);
  }

  const anonymous: [method: string, path: string, body?: unknown][] = [
    ['GET', '/api/shares'],
    ['POST', '/api/share-requests', { email: seojun.email, reason }],
    ['POST', `/api/share-requests/${id}/approve`, { categoryIds: [jimin.basicId] }],
    ['POST', `/api/share-requests/${id}/reject`],
    ['DELETE', `/api/shares/subscribers/${jimin.userId}`],
    ['DELETE', `/api/shares/owners/${seojun.userId}`],
  ];
  for (const [method, path, body] of anonymous) {
    await assertResponse(await request(testApp, method, path, { body }), 401, unauthorized, `${method} ${path}`);
  }
  assert.deepEqual(await readState(), before);
});

test('O-11 공유의 업무 사건은 숫자만 로그에 남긴다', limit, async (t) => {
  const { testApp, jimin, seojun } = await useApp(t);
  const work = await addCategory(testApp, jimin, '업무');
  const lines: string[] = [];
  for (const method of ['log', 'error'] as const) {
    t.mock.method(console, method, (...values: unknown[]) => { lines.push(format(...values)); });
  }

  const first = await pendingRequest(testApp, seojun, jimin);
  assert.equal((await ask(testApp, seojun, jimin.email)).status, 409);
  await assertEmpty(await approve(testApp, jimin, first, [jimin.basicId, work]));
  await assertEmpty(await stop(testApp, jimin, seojun.userId));
  const second = await pendingRequest(testApp, seojun, jimin);
  await assertEmpty(await reject(testApp, jimin, second));
  const third = await share(testApp, seojun, jimin, [work]);
  await assertEmpty(await leave(testApp, seojun, jimin.userId));

  const requested = (id: number) => `[event] shareRequested userId=${seojun.userId} requestId=${id} ownerId=${jimin.userId}`;
  const handled = (event: string, id: number) =>
    `[event] ${event} userId=${jimin.userId} requestId=${id} subscriberId=${seojun.userId}`;
  await t.waitFor(() => assert.deepEqual(lines.filter((line) => line.startsWith('[event]')), [
    requested(first),
    `${handled('shareApproved', first)} categoryCount=2`,
    `[event] sharingStopped userId=${jimin.userId} subscriberId=${seojun.userId}`,
    requested(second),
    handled('shareRejected', second),
    requested(third),
    `${handled('shareApproved', third)} categoryCount=1`,
    `[event] unsubscribed userId=${seojun.userId} ownerId=${jimin.userId}`,
  ]));
  assert.doesNotMatch(lines.join('\n'), /회의 날짜|@example\.com|지민|서준/);
});
