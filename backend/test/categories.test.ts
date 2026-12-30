import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { format } from 'node:util';
import {
  breakQueries, holdFirstQuery, logIn, request, shareCategories, signUp, startTestApp, waitForLock, warmPool,
} from './testApp.ts';
import type { TestApp } from './testApp.ts';

type Category = { id: number; name: string; isDefault: boolean };

const email = 'jimin@example.com';
const otherEmail = 'other@example.com';
const unauthorized = { message: '로그인이 필요합니다. 다시 로그인하세요.' };
const badRequest = { message: '요청 형식이 올바르지 않습니다.' };
const nameProblem = { fieldErrors: { name: '카테고리 이름을 1~20자로 입력하세요.' } };
const nameTaken = { fieldErrors: { name: '이미 있는 카테고리입니다. 다른 이름을 입력하세요.' } };

async function useApp(t: TestContext) {
  const testApp = await startTestApp();
  t.after(() => testApp.close(), { timeout: 5_000 });
  assert.equal((await signUp(testApp.url)).status, 204);
  return testApp;
}

async function useAccount(t: TestContext) {
  const testApp = await useApp(t);
  return { testApp, accessToken: (await logIn(testApp)).accessToken };
}

async function useTwoAccounts(t: TestContext) {
  const { testApp, accessToken } = await useAccount(t);
  assert.equal((await signUp(testApp.url, { email: otherEmail })).status, 204);
  return { testApp, accessToken, otherToken: (await logIn(testApp, otherEmail)).accessToken };
}

const add = (testApp: TestApp, accessToken?: string, body?: unknown) =>
  request(testApp, 'POST', '/api/categories', { accessToken, body });

async function list(testApp: TestApp, accessToken: string): Promise<Category[]> {
  const response = await request(testApp, 'GET', '/api/categories', { accessToken });
  assert.equal(response.status, 200);
  return (await response.json()) as Category[];
}

const names = async (testApp: TestApp, accessToken: string) =>
  (await list(testApp, accessToken)).map((category) => category.name);

async function assertResponse(response: Response, status: number, body: unknown, label?: string) {
  assert.equal(response.status, status, label);
  assert.deepEqual(await response.json(), body, label);
}

async function addCategory(testApp: TestApp, accessToken: string, name: string): Promise<Category> {
  const response = await add(testApp, accessToken, { name });
  assert.equal(response.status, 201, name);
  const category = (await response.json()) as Category;
  assert.ok(Number.isInteger(category.id), name);
  assert.deepEqual(category, { id: category.id, name: name.trim(), isDefault: false });
  return category;
}

test("FR-02 카테고리는 '기본'이 맨 앞이고 추가한 순서로 나온다", async (t) => {
  const { testApp, accessToken } = await useAccount(t);
  const initial = await list(testApp, accessToken);
  assert.equal(initial.length, 1);
  assert.deepEqual(initial[0], { id: initial[0].id, name: '기본', isDefault: true });

  const work = await addCategory(testApp, accessToken, '업무');
  const personal = await addCategory(testApp, accessToken, '개인');
  assert.deepEqual(await list(testApp, accessToken), [initial[0], work, personal]);

  // ID 순서가 아니라 '기본'이라서 맨 앞인지 본다
  await testApp.pool.query("UPDATE categories SET id = DEFAULT WHERE name = '기본'");
  const [basic, ...added] = await list(testApp, accessToken);
  assert.ok(basic.id > personal.id);
  assert.deepEqual(basic, { id: basic.id, name: '기본', isDefault: true });
  assert.deepEqual(added, [work, personal]);
});

test('BR-02 다른 사용자의 카테고리는 보이지 않고 본문의 사용자 ID를 쓰지 않는다', async (t) => {
  const { testApp, accessToken, otherToken } = await useTwoAccounts(t);
  const { rows } = await testApp.pool.query<{ id: number }>('SELECT id FROM users WHERE email = $1', [otherEmail]);
  const otherId = rows[0].id;

  const response = await add(testApp, accessToken, { name: '업무', userId: otherId, user_id: otherId, isDefault: true });
  assert.equal(response.status, 201);
  const category = (await response.json()) as Category;
  assert.deepEqual(category, { id: category.id, name: '업무', isDefault: false });

  assert.deepEqual(await names(testApp, accessToken), ['기본', '업무']);
  assert.deepEqual(await names(testApp, otherToken), ['기본']);
});

test('BR-04 같은 이름은 409이고 다른 사용자는 같은 이름을 쓸 수 있다', async (t) => {
  const { testApp, accessToken, otherToken } = await useTwoAccounts(t);
  await addCategory(testApp, accessToken, '업무');
  for (const name of ['업무', ' 업무 ', '기본']) {
    await assertResponse(await add(testApp, accessToken, { name }), 409, nameTaken, name);
  }
  await addCategory(testApp, otherToken, '업무');
  assert.deepEqual(await names(testApp, accessToken), ['기본', '업무']);
});

test('BR-04 같은 이름을 동시에 추가하면 하나만 성공한다', { timeout: 30_000 }, async (t) => {
  const { testApp, accessToken } = await useAccount(t);
  // 연결을 미리 열어 두지 않으면 첫 요청이 먼저 커밋해 요청이 겹치지 않는다
  await Promise.all(Array.from({ length: 2 }, () => testApp.pool.query('SELECT pg_sleep(0.1)')));
  const responses = await Promise.all(Array.from({ length: 2 }, () => add(testApp, accessToken, { name: '업무' })));
  assert.deepEqual(responses.map((response) => response.status).sort(), [201, 409]);
  for (const response of responses) {
    if (response.status === 409) assert.deepEqual(await response.json(), nameTaken);
  }
  assert.deepEqual(await names(testApp, accessToken), ['기본', '업무']);
});

test('BR-04 카테고리 이름은 공백을 빼고 1~20자이다', async (t) => {
  const { testApp, accessToken } = await useAccount(t);
  const rejected: [body: unknown, expected: unknown][] = [
    [{ name: '' }, nameProblem],
    [{ name: '   ' }, nameProblem],
    [{ name: '가'.repeat(21) }, nameProblem],
    [{ name: '😀'.repeat(21) }, nameProblem],
    [{ name: 1 }, nameProblem],
    [{}, nameProblem],
    [undefined, badRequest],
    [{ name: '업\0무' }, badRequest],
  ];
  for (const [body, expected] of rejected) {
    await assertResponse(await add(testApp, accessToken, body), 400, expected, JSON.stringify(body));
  }
  assert.deepEqual(await names(testApp, accessToken), ['기본']);

  await addCategory(testApp, accessToken, '가'.repeat(20));
  await addCategory(testApp, accessToken, ` ${'😀'.repeat(20)} `);
  assert.deepEqual(await names(testApp, accessToken), ['기본', '가'.repeat(20), '😀'.repeat(20)]);
});

test('BR-01 카테고리는 로그인해야 조회하고 추가할 수 있다', async (t) => {
  const testApp = await useApp(t);
  const readRows = async () => (await testApp.pool.query('SELECT * FROM categories ORDER BY id')).rows;
  const before = await readRows();

  await assertResponse(await request(testApp, 'GET', '/api/categories'), 401, unauthorized);
  await assertResponse(await add(testApp, undefined, { name: '업무' }), 401, unauthorized);
  assert.deepEqual(await readRows(), before);
});

test('O-11 카테고리 추가는 ID만 로그에 남긴다', async (t) => {
  const { testApp, accessToken } = await useAccount(t);
  const { rows } = await testApp.pool.query<{ id: number }>('SELECT id FROM users');
  const lines: string[] = [];
  for (const method of ['log', 'error'] as const) {
    t.mock.method(console, method, (...values: unknown[]) => { lines.push(format(...values)); });
  }

  const category = await addCategory(testApp, accessToken, '업무');
  assert.equal((await add(testApp, accessToken, { name: '업무' })).status, 409);

  await t.waitFor(() => assert.deepEqual(lines.filter((line) => line.startsWith('[event]')), [
    `[event] categoryCreated userId=${rows[0].id} categoryId=${category.id}`,
  ]));
  assert.ok(!lines.join('\n').includes('업무'));
});

const maxId = 2_147_483_647;
const categoryNotFound = { message: '카테고리를 찾을 수 없습니다. 이미 삭제되었을 수 있습니다.' };
const basicUndeletable = { message: "'기본' 카테고리는 삭제할 수 없습니다." };
const chooseHandling = { message: '소속 일정의 처리 방법을 고르세요.' };
const harinEmail = 'harin@example.com';
const seojun = { displayName: '서준', email: otherEmail };
const harin = { displayName: '하린', email: harinEmail };

const removeCategory = (testApp: TestApp, accessToken: string | undefined, id: number | string, query = '') =>
  request(testApp, 'DELETE', `/api/categories/${id}${query}`, { accessToken });
const getDeletion = (testApp: TestApp, accessToken: string | undefined, id: number | string) =>
  request(testApp, 'GET', `/api/categories/${id}/deletion`, { accessToken });

async function assertDeleted(response: Response, label?: string) {
  assert.equal(response.status, 204, label);
  assert.equal(await response.text(), '', label);
}

async function join(testApp: TestApp, { email, displayName }: { email: string; displayName: string }) {
  assert.equal((await signUp(testApp.url, { email, displayName })).status, 204);
  return (await logIn(testApp, email)).accessToken;
}

async function useSeojun(t: TestContext) {
  const { testApp, accessToken } = await useAccount(t);
  return { testApp, accessToken, otherToken: await join(testApp, seojun) };
}

const basicOf = async (testApp: TestApp, accessToken: string) => (await list(testApp, accessToken))[0].id;

const scheduleBody = (title: string, categoryId: number) =>
  ({ title, startDate: '2027-01-13', endDate: '2027-01-13', recurrence: 'none', categoryId });

async function addSchedule(testApp: TestApp, accessToken: string, categoryId: number, title = '자료 정리') {
  const response = await request(testApp, 'POST', '/api/schedules',
    { accessToken, body: scheduleBody(title, categoryId) });
  assert.equal(response.status, 201, title);
  return ((await response.json()) as { id: number }).id;
}

async function completeSchedule(testApp: TestApp, accessToken: string, id: number) {
  await assertDeleted(await request(testApp, 'PUT', `/api/schedules/${id}/completions/0`, { accessToken }));
}

async function readSchedules(testApp: TestApp) {
  const { rows } = await testApp.pool.query<{ id: number; category_id: number; title: string }>(
    'SELECT id, user_id, category_id, title FROM schedules ORDER BY id');
  return rows;
}

async function readShares(testApp: TestApp) {
  const { rows } = await testApp.pool.query<{ category_id: number; email: string }>(
    `SELECT s.category_id, u.email FROM share_categories s JOIN users u ON u.id = s.subscriber_id
     ORDER BY s.category_id, u.email`);
  return rows;
}

async function readState(testApp: TestApp) {
  return [
    (await testApp.pool.query('SELECT * FROM categories ORDER BY id')).rows,
    await readSchedules(testApp),
    await readShares(testApp),
    (await testApp.pool.query('SELECT * FROM completions ORDER BY schedule_id, occurrence_index')).rows,
  ];
}

async function requestShare(testApp: TestApp, ownerEmail: string, subscriberEmail: string) {
  const { rows } = await testApp.pool.query<{ id: number }>(
    `INSERT INTO share_requests (owner_id, subscriber_id, reason)
     SELECT o.id, s.id, '일정 공유' FROM users o, users s WHERE o.email = $1 AND s.email = $2 RETURNING id`,
    [ownerEmail, subscriberEmail]);
  return rows[0].id;
}

// 첫 요청을 prefix로 시작하는 SQL 앞에서 멈추고, 둘째 요청이 잠금을 기다리는 것을 확인한 뒤 이어 간다
async function overlap(
  t: TestContext,
  testApp: TestApp,
  first: () => Promise<Response>,
  second: () => Promise<Response>,
  prefix = 'COMMIT',
): Promise<[Response, Response]> {
  await warmPool(testApp, 3);
  let later: Promise<Response> | undefined;
  holdFirstQuery(t, prefix, async (run) => {
    later = second();
    await waitForLock(t, testApp.pool);
    return run();
  });
  const response = await first();
  assert.ok(later, `첫 요청이 ${prefix}까지 가지 않았습니다. 응답 ${response.status}`);
  return [response, await later];
}

test('BR-17 카테고리를 삭제하며 일정을 옮기거나 함께 삭제한다', { timeout: 60_000 }, async (t) => {
  const { testApp, accessToken, otherToken } = await useSeojun(t);
  const basic = await basicOf(testApp, accessToken);
  const work = (await addCategory(testApp, accessToken, '업무')).id;
  const personal = (await addCategory(testApp, accessToken, '개인')).id;
  const moved = [await addSchedule(testApp, accessToken, work), await addSchedule(testApp, accessToken, work)];
  const deleted = [await addSchedule(testApp, accessToken, personal), await addSchedule(testApp, accessToken, personal)];
  const otherWork = (await addCategory(testApp, otherToken, '업무')).id;
  const others = await addSchedule(testApp, otherToken, otherWork);
  await completeSchedule(testApp, accessToken, moved[0]);
  await completeSchedule(testApp, accessToken, deleted[0]);
  await completeSchedule(testApp, otherToken, others);
  const placed = async () => (await readSchedules(testApp)).map((row) => [row.id, row.category_id]);
  const completed = async () => (await testApp.pool.query<{ schedule_id: number }>(
    'SELECT schedule_id FROM completions ORDER BY schedule_id')).rows.map((row) => row.schedule_id);

  await assertDeleted(await removeCategory(testApp, accessToken, work, '?schedules=move'));
  assert.deepEqual(await placed(),
    [[moved[0], basic], [moved[1], basic], [deleted[0], personal], [deleted[1], personal], [others, otherWork]]);
  assert.deepEqual(await completed(), [moved[0], deleted[0], others]);

  await assertDeleted(await removeCategory(testApp, accessToken, personal, '?schedules=delete'));
  assert.deepEqual(await placed(), [[moved[0], basic], [moved[1], basic], [others, otherWork]]);
  assert.deepEqual(await completed(), [moved[0], others]);

  // 일정이 없으면 처리 방법이 있어도 없어도 된다
  for (const query of ['', '?schedules=move', '?schedules=delete']) {
    const empty = (await addCategory(testApp, accessToken, '빈 것')).id;
    await assertDeleted(await removeCategory(testApp, accessToken, empty, query), query);
  }
  assert.deepEqual(await names(testApp, accessToken), ['기본']);
  assert.deepEqual(await names(testApp, otherToken), ['기본', '업무']);
  assert.deepEqual(await placed(), [[moved[0], basic], [moved[1], basic], [others, otherWork]]);
});

test('BR-17 처리 방법이 없거나 틀리면 400이고 그대로다', async (t) => {
  const { testApp, accessToken } = await useSeojun(t);
  const work = (await addCategory(testApp, accessToken, '업무')).id;
  await addSchedule(testApp, accessToken, work);
  await shareCategories(testApp.pool, otherEmail, [work]);
  const before = await readState(testApp);

  await assertResponse(await removeCategory(testApp, accessToken, work), 400, chooseHandling);
  for (const query of ['?schedules=', '?schedules=keep', '?schedules=move&schedules=delete']) {
    await assertResponse(await removeCategory(testApp, accessToken, work, query), 400, badRequest, query);
  }
  assert.deepEqual(await readState(testApp), before);
});

test("BR-18 '기본'과 남의 카테고리는 삭제할 수 없다", { timeout: 60_000 }, async (t) => {
  const { testApp, accessToken, otherToken } = await useSeojun(t);
  const basic = await basicOf(testApp, accessToken);
  await addSchedule(testApp, accessToken, basic);
  const others = (await addCategory(testApp, otherToken, '업무')).id;
  await addSchedule(testApp, otherToken, others);
  const before = await readState(testApp);
  const queries = ['', '?schedules=move', '?schedules=delete'];

  for (const query of queries) {
    await assertResponse(await removeCategory(testApp, accessToken, basic, query), 409, basicUndeletable, query);
    for (const id of [others, maxId]) {
      await assertResponse(await removeCategory(testApp, accessToken, id, query), 404, categoryNotFound,
        `${id}${query}`);
    }
  }
  for (const id of [others, maxId]) {
    await assertResponse(await getDeletion(testApp, accessToken, id), 404, categoryNotFound, String(id));
  }
  for (const id of ['0', 'abc']) {
    await assertResponse(await removeCategory(testApp, accessToken, id), 400, badRequest, id);
    await assertResponse(await getDeletion(testApp, accessToken, id), 400, badRequest, id);
  }
  await assertResponse(await removeCategory(testApp, undefined, others, '?schedules=delete'), 401, unauthorized);
  await assertResponse(await getDeletion(testApp, undefined, others), 401, unauthorized);
  assert.deepEqual(await readState(testApp), before);
  // '기본'도 안내는 답한다
  await assertResponse(await getDeletion(testApp, accessToken, basic), 200,
    { scheduleCount: 1, sharedWith: [], endsShareWith: [], defaultSharedWith: [] });
});

test("BR-19 '기본'이 공유 중이면 옮긴 일정이 구독자에게 보인다", async (t) => {
  const { testApp, accessToken, otherToken } = await useSeojun(t);
  const basic = await basicOf(testApp, accessToken);
  const work = (await addCategory(testApp, accessToken, '업무')).id;
  await addSchedule(testApp, accessToken, work, '주간 보고');
  await addSchedule(testApp, accessToken, work, '제안서 작성');
  await shareCategories(testApp.pool, otherEmail, [basic]);
  const seen = async () => {
    const response = await request(testApp, 'GET', '/api/schedules', { accessToken: otherToken });
    assert.equal(response.status, 200);
    const items = (await response.json()) as { title: string; categoryName: string }[];
    return items.map((item) => [item.title, item.categoryName]).sort();
  };

  await assertResponse(await getDeletion(testApp, accessToken, work), 200,
    { scheduleCount: 2, sharedWith: [], endsShareWith: [], defaultSharedWith: [seojun] });
  assert.deepEqual(await seen(), []);
  await assertDeleted(await removeCategory(testApp, accessToken, work, '?schedules=move'));
  assert.deepEqual(await seen(), [['제안서 작성', '기본'], ['주간 보고', '기본']]);
});

test('BR-23 마지막 공유 카테고리를 삭제하면 공유가 끝난다', { timeout: 60_000 }, async (t) => {
  const { testApp, accessToken, otherToken } = await useSeojun(t);
  await join(testApp, harin);
  const work = (await addCategory(testApp, accessToken, '업무')).id;
  const personal = (await addCategory(testApp, accessToken, '개인')).id;
  const otherBasic = await basicOf(testApp, otherToken);
  // 늦게 가입한 하린을 먼저 공유해 상대가 사용자 ID 순인지 본다
  await shareCategories(testApp.pool, harinEmail, [work]);
  await shareCategories(testApp.pool, otherEmail, [work, personal]);
  await shareCategories(testApp.pool, email, [otherBasic]);
  const reverse = { category_id: otherBasic, email };

  await assertResponse(await getDeletion(testApp, accessToken, work), 200,
    { scheduleCount: 0, sharedWith: [seojun, harin], endsShareWith: [harin], defaultSharedWith: [] });
  await assertDeleted(await removeCategory(testApp, accessToken, work));
  assert.deepEqual(await readShares(testApp), [reverse, { category_id: personal, email: otherEmail }]);

  await assertResponse(await getDeletion(testApp, accessToken, personal), 200,
    { scheduleCount: 0, sharedWith: [seojun], endsShareWith: [seojun], defaultSharedWith: [] });
  await assertDeleted(await removeCategory(testApp, accessToken, personal));
  assert.deepEqual(await readShares(testApp), [reverse]);
});

test('BR-17 카테고리를 지우지 못하면 일정도 옮기지 않는다', async (t) => {
  const { testApp, accessToken } = await useAccount(t);
  const work = (await addCategory(testApp, accessToken, '업무')).id;
  await completeSchedule(testApp, accessToken, await addSchedule(testApp, accessToken, work));
  await addSchedule(testApp, accessToken, work);
  const before = await readState(testApp);

  breakQueries(t, 'DELETE FROM categories', 'categories');
  for (const query of ['?schedules=move', '?schedules=delete']) {
    assert.equal((await removeCategory(testApp, accessToken, work, query)).status, 500, query);
    assert.deepEqual(await readState(testApp), before, query);
  }
});

test('BR-17 카테고리 삭제와 일정 저장이 겹쳐도 500이 되지 않는다', { timeout: 60_000 }, async (t) => {
  const { testApp, accessToken } = await useAccount(t);
  const basic = await basicOf(testApp, accessToken);
  const findSchedule = async (id: number) => (await readSchedules(testApp)).find((row) => row.id === id);
  const save = (id: number, title: string, categoryId: number) =>
    request(testApp, 'PUT', `/api/schedules/${id}`, { accessToken, body: scheduleBody(title, categoryId) });

  await t.test('삭제가 먼저이면 그 카테고리로 옮기는 수정은 404이다', async (s) => {
    const work = (await addCategory(testApp, accessToken, '수정')).id;
    await addSchedule(testApp, accessToken, work);
    const outside = await addSchedule(testApp, accessToken, basic);
    const [removed, saved] = await overlap(s, testApp,
      () => removeCategory(testApp, accessToken, work, '?schedules=move'),
      () => save(outside, '바꾼 제목', work),
      'UPDATE schedules SET category_id');
    await assertDeleted(removed);
    await assertResponse(saved, 404, categoryNotFound);
    const row = await findSchedule(outside);
    assert.deepEqual([row?.category_id, row?.title], [basic, '자료 정리']);
  });

  await t.test('삭제가 먼저이면 그 카테고리의 등록은 404이다', async (s) => {
    const work = (await addCategory(testApp, accessToken, '등록')).id;
    const before = await readSchedules(testApp);
    const [removed, created] = await overlap(s, testApp,
      () => removeCategory(testApp, accessToken, work),
      () => request(testApp, 'POST', '/api/schedules', { accessToken, body: scheduleBody('새 일정', work) }));
    await assertDeleted(removed);
    await assertResponse(created, 404, categoryNotFound);
    assert.deepEqual(await readSchedules(testApp), before);
  });

  await t.test('등록이 먼저이면 처리 방법 없는 삭제는 400이다', async (s) => {
    const work = (await addCategory(testApp, accessToken, '먼저')).id;
    const before = (await readSchedules(testApp)).length;
    await warmPool(testApp, 3);
    const client = await testApp.pool.connect();
    let removing: Promise<Response>;
    try {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO schedules (user_id, category_id, title, start_date, end_date, recurrence)
         SELECT user_id, id, '새 일정', '2027-01-13', '2027-01-13', 'none' FROM categories WHERE id = $1`, [work]);
      removing = removeCategory(testApp, accessToken, work);
      await waitForLock(s, testApp.pool);
      await client.query('COMMIT');
    } finally {
      // 실패해 커밋하지 못했으면 연결을 버려 되돌린다
      client.release(true);
    }
    await assertResponse(await removing, 400, chooseHandling);
    assert.ok((await names(testApp, accessToken)).includes('먼저'));
    assert.equal((await readSchedules(testApp)).length, before + 1);
  });

  await t.test('소속 일정의 수정이 먼저이면 새 제목으로 옮긴다', async (s) => {
    const work = (await addCategory(testApp, accessToken, '제목')).id;
    const inside = await addSchedule(testApp, accessToken, work);
    const [saved, removed] = await overlap(s, testApp,
      () => save(inside, '바꾼 제목', work),
      () => removeCategory(testApp, accessToken, work, '?schedules=move'));
    assert.equal(saved.status, 200);
    await assertDeleted(removed);
    const row = await findSchedule(inside);
    assert.deepEqual([row?.category_id, row?.title], [basic, '바꾼 제목']);
  });
});

test('BR-23 카테고리 삭제와 승인이 겹쳐도 500이 되지 않는다', { timeout: 60_000 }, async (t) => {
  const { testApp, accessToken, otherToken } = await useSeojun(t);
  const approve = (token: string, id: number, categoryId: number) =>
    request(testApp, 'POST', `/api/share-requests/${id}/approve`,
      { accessToken: token, body: { categoryIds: [categoryId] } });
  const statusOf = async (id: number) => (await testApp.pool.query<{ status: string }>(
    'SELECT status FROM share_requests WHERE id = $1', [id])).rows[0].status;

  await t.test('삭제가 먼저이면 승인은 404이고 요청은 대기이다', async (s) => {
    const work = (await addCategory(testApp, accessToken, '업무')).id;
    const id = await requestShare(testApp, email, otherEmail);
    const [removed, approved] = await overlap(s, testApp,
      () => removeCategory(testApp, accessToken, work), () => approve(accessToken, id, work));
    await assertDeleted(removed);
    await assertResponse(approved, 404, categoryNotFound);
    assert.equal(await statusOf(id), 'pending');
    assert.deepEqual(await readShares(testApp), []);
  });

  await t.test('승인이 먼저이면 삭제가 그 공유를 끝낸다', async (s) => {
    const work = (await addCategory(testApp, otherToken, '업무')).id;
    const id = await requestShare(testApp, otherEmail, email);
    const [approved, removed] = await overlap(s, testApp,
      () => approve(otherToken, id, work), () => removeCategory(testApp, otherToken, work));
    await assertDeleted(approved);
    await assertDeleted(removed);
    assert.equal(await statusOf(id), 'approved');
    assert.deepEqual(await readShares(testApp), []);
  });
});

test('O-11 카테고리 삭제는 숫자와 참거짓만 로그에 남긴다', async (t) => {
  const { testApp, accessToken } = await useAccount(t);
  const basic = await basicOf(testApp, accessToken);
  const { rows } = await testApp.pool.query<{ id: number }>('SELECT id FROM users');
  const work = (await addCategory(testApp, accessToken, '업무')).id;
  const personal = (await addCategory(testApp, accessToken, '개인')).id;
  const empty = (await addCategory(testApp, accessToken, '여행')).id;
  await addSchedule(testApp, accessToken, work);
  await addSchedule(testApp, accessToken, work);
  await addSchedule(testApp, accessToken, personal);
  const lines: string[] = [];
  for (const method of ['log', 'error'] as const) {
    t.mock.method(console, method, (...values: unknown[]) => { lines.push(format(...values)); });
  }

  await assertDeleted(await removeCategory(testApp, accessToken, work, '?schedules=move'));
  await assertDeleted(await removeCategory(testApp, accessToken, personal, '?schedules=delete'));
  await assertDeleted(await removeCategory(testApp, accessToken, empty));
  assert.equal((await removeCategory(testApp, accessToken, basic)).status, 409);

  const event = (id: number, count: number, deleted: boolean) =>
    `[event] categoryDeleted userId=${rows[0].id} categoryId=${id} scheduleCount=${count} schedulesDeleted=${deleted}`;
  await t.waitFor(() => assert.deepEqual(lines.filter((line) => line.startsWith('[event]')),
    [event(work, 2, false), event(personal, 1, true), event(empty, 0, false)]));
  assert.doesNotMatch(lines.join('\n'), /업무|개인|여행/);
});
