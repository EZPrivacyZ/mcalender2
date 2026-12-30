import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { format } from 'node:util';
import type { Pool } from 'pg';
import type { Clock } from '../src/application/ports.ts';
import { createClock } from '../src/infrastructure/clock.ts';
import {
  breakQueries, holdFirstQuery, logIn, request, shareCategories, signUp, startTestApp, waitForLock,
} from './testApp.ts';
import type { TestApp } from './testApp.ts';

type Schedule = {
  id: number; title: string; startDate: string; endDate: string; startTime: string | null; endTime: string | null;
  categoryId: number; categoryName: string; recurrence: string;
};

const email = 'jimin@example.com';
const otherEmail = 'other@example.com';
const maxId = 2_147_483_647;

const unauthorized = { message: '로그인이 필요합니다. 다시 로그인하세요.' };
const badRequest = { message: '요청 형식이 올바르지 않습니다.' };
const scheduleNotFound = { message: '일정을 찾을 수 없습니다. 삭제되었거나 공유가 끝났습니다.' };
const categoryNotFound = { message: '카테고리를 찾을 수 없습니다. 이미 삭제되었을 수 있습니다.' };
const recurrenceConflict = { message: '저장된 반복 주기와 다릅니다. 일정을 다시 열어 확인하세요.' };
const moveOutOfRange = { message: '날짜를 1900년부터 2100년 사이로 고르세요.' };

const titleProblem = '제목을 1~100자로 입력하세요.';
const dateMissing = '시작일과 종료일을 고르세요.';
const dateRange = '날짜를 1900년부터 2100년 사이로 고르세요.';
const timeMissing = '시작 시간과 종료 시간을 모두 입력하거나 모두 비우세요.';
const endBeforeStart = '종료가 시작보다 빠릅니다. 종료 날짜나 시간을 고치세요.';

const plain = { title: '자료 정리', startDate: '2027-01-13', endDate: '2027-01-14', recurrence: 'none' };
const report = {
  title: '주간 보고', startDate: '2027-01-04', endDate: '2027-01-04', startTime: '09:00', endTime: '10:00',
  recurrence: 'weekly',
};
// 하루짜리 종일 일정
const oneDay = (date: string, recurrence = 'none') => ({ title: '자료 정리', startDate: date, endDate: date, recurrence });

async function useAccount(t: TestContext, clock?: Clock) {
  const testApp = await startTestApp(clock);
  t.after(() => testApp.close(), { timeout: 5_000 });
  assert.equal((await signUp(testApp.url)).status, 204);
  return { testApp, accessToken: (await logIn(testApp)).accessToken };
}

async function useTwoAccounts(t: TestContext) {
  const { testApp, accessToken } = await useAccount(t);
  assert.equal((await signUp(testApp.url, { email: otherEmail })).status, 204);
  return { testApp, accessToken, otherToken: (await logIn(testApp, otherEmail)).accessToken };
}

const create = (testApp: TestApp, accessToken?: string, body?: unknown) =>
  request(testApp, 'POST', '/api/schedules', { accessToken, body });
const update = (testApp: TestApp, accessToken: string | undefined, id: number | string, body?: unknown) =>
  request(testApp, 'PUT', `/api/schedules/${id}`, { accessToken, body });
const remove = (testApp: TestApp, accessToken: string | undefined, id: number | string) =>
  request(testApp, 'DELETE', `/api/schedules/${id}`, { accessToken });
const complete = (testApp: TestApp, accessToken: string | undefined, id: number | string, index: number | string) =>
  request(testApp, 'PUT', `/api/schedules/${id}/completions/${index}`, { accessToken });
const uncomplete = (testApp: TestApp, accessToken: string | undefined, id: number | string, index: number | string) =>
  request(testApp, 'DELETE', `/api/schedules/${id}/completions/${index}`, { accessToken });
const move = (testApp: TestApp, accessToken: string | undefined, id: number | string, body?: unknown) =>
  request(testApp, 'POST', `/api/schedules/${id}/move`, { accessToken, body });

async function assertResponse(response: Response, status: number, body: unknown, label?: string) {
  assert.equal(response.status, status, label);
  assert.deepEqual(await response.json(), body, label);
}

async function assertEmpty(response: Response, label?: string) {
  assert.equal(response.status, 204, label);
  assert.equal(await response.text(), '', label);
}

async function add(testApp: TestApp, accessToken: string, body: unknown): Promise<Schedule> {
  const response = await create(testApp, accessToken, body);
  assert.equal(response.status, 201, JSON.stringify(body));
  return (await response.json()) as Schedule;
}

async function readSchedules(pool: Pool) {
  const { rows } = await pool.query(`SELECT id, user_id, category_id, title, start_date::text, end_date::text,
    start_time::text, end_time::text, recurrence FROM schedules ORDER BY id`);
  return rows;
}

async function readCompletions(pool: Pool) {
  const { rows } = await pool.query<{ schedule_id: number; occurrence_index: number }>(
    'SELECT schedule_id, occurrence_index FROM completions ORDER BY 1, 2');
  return rows;
}

const readState = async (pool: Pool) => [await readSchedules(pool), await readCompletions(pool)];

const completedIndexes = async (pool: Pool) => (await readCompletions(pool)).map((row) => row.occurrence_index);

async function readDates(pool: Pool, id: number) {
  const row = (await readSchedules(pool)).find((schedule) => schedule.id === id);
  assert.ok(row, `일정 ${id}이 없습니다.`);
  return [row.start_date, row.end_date];
}

async function readOwner(pool: Pool, ownerEmail: string = email) {
  const { rows } = await pool.query<{ userId: number; categoryId: number }>(
    `SELECT u.id AS "userId", c.id AS "categoryId" FROM users u
     JOIN categories c ON c.user_id = u.id AND c.name = '기본' WHERE u.email = $1`, [ownerEmail]);
  return rows[0];
}

// 첫 요청을 커밋 직전에 멈추고, 둘째 요청이 잠금을 기다리는 것을 확인한 뒤 커밋한다
async function overlap(
  t: TestContext,
  testApp: TestApp,
  first: () => Promise<Response>,
  second: () => Promise<Response>,
): Promise<[Response, Response]> {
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

test('BR-03 저장한 날짜와 시각이 서버 시간대와 관계없이 그대로 돌아온다', async (t) => {
  const { testApp, accessToken } = await useAccount(t);
  const { userId, categoryId } = await readOwner(testApp.pool);
  const originalTimeZone = process.env.TZ;
  t.after(() => {
    if (originalTimeZone === undefined) delete process.env.TZ;
    else process.env.TZ = originalTimeZone;
  });
  for (const timeZone of ['UTC', 'Asia/Seoul', 'America/New_York']) {
    process.env.TZ = timeZone;
    const saved = await add(testApp, accessToken, report);
    const expected = { id: saved.id, ...report, categoryId, categoryName: '기본' };
    assert.deepEqual(saved, expected, timeZone);
    await assertResponse(await update(testApp, accessToken, saved.id, report), 200, expected, timeZone);
    assert.deepEqual((await readSchedules(testApp.pool)).at(-1), {
      id: saved.id, user_id: userId, category_id: categoryId, title: '주간 보고',
      start_date: '2027-01-04', end_date: '2027-01-04', start_time: '09:00:00', end_time: '10:00:00',
      recurrence: 'weekly',
    }, timeZone);
  }
});

test("FR-04 카테고리와 시간을 생략하면 '기본'의 종일 일정이 된다", async (t) => {
  const { testApp, accessToken } = await useAccount(t);
  const { categoryId } = await readOwner(testApp.pool);
  for (const body of [plain, { ...plain, startTime: null, endTime: null }]) {
    const saved = await add(testApp, accessToken, body);
    assert.ok(Number.isInteger(saved.id));
    assert.deepEqual(saved,
      { id: saved.id, ...plain, startTime: null, endTime: null, categoryId, categoryName: '기본' });
  }
  const rows = await readSchedules(testApp.pool);
  assert.deepEqual(rows.map((row) => [row.category_id, row.start_time, row.end_time]),
    [[categoryId, null, null], [categoryId, null, null]]);
});

test('BR-03 시간이 겹치는 일정도 저장한다', async (t) => {
  const { testApp, accessToken } = await useAccount(t);
  await add(testApp, accessToken, report);
  await add(testApp, accessToken, report);
  assert.equal((await readSchedules(testApp.pool)).length, 2);
});

test('FR-04 잘못된 입력은 칸과 문구로 거부하고 저장하지 않는다', { timeout: 60_000 }, async (t) => {
  const { testApp, accessToken } = await useAccount(t);
  const { id } = await add(testApp, accessToken, plain);
  const before = await readSchedules(testApp.pool);

  const fields = (changes: Record<string, unknown>, fieldErrors: Record<string, string>):
    [body: unknown, expected: unknown] => [{ ...plain, ...changes }, { fieldErrors }];
  const rejected: [body: unknown, expected: unknown][] = [
    ...['', '   ', '가'.repeat(101), '😀'.repeat(101), 1, undefined]
      .map((title) => fields({ title }, { title: titleProblem })),
    ...[undefined, null, '', 20270113, '2027-02-29', '2027-1-4', '10000-01-01'].flatMap((date) => [
      fields({ startDate: date }, { startDate: dateMissing }),
      fields({ endDate: date }, { endDate: dateMissing }),
    ]),
    fields({ startDate: undefined, endDate: undefined }, { startDate: dateMissing }),
    fields({ startDate: '1899-12-31' }, { startDate: dateRange }),
    fields({ endDate: '2101-01-01' }, { endDate: dateRange }),
    fields({ startDate: '1899-12-31', endDate: '2101-01-01' }, { startDate: dateRange, endDate: dateRange }),
    fields({ startTime: '09:00' }, { endTime: timeMissing }),
    fields({ endTime: '10:00' }, { startTime: timeMissing }),
    ...['', '24:00', '9:00', '09:00:00', 900].flatMap((time) => [
      fields({ startTime: time, endTime: '10:00' }, { startTime: timeMissing }),
      fields({ startTime: '09:00', endTime: time }, { endTime: timeMissing }),
    ]),
    fields({ startTime: '', endTime: '' }, { startTime: timeMissing }),
    fields({ startTime: '', endTime: null }, { startTime: timeMissing }),
    fields({ endDate: '2027-01-12' }, { endDate: endBeforeStart }),
    fields({ endDate: '2027-01-13', startTime: '10:00', endTime: '09:00' }, { endDate: endBeforeStart }),
    // 다른 오류가 있으면 순서는 보지 않는다
    fields({ endDate: '2027-01-12', startTime: '09:00' }, { endTime: timeMissing }),
    ...['hourly', '', null, undefined].map((recurrence) => fields({ recurrence }, { recurrence: badRequest.message })),
    ...[null, 0, -1, 1.5, '4', 2_147_483_648]
      .map((categoryId) => fields({ categoryId }, { categoryId: badRequest.message })),
    [{}, { fieldErrors: { title: titleProblem, startDate: dateMissing, recurrence: badRequest.message } }],
    fields({ title: '', startTime: '09:00' }, { title: titleProblem, endTime: timeMissing }),
    [undefined, badRequest],
    [[], badRequest],
  ];
  for (const [body, expected] of rejected) {
    const label = JSON.stringify(body);
    await assertResponse(await create(testApp, accessToken, body), 400, expected, `POST ${label}`);
    await assertResponse(await update(testApp, accessToken, id, body), 400, expected, `PUT ${label}`);
  }
  assert.deepEqual(await readSchedules(testApp.pool), before);
});

test('FR-04 제목 100자와 이모지 100개, 날짜 범위의 양 끝을 저장한다', async (t) => {
  const { testApp, accessToken } = await useAccount(t);
  const korean = '가'.repeat(100);
  const emoji = '😀'.repeat(100);
  assert.equal((await add(testApp, accessToken, { ...plain, title: korean })).title, korean);
  assert.equal((await add(testApp, accessToken, { ...plain, title: ` ${emoji} ` })).title, emoji);
  const widest = await add(testApp, accessToken, { ...plain, startDate: '1900-01-01', endDate: '2100-12-31' });
  assert.deepEqual([widest.startDate, widest.endDate], ['1900-01-01', '2100-12-31']);
  const instant = await add(testApp, accessToken,
    { ...oneDay('2027-01-13'), startTime: '09:00', endTime: '09:00' });
  assert.deepEqual([instant.startTime, instant.endTime], ['09:00', '09:00']);

  const rows = await readSchedules(testApp.pool);
  assert.deepEqual(rows.map((row) => row.title), [korean, emoji, '자료 정리', '자료 정리']);
});

test('Q54 반복 일정의 기간은 731일까지이고 반복하지 않으면 제한이 없다', async (t) => {
  const { testApp, accessToken } = await useAccount(t);
  const tooLong = { endDate: '반복 일정의 기간은 2년까지입니다. 종료일을 앞당기세요.' };
  // 2027-01-01부터 731일 뒤는 2029-01-01이다 (2028년이 윤년)
  const longest = { ...plain, startDate: '2027-01-01', endDate: '2029-01-01' };
  const longer = { ...longest, endDate: '2029-01-02' };
  const daily = await add(testApp, accessToken, { ...longest, recurrence: 'daily' });
  const single = await add(testApp, accessToken, longer);
  const before = await readState(testApp.pool);

  for (const recurrence of ['daily', 'weekly', 'monthly', 'yearly']) {
    const body = { ...longer, recurrence, confirmRecurrenceChange: true };
    await assertResponse(await create(testApp, accessToken, body), 400, { fieldErrors: tooLong }, recurrence);
    await assertResponse(await update(testApp, accessToken, single.id, body), 400, { fieldErrors: tooLong }, recurrence);
  }
  await assertResponse(await create(testApp, accessToken, { ...longer, title: '', recurrence: 'daily' }), 400,
    { fieldErrors: { title: titleProblem, ...tooLong } });
  assert.deepEqual(await readState(testApp.pool), before);

  // 윤년이 끼지 않은 기간으로 옮긴 뒤에도 수정할 수 있다
  assert.equal((await move(testApp, accessToken, daily.id, { days: 366, occurrenceIndex: 0 })).status, 200);
  const moved = { ...longest, startDate: '2028-01-02', endDate: '2030-01-02', recurrence: 'daily' };
  assert.equal((await update(testApp, accessToken, daily.id, moved)).status, 200);
});

test('BR-02 다른 사용자의 카테고리로는 등록하거나 수정할 수 없다', async (t) => {
  const { testApp, accessToken } = await useTwoAccounts(t);
  const mine = await readOwner(testApp.pool);
  const other = await readOwner(testApp.pool, otherEmail);
  const { id } = await add(testApp, accessToken, plain);
  const before = await readSchedules(testApp.pool);

  for (const categoryId of [other.categoryId, maxId]) {
    const body = { ...plain, title: '바꾼 제목', categoryId };
    await assertResponse(await create(testApp, accessToken, body), 404, categoryNotFound, `POST ${categoryId}`);
    await assertResponse(await update(testApp, accessToken, id, body), 404, categoryNotFound, `PUT ${categoryId}`);
  }
  assert.deepEqual(await readSchedules(testApp.pool), before);

  const saved = await add(testApp, accessToken, { ...plain, userId: other.userId, user_id: other.userId });
  const row = (await readSchedules(testApp.pool)).find((schedule) => schedule.id === saved.id);
  assert.equal(row?.user_id, mine.userId);
});

test('BR-02 다른 사용자의 일정은 없는 일정과 똑같이 404이다', async (t) => {
  const { testApp, accessToken, otherToken } = await useTwoAccounts(t);
  const { id } = await add(testApp, accessToken, report);
  await assertEmpty(await complete(testApp, accessToken, id, 0));
  const before = await readState(testApp.pool);

  // 주기를 다르게 보내 409보다 404가 먼저인지도 본다
  for (const [token, scheduleId] of [[otherToken, id], [accessToken, maxId]] as const) {
    const responses = {
      update: await update(testApp, token, scheduleId, { ...report, recurrence: 'monthly' }),
      remove: await remove(testApp, token, scheduleId),
      complete: await complete(testApp, token, scheduleId, 1),
      uncomplete: await uncomplete(testApp, token, scheduleId, 0),
      move: await move(testApp, token, scheduleId, { days: 1, occurrenceIndex: 0 }),
    };
    for (const [name, response] of Object.entries(responses)) {
      await assertResponse(response, 404, scheduleNotFound, `${name} ${scheduleId}`);
    }
  }
  assert.deepEqual(await readState(testApp.pool), before);
});

test('BR-07 주기 변경은 확인한 경우에만 하고 완료 기록을 지운다', async (t) => {
  const { testApp, accessToken } = await useTwoAccounts(t);
  const other = await readOwner(testApp.pool, otherEmail);
  const { id } = await add(testApp, accessToken, report);
  const put = (changes: Record<string, unknown>) => update(testApp, accessToken, id, { ...report, ...changes });
  const assertSaved = async (changes: Record<string, unknown>) => {
    const response = await put(changes);
    assert.equal(response.status, 200, JSON.stringify(changes));
    return (await response.json()) as Schedule;
  };
  for (const index of [0, 1]) await assertEmpty(await complete(testApp, accessToken, id, index));

  // 제목이나 날짜만 바꾸거나, 주기가 같으면 확인 값이 있어도 기록이 남는다
  for (const changes of [{ title: '월간 보고' }, { startDate: '2027-01-05', endDate: '2027-01-05' },
    { confirmRecurrenceChange: true }]) {
    await assertSaved(changes);
    assert.deepEqual(await completedIndexes(testApp.pool), [0, 1], JSON.stringify(changes));
  }

  const before = await readState(testApp.pool);
  for (const confirmRecurrenceChange of [undefined, false, 'true']) {
    await assertResponse(await put({ recurrence: 'monthly', confirmRecurrenceChange }),
      409, recurrenceConflict, String(confirmRecurrenceChange));
  }
  await assertResponse(
    await put({ recurrence: 'monthly', confirmRecurrenceChange: true, categoryId: other.categoryId }),
    404, categoryNotFound);
  assert.deepEqual(await readState(testApp.pool), before);

  const monthly = await assertSaved({ recurrence: 'monthly', confirmRecurrenceChange: true });
  assert.equal(monthly.recurrence, 'monthly');
  assert.deepEqual(await readCompletions(testApp.pool), []);

  await assertEmpty(await complete(testApp, accessToken, id, 0));
  await assertResponse(await put({ recurrence: 'none' }), 409, recurrenceConflict);
  assert.deepEqual(await completedIndexes(testApp.pool), [0]);
  await assertSaved({ recurrence: 'none', confirmRecurrenceChange: true });
  assert.deepEqual(await readCompletions(testApp.pool), []);
  await assertResponse(await put({ recurrence: 'daily' }), 409, recurrenceConflict);
  assert.equal((await readSchedules(testApp.pool))[0].recurrence, 'none');
});

test('BR-07 완료 기록을 지우지 못하면 주기도 바꾸지 않는다', async (t) => {
  const { testApp, accessToken } = await useAccount(t);
  const { id } = await add(testApp, accessToken, report);
  await assertEmpty(await complete(testApp, accessToken, id, 1));
  const before = await readState(testApp.pool);

  breakQueries(t, 'DELETE FROM completions', 'completions');
  const response = await update(testApp, accessToken, id,
    { ...report, title: '월간 보고', recurrence: 'monthly', confirmRecurrenceChange: true });
  assert.equal(response.status, 500);
  assert.deepEqual(await readState(testApp.pool), before);
});

test('BR-16 회차마다 따로 완료하고 취소하며 되풀이해도 결과가 같다', async (t) => {
  const { testApp, accessToken } = await useAccount(t);
  const { id } = await add(testApp, accessToken, report);

  for (const index of [0, 1, 1]) await assertEmpty(await complete(testApp, accessToken, id, index));
  assert.deepEqual(await readCompletions(testApp.pool),
    [{ schedule_id: id, occurrence_index: 0 }, { schedule_id: id, occurrence_index: 1 }]);

  // 1번은 두 번째부터, 2번은 처음부터 완료하지 않은 회차의 취소이다
  for (const index of [1, 1, 2]) await assertEmpty(await uncomplete(testApp, accessToken, id, index));
  assert.deepEqual(await readCompletions(testApp.pool), [{ schedule_id: id, occurrence_index: 0 }]);
});

test('BR-05 없는 회차는 완료할 수 없다', async (t) => {
  const { testApp, accessToken } = await useAccount(t);
  const monthly = await add(testApp, accessToken, oneDay('2027-01-31', 'monthly'));
  const single = await add(testApp, accessToken, oneDay('2027-01-13'));
  const last = await add(testApp, accessToken, oneDay('2100-12-31', 'daily'));

  for (const [id, index] of [[monthly.id, 1], [single.id, 1], [last.id, 1]]) {
    await assertResponse(await complete(testApp, accessToken, id, index), 404, scheduleNotFound, `${id} ${index}`);
  }
  await assertEmpty(await complete(testApp, accessToken, monthly.id, 2));
  await assertEmpty(await complete(testApp, accessToken, single.id, 0));
  assert.deepEqual(await readCompletions(testApp.pool),
    [{ schedule_id: monthly.id, occurrence_index: 2 }, { schedule_id: single.id, occurrence_index: 0 }]);
});

const moved = (startDate: string, droppedDate: string, hasOccurrence: boolean, nextOccurrenceDate: string | null) =>
  ({ startDate, droppedDate, hasOccurrence, nextOccurrenceDate });

test('BR-15 이동하면 날짜만 옮기고 건너뛰게 된 회차의 완료 기록을 보관한다', { timeout: 30_000 }, async (t) => {
  const { testApp, accessToken } = await useAccount(t);
  const assertMoved = async (id: number, days: number, occurrenceIndex: number, expected: unknown, dates: string[]) => {
    const label = `${id} days=${days} index=${occurrenceIndex}`;
    await assertResponse(await move(testApp, accessToken, id, { days, occurrenceIndex }), 200, expected, label);
    assert.deepEqual(await readDates(testApp.pool, id), dates, label);
  };
  const range = (startDate: string, endDate: string, recurrence: string) =>
    ({ title: '자료 정리', startDate, endDate, recurrence });

  const weekly = await add(testApp, accessToken, oneDay('2027-01-04', 'weekly'));
  await assertMoved(weekly.id, 1, 2, moved('2027-01-05', '2027-01-19', true, '2027-01-26'),
    ['2027-01-05', '2027-01-05']);

  const twoDays = await add(testApp, accessToken, plain);
  await assertMoved(twoDays.id, 1, 0, moved('2027-01-14', '2027-01-14', true, null), ['2027-01-14', '2027-01-15']);

  const threeDays = await add(testApp, accessToken,
    { ...range('2027-01-05', '2027-01-07', 'none'), startTime: '10:00', endTime: '18:00' });
  await assertMoved(threeDays.id, 2, 0, moved('2027-01-07', '2027-01-07', true, null), ['2027-01-07', '2027-01-09']);
  const row = (await readSchedules(testApp.pool)).find((schedule) => schedule.id === threeDays.id);
  assert.deepEqual([row?.start_time, row?.end_time], ['10:00:00', '18:00:00']);

  // 첫 회차가 3월 3일에 걸쳐도 그날에 시작하는 회차가 아니다
  const long = await add(testApp, accessToken, range('2027-01-28', '2027-03-05', 'monthly'));
  await assertMoved(long.id, 3, 1, moved('2027-01-31', '2027-03-03', false, '2027-03-31'),
    ['2027-01-31', '2027-03-08']);

  const lastDay = await add(testApp, accessToken, oneDay('2100-12-30', 'daily'));
  await assertMoved(lastDay.id, 1, 0, moved('2100-12-31', '2100-12-31', true, null), ['2100-12-31', '2100-12-31']);

  // 다음 회차는 2104년이다 (Q53)
  const yearly = await add(testApp, accessToken, oneDay('2096-02-28', 'yearly'));
  await assertMoved(yearly.id, 1, 1, moved('2096-02-29', '2097-03-01', false, null), ['2096-02-29', '2096-02-29']);

  const monthly = await add(testApp, accessToken, oneDay('2027-01-28', 'monthly'));
  await assertEmpty(await complete(testApp, accessToken, monthly.id, 1));
  const kept = [{ schedule_id: monthly.id, occurrence_index: 1 }];
  await assertMoved(monthly.id, 3, 1, moved('2027-01-31', '2027-03-03', false, '2027-03-31'),
    ['2027-01-31', '2027-01-31']);
  await assertResponse(await complete(testApp, accessToken, monthly.id, 1), 404, scheduleNotFound);
  await assertResponse(await uncomplete(testApp, accessToken, monthly.id, 1), 404, scheduleNotFound);
  assert.deepEqual(await readCompletions(testApp.pool), kept);

  await assertMoved(monthly.id, -3, 0, moved('2027-01-28', '2027-01-28', true, '2027-02-28'),
    ['2027-01-28', '2027-01-28']);
  assert.deepEqual(await readCompletions(testApp.pool), kept);
  await assertEmpty(await uncomplete(testApp, accessToken, monthly.id, 1));
  assert.deepEqual(await readCompletions(testApp.pool), []);
});

test('BR-07 주기 변경과 완료가 겹쳐도 옛 순번이 남지 않는다', { timeout: 30_000 }, async (t) => {
  const { testApp, accessToken } = await useAccount(t);
  const changeTo = (id: number, recurrence: string) =>
    update(testApp, accessToken, id, { ...report, recurrence, confirmRecurrenceChange: true });

  await t.test('변경이 먼저이면 완료는 404이다', async (s) => {
    const { id } = await add(testApp, accessToken, report);
    const [changed, completed] = await overlap(s, testApp,
      () => changeTo(id, 'none'), () => complete(testApp, accessToken, id, 1));
    assert.equal(changed.status, 200);
    await assertResponse(completed, 404, scheduleNotFound);
    assert.deepEqual(await readCompletions(testApp.pool), []);
  });

  await t.test('완료가 먼저이면 변경이 그 기록을 지운다', async (s) => {
    const { id } = await add(testApp, accessToken, report);
    const [completed, changed] = await overlap(s, testApp,
      () => complete(testApp, accessToken, id, 1), () => changeTo(id, 'monthly'));
    assert.equal(completed.status, 204);
    assert.equal(changed.status, 200);
    assert.deepEqual(await readCompletions(testApp.pool), []);
  });
});

test('BR-15 이동 두 번이 겹치면 일수가 더해진다', { timeout: 30_000 }, async (t) => {
  const { testApp, accessToken } = await useAccount(t);
  const { id } = await add(testApp, accessToken, oneDay('2027-01-04', 'weekly'));
  const once = () => move(testApp, accessToken, id, { days: 1, occurrenceIndex: 0 });

  const [first, second] = await overlap(t, testApp, once, once);
  assert.deepEqual([first.status, second.status], [200, 200]);
  assert.equal(((await first.json()) as { startDate: string }).startDate, '2027-01-05');
  assert.equal(((await second.json()) as { startDate: string }).startDate, '2027-01-06');
  assert.deepEqual(await readDates(testApp.pool, id), ['2027-01-06', '2027-01-06']);
});

test('BR-15 이동과 완료가 겹치면 옮긴 뒤의 회차로 확인한다', { timeout: 30_000 }, async (t) => {
  const { testApp, accessToken } = await useAccount(t);
  const { id } = await add(testApp, accessToken, oneDay('2027-01-28', 'monthly'));

  const [movedResponse, completed] = await overlap(t, testApp,
    () => move(testApp, accessToken, id, { days: 3, occurrenceIndex: 1 }),
    () => complete(testApp, accessToken, id, 1));
  assert.equal(movedResponse.status, 200);
  await assertResponse(completed, 404, scheduleNotFound);
  assert.deepEqual(await readCompletions(testApp.pool), []);
});

test('FR-04 수정과 삭제가 겹치면 삭제된 일정은 404이다', { timeout: 30_000 }, async (t) => {
  const { testApp, accessToken } = await useAccount(t);

  await t.test('수정이 먼저이면 둘 다 성공하고 일정이 없다', async (s) => {
    const { id } = await add(testApp, accessToken, plain);
    const [updated, removed] = await overlap(s, testApp,
      () => update(testApp, accessToken, id, { ...plain, title: '바꾼 제목' }),
      () => remove(testApp, accessToken, id));
    assert.deepEqual([updated.status, removed.status], [200, 204]);
    assert.deepEqual(await readSchedules(testApp.pool), []);
  });

  await t.test('삭제가 먼저이면 수정은 404이다', async (s) => {
    const { id } = await add(testApp, accessToken, plain);
    const client = await testApp.pool.connect();
    let updating: Promise<Response>;
    try {
      await client.query('BEGIN');
      await client.query('DELETE FROM schedules WHERE id = $1', [id]);
      updating = update(testApp, accessToken, id, { ...plain, title: '바꾼 제목' });
      await waitForLock(s, testApp.pool);
      await client.query('COMMIT');
    } finally {
      // 실패해 커밋하지 못했으면 연결을 버려 잠금을 푼다
      client.release(true);
    }
    await assertResponse(await updating, 404, scheduleNotFound);
    assert.deepEqual(await readSchedules(testApp.pool), []);
  });
});

test('BR-03 옮긴 날짜가 1900~2100년을 벗어나면 400이고 그대로다', async (t) => {
  const { testApp, accessToken } = await useAccount(t);
  const cases: [body: object, occurrenceIndex: number, days: number][] = [
    [oneDay('2100-12-31'), 0, 1],
    [oneDay('1900-01-01'), 0, -1],
    // 종료일만 벗어난다
    [{ ...oneDay('2100-12-30'), endDate: '2100-12-31' }, 0, 1],
    // 첫 회차는 범위 안이고 놓은 날짜만 2101-01-01이다
    [oneDay('2100-12-01', 'daily'), 30, 1],
  ];
  for (const [body, occurrenceIndex, days] of cases) {
    const { id } = await add(testApp, accessToken, body);
    const before = await readSchedules(testApp.pool);
    await assertResponse(await move(testApp, accessToken, id, { days, occurrenceIndex }),
      400, moveOutOfRange, JSON.stringify(body));
    assert.deepEqual(await readSchedules(testApp.pool), before);
  }
});

test('O-05 경로와 이동 값의 형식이 틀리면 400이다', { timeout: 60_000 }, async (t) => {
  const { testApp, accessToken } = await useAccount(t);
  const { id } = await add(testApp, accessToken, plain);
  await assertEmpty(await complete(testApp, accessToken, id, 0));
  const before = await readState(testApp.pool);
  const valid = { days: 1, occurrenceIndex: 0 };

  for (const badId of ['0', '-1', '01', '1.0', '1e3', 'abc', '2147483648', '%E0']) {
    const responses = [
      await update(testApp, accessToken, badId, plain),
      // 경로가 본문보다 먼저이다
      await update(testApp, accessToken, badId, {}),
      await remove(testApp, accessToken, badId),
      await complete(testApp, accessToken, badId, 0),
      await uncomplete(testApp, accessToken, badId, 0),
      await move(testApp, accessToken, badId, valid),
    ];
    for (const response of responses) await assertResponse(response, 400, badRequest, `${response.url} ${badId}`);
  }
  for (const index of ['-1', '01', '1.0', '1e3', 'abc', '73414', '%E0']) {
    await assertResponse(await complete(testApp, accessToken, id, index), 400, badRequest, index);
    await assertResponse(await uncomplete(testApp, accessToken, id, index), 400, badRequest, index);
  }
  const bodies: unknown[] = [
    undefined, [], {},
    ...['1', 1.5, null, undefined, 73_414, -73_414].map((days) => ({ ...valid, days })),
    ...['0', 0.5, null, undefined, -1, 73_414].map((occurrenceIndex) => ({ ...valid, occurrenceIndex })),
  ];
  for (const body of bodies) {
    await assertResponse(await move(testApp, accessToken, id, body), 400, badRequest, JSON.stringify(body));
  }
  assert.deepEqual(await readState(testApp.pool), before);

  // 경계값은 형식 오류가 아니다
  await assertResponse(await move(testApp, accessToken, id, { days: 1, occurrenceIndex: 73_413 }), 404, scheduleNotFound);
  await assertResponse(await remove(testApp, accessToken, maxId), 404, scheduleNotFound);
  await assertResponse(await complete(testApp, accessToken, id, 73_413), 404, scheduleNotFound);
  assert.equal((await move(testApp, accessToken, id, { days: 0, occurrenceIndex: 0 })).status, 200);
  assert.deepEqual(await readState(testApp.pool), before);

  const first = await add(testApp, accessToken, oneDay('1900-01-01'));
  for (const [days, startDate] of [[73_413, '2100-12-31'], [-73_413, '1900-01-01']] as const) {
    const response = await move(testApp, accessToken, first.id, { days, occurrenceIndex: 0 });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).startDate, startDate);
  }
  // 회차가 없으면 이동 범위보다 먼저 404이다
  const last = await add(testApp, accessToken, oneDay('2100-12-31'));
  await assertResponse(await move(testApp, accessToken, last.id, { days: 1, occurrenceIndex: 1 }), 404, scheduleNotFound);
});

test('BR-01 일정은 로그인해야 바꿀 수 있다', async (t) => {
  const { testApp, accessToken } = await useAccount(t);
  const { id } = await add(testApp, accessToken, report);
  await assertEmpty(await complete(testApp, accessToken, id, 0));
  const before = await readState(testApp.pool);

  const responses = [
    await create(testApp, undefined, plain),
    await update(testApp, undefined, id, { ...report, title: '바꾼 제목' }),
    await remove(testApp, undefined, id),
    await complete(testApp, undefined, id, 1),
    await uncomplete(testApp, undefined, id, 0),
    await move(testApp, undefined, id, { days: 1, occurrenceIndex: 0 }),
  ];
  for (const [index, response] of responses.entries()) {
    await assertResponse(response, 401, unauthorized, String(index));
  }
  assert.deepEqual(await readState(testApp.pool), before);
});

test('FR-04 일정을 삭제하면 완료 기록도 사라진다', async (t) => {
  const { testApp, accessToken } = await useAccount(t);
  const { id } = await add(testApp, accessToken, report);
  for (const index of [0, 1]) await assertEmpty(await complete(testApp, accessToken, id, index));

  await assertEmpty(await remove(testApp, accessToken, id));
  assert.deepEqual(await readState(testApp.pool), [[], []]);
  await assertResponse(await remove(testApp, accessToken, id), 404, scheduleNotFound);
});

test('O-11 일정의 업무 사건은 숫자와 참거짓만 로그에 남긴다', async (t) => {
  const { testApp, accessToken } = await useAccount(t);
  const { userId } = await readOwner(testApp.pool);
  const lines: string[] = [];
  for (const method of ['log', 'error'] as const) {
    t.mock.method(console, method, (...values: unknown[]) => { lines.push(format(...values)); });
  }

  const { id } = await add(testApp, accessToken, report);
  for (let count = 0; count < 2; count += 1) await assertEmpty(await complete(testApp, accessToken, id, 1));
  for (let count = 0; count < 2; count += 1) await assertEmpty(await uncomplete(testApp, accessToken, id, 1));
  assert.equal((await move(testApp, accessToken, id, { days: 1, occurrenceIndex: 0 })).status, 200);
  const renamed = { ...report, title: '월간 보고' };
  assert.equal((await update(testApp, accessToken, id, renamed)).status, 200);
  assert.equal((await update(testApp, accessToken, id, { ...renamed, recurrence: 'monthly' })).status, 409);
  const confirmed = { ...renamed, recurrence: 'monthly', confirmRecurrenceChange: true };
  assert.equal((await update(testApp, accessToken, id, confirmed)).status, 200);
  await assertEmpty(await remove(testApp, accessToken, id));

  const target = `userId=${userId} scheduleId=${id}`;
  await t.waitFor(() => assert.deepEqual(lines.filter((line) => line.startsWith('[event]')), [
    `[event] scheduleCreated ${target}`,
    `[event] occurrenceCompleted ${target} occurrenceIndex=1`,
    `[event] occurrenceUncompleted ${target} occurrenceIndex=1`,
    `[event] scheduleMoved ${target} days=1`,
    `[event] scheduleUpdated ${target} recurrenceChanged=false`,
    `[event] scheduleUpdated ${target} recurrenceChanged=true`,
    `[event] scheduleDeleted ${target}`,
  ]));
  assert.doesNotMatch(lines.join('\n'), /주간 보고|월간 보고/);
});

// 여기부터 BE-08. 앱이 읽는 시각은 now이며 기본값은 한국 2027-01-08 09:00이다
const defaultNow = '2027-01-08T00:00:00.000Z';
let now = defaultNow;
const fixedClock = createClock(() => Temporal.Instant.from(now));

const seojunEmail = 'seojun@example.com';
const harinEmail = 'harin@example.com';
const jimin = { displayName: '지민', email };
const seojun = { displayName: '서준', email: seojunEmail };

const periodMissing = '기간의 시작일과 종료일을 모두 입력하세요.';
const periodReversed = '기간의 종료일을 시작일 이후로 고치세요.';
const periodTooLong = { message: '캘린더는 한 번에 42일까지 조회할 수 있습니다.' };

const january = 'from=2027-01-01&to=2027-01-31';

type ListItem = { id: number; title: string; startDate: string; endDate: string; status: string };
type CalendarItem = {
  scheduleId: number; occurrenceIndex: number; title: string; startDate: string; endDate: string; status: string;
  startTime: string | null; endTime: string | null;
};
type Detail = {
  startDate: string;
  occurrence: { occurrenceIndex: number; startDate: string; endDate: string; status: string } | null;
};

async function read<T>(testApp: TestApp, accessToken: string, path: string): Promise<T> {
  const response = await request(testApp, 'GET', path, { accessToken });
  assert.equal(response.status, 200, path);
  return (await response.json()) as T;
}

const readList = (testApp: TestApp, accessToken: string, query = '') =>
  read<ListItem[]>(testApp, accessToken, `/api/schedules?${query}`);
const readCalendar = (testApp: TestApp, accessToken: string, query: string) =>
  read<CalendarItem[]>(testApp, accessToken, `/api/calendar?${query}`);
const titles = async (testApp: TestApp, accessToken: string, query: string) =>
  (await readList(testApp, accessToken, query)).map((item) => item.title);

async function addCategory(testApp: TestApp, accessToken: string, name: string): Promise<number> {
  const response = await request(testApp, 'POST', '/api/categories', { accessToken, body: { name } });
  assert.equal(response.status, 201, name);
  return ((await response.json()) as { id: number }).id;
}

async function join(testApp: TestApp, account: { displayName: string; email: string }) {
  assert.equal((await signUp(testApp.url, account)).status, 204);
  return (await logIn(testApp, account.email)).accessToken;
}

// US-08: 서준이 지민의 '업무'를 공유받는다. 지민의 '개인'은 공유하지 않는다
async function useUs08(t: TestContext) {
  now = defaultNow;
  const { testApp, accessToken: jiminToken } = await useAccount(t, fixedClock);
  const seojunToken = await join(testApp, seojun);
  const work = await addCategory(testApp, jiminToken, '업무');
  const personal = await addCategory(testApp, jiminToken, '개인');
  const myWork = await addCategory(testApp, seojunToken, '업무');

  // 등록한 순서가 정렬 순서와 같지 않게 한다
  const dentist = await add(testApp, seojunToken,
    { ...oneDay('2027-01-08'), title: '치과 예약', startTime: '15:00', endTime: '16:00' });
  const presentation = await add(testApp, seojunToken,
    { ...oneDay('2027-01-08'), title: '발표 준비', endDate: '2027-01-11', categoryId: myWork });
  const proposal = await add(testApp, jiminToken, {
    title: '제안서 작성', startDate: '2027-01-05', endDate: '2027-01-07', startTime: '10:00', endTime: '18:00',
    recurrence: 'none', categoryId: work,
  });
  const weekly = await add(testApp, jiminToken, { ...report, categoryId: work });
  const estimate = await add(testApp, seojunToken,
    { ...oneDay('2027-01-06'), title: '견적서 검토', endDate: '2027-01-07', categoryId: myWork });
  const secret = await add(testApp, jiminToken,
    { ...oneDay('2027-01-08'), title: '개인 약속', categoryId: personal });
  await assertEmpty(await complete(testApp, jiminToken, weekly.id, 0));
  await shareCategories(testApp.pool, seojunEmail, [work]);

  return {
    testApp, jiminToken, seojunToken, work, personal, myWork,
    weekly, proposal, estimate, presentation, dentist, secret,
  };
}

// swagger의 january와 week에 있는 다섯 일정의 공통 값
function us08Values() {
  const work = { categoryName: '업무' };
  const theirs = { owner: jimin, isMine: false };
  const mine = { owner: seojun, isMine: true };
  const allDay = { startTime: null, endTime: null, recurrence: 'none' };
  return {
    weekly: { title: '주간 보고', startDate: '2027-01-04', endDate: '2027-01-04', startTime: '09:00', endTime: '10:00',
      recurrence: 'weekly', ...work, ...theirs },
    proposal: { title: '제안서 작성', startDate: '2027-01-05', endDate: '2027-01-07', startTime: '10:00',
      endTime: '18:00', recurrence: 'none', ...work, ...theirs },
    estimate: { title: '견적서 검토', startDate: '2027-01-06', endDate: '2027-01-07', ...allDay, ...work, ...mine },
    presentation: { title: '발표 준비', startDate: '2027-01-08', endDate: '2027-01-11', ...allDay, ...work, ...mine },
    dentist: { title: '치과 예약', startDate: '2027-01-08', endDate: '2027-01-08', startTime: '15:00', endTime: '16:00',
      recurrence: 'none', categoryName: '기본', ...mine },
  };
}

test('BR-12 목록은 기간의 회차로 판정하고 네 기준으로 정렬한다', { timeout: 30_000 }, async (t) => {
  const data = await useUs08(t);
  const { testApp, seojunToken } = data;
  const values = us08Values();
  const expected = [
    { id: data.weekly.id, ...values.weekly, status: 'incomplete' },
    { id: data.proposal.id, ...values.proposal, status: 'overdue' },
    { id: data.estimate.id, ...values.estimate, status: 'overdue' },
    { id: data.presentation.id, ...values.presentation, status: 'inProgress' },
    { id: data.dentist.id, ...values.dentist, status: 'notStarted' },
  ];
  assert.deepEqual(await readList(testApp, seojunToken, january), expected);

  const cases: [query: string, expected: string[]][] = [
    ['sort=start', ['주간 보고', '제안서 작성', '견적서 검토', '발표 준비', '치과 예약']],
    ['sort=owner', ['견적서 검토', '발표 준비', '치과 예약', '주간 보고', '제안서 작성']],
    ['sort=category', ['치과 예약', '주간 보고', '제안서 작성', '견적서 검토', '발표 준비']],
    ['sort=status', ['제안서 작성', '견적서 검토', '발표 준비', '치과 예약', '주간 보고']],
    ['statuses=overdue', ['제안서 작성', '견적서 검토']],
    ['statuses=overdue,done', ['주간 보고', '제안서 작성', '견적서 검토']],
    // 모르는 매개변수는 무시한다
    ['unknown=1', ['주간 보고', '제안서 작성', '견적서 검토', '발표 준비', '치과 예약']],
  ];
  for (const [query, order] of cases) {
    assert.deepEqual(await titles(testApp, seojunToken, `${january}&${query}`), order, query);
  }
  // 상태로 좁혀도 반복 일정의 날짜와 표시는 그대로다
  const [filtered] = await readList(testApp, seojunToken, `${january}&statuses=overdue,done`);
  assert.deepEqual(filtered, expected[0]);

  const later = await readList(testApp, seojunToken, 'from=2027-01-07&to=2027-01-31');
  assert.deepEqual(later.map((item) => item.title),
    ['제안서 작성', '견적서 검토', '발표 준비', '치과 예약', '주간 보고']);
  assert.deepEqual(later.at(-1), { ...expected[0], startDate: '2027-01-11', endDate: '2027-01-11' });
});

test('BR-12 기간과 하루라도 겹치는 일정이 나온다', async (t) => {
  const { testApp, accessToken } = await useAccount(t);
  const { id } = await add(testApp, accessToken, { ...oneDay('2027-01-30'), endDate: '2027-02-02' });
  const cases: [from: string, to: string, ids: number[]][] = [
    ['2027-02-01', '2027-02-28', [id]],
    ['2027-02-02', '2027-02-02', [id]],
    ['2027-01-01', '2027-01-30', [id]],
    ['2027-02-03', '2027-02-28', []],
    ['2027-01-01', '2027-01-29', []],
  ];
  for (const [from, to, ids] of cases) {
    const list = await readList(testApp, accessToken, `from=${from}&to=${to}`);
    assert.deepEqual(list.map((item) => item.id), ids, `${from} ${to}`);
  }
});

test('BR-13 고른 카테고리와 상태만 나오고 볼 수 없는 ID는 무시한다', { timeout: 30_000 }, async (t) => {
  const { testApp, seojunToken, work, personal, myWork } = await useUs08(t);
  const cases: [query: string, expected: string[]][] = [
    [`categoryIds=${myWork}`, ['견적서 검토', '발표 준비']],
    [`categoryIds=${work},${myWork}`, ['주간 보고', '제안서 작성', '견적서 검토', '발표 준비']],
    [`categoryIds=${work}%2C${myWork}&statuses=overdue`, ['제안서 작성', '견적서 검토']],
    [`categoryIds=${personal},${maxId}`, []],
    [`categoryIds=${personal},${myWork},${maxId}`, ['견적서 검토', '발표 준비']],
    [`categoryIds=${myWork},${myWork}`, ['견적서 검토', '발표 준비']],
  ];
  for (const [query, expected] of cases) {
    assert.deepEqual(await titles(testApp, seojunToken, `${january}&${query}`), expected, query);
  }
  const calendar = async (categoryIds: string) =>
    (await readCalendar(testApp, seojunToken, `from=2027-01-03&to=2027-01-09&categoryIds=${categoryIds}`))
      .map((item) => item.title);
  assert.deepEqual(await calendar(`${myWork},${personal}`), ['견적서 검토', '발표 준비']);
  assert.deepEqual(await calendar(`${personal},${maxId}`), []);
});

test('BR-06 캘린더는 회차마다 날짜와 상태를 돌려준다', { timeout: 30_000 }, async (t) => {
  const data = await useUs08(t);
  const { testApp, seojunToken } = data;
  const values = us08Values();
  const occurrence = (scheduleId: number, status: string) => ({ scheduleId, occurrenceIndex: 0, status });
  assert.deepEqual(await readCalendar(testApp, seojunToken, 'from=2027-01-03&to=2027-01-09'), [
    { ...occurrence(data.weekly.id, 'done'), ...values.weekly },
    { ...occurrence(data.proposal.id, 'overdue'), ...values.proposal },
    { ...occurrence(data.estimate.id, 'overdue'), ...values.estimate },
    { ...occurrence(data.presentation.id, 'inProgress'), ...values.presentation },
    { ...occurrence(data.dentist.id, 'notStarted'), ...values.dentist },
  ]);

  const { id } = await add(testApp, seojunToken, oneDay('2027-01-31', 'monthly'));
  const monthly = async (query: string) => (await readCalendar(testApp, seojunToken, query))
    .filter((item) => item.scheduleId === id)
    .map((item) => [item.occurrenceIndex, item.startDate, item.endDate]);
  assert.deepEqual(await monthly('from=2027-02-01&to=2027-02-28'), []);
  assert.deepEqual(await monthly('from=2027-03-01&to=2027-03-31'), [[2, '2027-03-31', '2027-03-31']]);
});

test('BR-22 회차의 완료가 목록의 표시와 상태 필터에 반영된다', { timeout: 30_000 }, async (t) => {
  const { testApp, weekly } = await useUs08(t);
  now = '2027-01-12T03:00:00.000Z';
  const jiminToken = (await logIn(testApp)).accessToken;
  const seojunToken = (await logIn(testApp, seojunEmail)).accessToken;

  const statuses = async () => (await readCalendar(testApp, seojunToken, january))
    .filter((item) => item.scheduleId === weekly.id)
    .map((item) => item.status);
  const listed = async (query: string) => (await readList(testApp, seojunToken, query))
    .filter((item) => item.id === weekly.id)
    .map((item) => [item.startDate, item.status]);

  assert.deepEqual(await statuses(), ['done', 'overdue', 'notStarted', 'notStarted']);
  assert.deepEqual(await listed(january), [['2027-01-04', 'incomplete']]);
  assert.deepEqual(await listed(`${january}&statuses=overdue`), [['2027-01-04', 'incomplete']]);

  await assertEmpty(await complete(testApp, jiminToken, weekly.id, 1));
  assert.deepEqual(await listed(`${january}&statuses=overdue`), []);
  assert.deepEqual(await listed(january), [['2027-01-04', 'incomplete']]);

  for (const index of [2, 3]) await assertEmpty(await complete(testApp, jiminToken, weekly.id, index));
  assert.deepEqual(await statuses(), ['done', 'done', 'done', 'done']);
  assert.deepEqual(await listed(january), [['2027-01-04', 'done']]);
  assert.deepEqual(await listed(''), [['2027-01-04', 'incomplete']]);
});

test('BR-05 길이가 주기보다 긴 회차도 겹치면 모두 나온다', async (t) => {
  const { testApp, accessToken } = await useAccount(t);
  const occurrences = async (id: number, query: string) =>
    (await readCalendar(testApp, accessToken, query)).filter((item) => item.scheduleId === id);

  const short = await add(testApp, accessToken, { ...oneDay('2027-01-04', 'daily'), endDate: '2027-01-06' });
  const overlapping = await occurrences(short.id, 'from=2027-01-05&to=2027-01-05');
  assert.deepEqual(overlapping.map((item) => [item.occurrenceIndex, item.startDate, item.endDate]),
    [[0, '2027-01-04', '2027-01-06'], [1, '2027-01-05', '2027-01-07']]);

  // 400일짜리: 첫 회차부터 2027-02-11에 시작하는 회차까지 모두 겹친다
  const long = await add(testApp, accessToken, { ...oneDay('2026-01-01', 'daily'), endDate: '2027-02-04' });
  const many = await occurrences(long.id, 'from=2027-01-01&to=2027-02-11');
  assert.equal(many.length, 407);
  assert.deepEqual(many.map((item) => item.occurrenceIndex), Array.from({ length: 407 }, (_, index) => index));
});

test('BR-03 서버가 UTC로 전날이어도 한국의 오늘로 지연을 판정한다', async (t) => {
  const originalTimeZone = process.env.TZ;
  t.after(() => {
    if (originalTimeZone === undefined) delete process.env.TZ;
    else process.env.TZ = originalTimeZone;
  });
  process.env.TZ = 'UTC';
  now = defaultNow;
  const { testApp, accessToken } = await useAccount(t, fixedClock);
  const { id } = await add(testApp, accessToken, oneDay('2027-01-07'));
  const day = 'from=2027-01-07&to=2027-01-07';

  // 한국의 1월 7일 23:59:59와 8일 00:00:00
  for (const [instant, status] of [['2027-01-07T14:59:59Z', 'inProgress'], ['2027-01-07T15:00:00Z', 'overdue']]) {
    now = instant;
    const token = (await logIn(testApp)).accessToken;
    assert.deepEqual((await readList(testApp, token, day)).map((item) => item.status), [status], instant);
    assert.deepEqual((await readList(testApp, token)).map((item) => item.status), [status], instant);
    assert.deepEqual((await readCalendar(testApp, token, day)).map((item) => item.status), [status], instant);
    assert.equal((await read<Detail>(testApp, token, `/api/schedules/${id}`)).occurrence?.status, status, instant);
  }
});

test('O-05 조회 조건이 틀리면 400이다', { timeout: 60_000 }, async (t) => {
  const { testApp, accessToken } = await useAccount(t);
  const { id } = await add(testApp, accessToken, report);
  const get = (path: string) => request(testApp, 'GET', path, { accessToken });
  const assertStatus = async (path: string, status: number) =>
    assert.equal((await get(path)).status, status, path);

  const periods: [query: string, fieldErrors: Record<string, string>][] = [
    ['to=2027-01-31', { from: periodMissing }],
    ['from=2027-01-01', { to: periodMissing }],
    ['from=&to=2027-01-31', { from: periodMissing }],
    ['from=2027-01-01&to=2027-02-29', { to: periodMissing }],
    ['from=2027-1-1&to=2027-01-31', { from: periodMissing }],
    ['from=2027-01-01&from=2027-01-01&to=2027-01-31', { from: periodMissing }],
    ['from=&to=', { from: periodMissing }],
    ['from=abc&to=abc', { from: periodMissing }],
    ['from=1899-12-31&to=2027-01-31', { from: dateRange }],
    ['from=2027-01-01&to=2101-01-01', { to: dateRange }],
    ['from=1899-12-31&to=2101-01-01', { from: dateRange, to: dateRange }],
    ['from=2101-01-01&to=2027-01-01', { from: dateRange }],
    ['from=2027-01-02&to=2027-01-01', { to: periodReversed }],
  ];
  for (const [query, fieldErrors] of periods) {
    for (const path of [`/api/schedules?${query}`, `/api/calendar?${query}`]) {
      await assertResponse(await get(path), 400, { fieldErrors }, path);
    }
  }
  await assertResponse(await get('/api/calendar'), 400, { fieldErrors: { from: periodMissing } });
  await assertStatus('/api/schedules', 200);
  await assertStatus('/api/schedules?from=1900-01-01&to=2100-12-31', 200);
  await assertStatus('/api/schedules?from=2027-01-01&to=2027-01-01', 200);
  await assertStatus('/api/calendar?from=2027-01-01&to=2027-01-01', 200);

  // 42일은 되고 43일은 캘린더만 안 된다
  await assertStatus('/api/calendar?from=2027-01-31&to=2027-03-13', 200);
  await assertResponse(await get('/api/calendar?from=2027-01-31&to=2027-03-14'), 400, periodTooLong);
  await assertStatus('/api/schedules?from=2027-01-31&to=2027-03-14', 200);

  const badCategoryIds = ['categoryIds=', 'categoryIds=1,', 'categoryIds=1,,2', 'categoryIds=01', 'categoryIds=0',
    'categoryIds=2147483648', 'categoryIds=1,%202', 'categoryIds=%E0', 'categoryIds=1&categoryIds=2'];
  const badListValues = ['statuses=', 'statuses=incomplete', 'statuses=overdue,', 'statuses=done&statuses=done',
    'sort=', 'sort=title', 'sort=toString', 'sort=start&sort=start'];
  const malformed = [
    ...[...badCategoryIds, ...badListValues].map((query) => `/api/schedules?${query}`),
    ...badCategoryIds.map((query) => `/api/calendar?${january}&${query}`),
    // 형식 오류가 기간 오류보다 먼저이다
    '/api/schedules?sort=title&from=abc',
    '/api/calendar?categoryIds=0',
    ...['', '-1', '01', '73414', '0&occurrenceIndex=0']
      .map((index) => `/api/schedules/${id}?occurrenceIndex=${index}`),
    ...['0', '01', 'abc', '2147483648'].map((badId) => `/api/schedules/${badId}`),
    // 400이 404보다 먼저이다
    `/api/schedules/${maxId}?occurrenceIndex=-1`,
  ];
  for (const path of malformed) await assertResponse(await get(path), 400, badRequest, path);

  for (const categoryIds of ['1,2', '1%2C2', '4,4', String(maxId)]) {
    await assertStatus(`/api/schedules?categoryIds=${categoryIds}`, 200);
    await assertStatus(`/api/calendar?${january}&categoryIds=${categoryIds}`, 200);
  }
  await assertStatus(`/api/calendar?${january}&sort=title&statuses=incomplete`, 200);
  await assertResponse(await get(`/api/schedules/${id}?occurrenceIndex=73413`), 404, scheduleNotFound);
});

test('BR-02 일정 한 건은 볼 수 있는 사람에게만 나온다', { timeout: 30_000 }, async (t) => {
  const data = await useUs08(t);
  const { testApp, jiminToken, seojunToken, work, weekly, proposal } = data;
  const values = us08Values();
  const open = (token: string, path: string | number) => read<Detail>(testApp, token, `/api/schedules/${path}`);
  const shared = {
    id: proposal.id, ...values.proposal, categoryId: work,
    occurrence: { occurrenceIndex: 0, startDate: '2027-01-05', endDate: '2027-01-07', status: 'overdue' },
  };
  // completedIndexes가 섞이면 deepEqual이 실패한다
  assert.deepEqual(await open(seojunToken, proposal.id), shared);
  assert.deepEqual(await open(seojunToken, `${proposal.id}?occurrenceIndex=0`), shared);

  const series = { id: weekly.id, ...values.weekly, categoryId: work };
  assert.deepEqual(await open(seojunToken, weekly.id), { ...series, occurrence: null });
  // startDate와 endDate는 첫 회차의 것이다
  assert.deepEqual(await open(seojunToken, `${weekly.id}?occurrenceIndex=1`), {
    ...series,
    occurrence: { occurrenceIndex: 1, startDate: '2027-01-11', endDate: '2027-01-11', status: 'notStarted' },
  });
  assert.equal((await open(seojunToken, `${weekly.id}?occurrenceIndex=0`)).occurrence?.status, 'done');

  const monthly = await add(testApp, seojunToken, oneDay('2027-01-31', 'monthly'));
  const hidden: [token: string, path: string][] = [
    [seojunToken, `${data.secret.id}`],
    [seojunToken, `${data.secret.id}?occurrenceIndex=0`],
    [jiminToken, `${data.estimate.id}`],
    [seojunToken, `${maxId}`],
    [seojunToken, `${proposal.id}?occurrenceIndex=1`],
    [seojunToken, `${monthly.id}?occurrenceIndex=1`],
  ];
  for (const [token, path] of hidden) {
    const response = await request(testApp, 'GET', `/api/schedules/${path}`, { accessToken: token });
    await assertResponse(response, 404, scheduleNotFound, path);
  }
});

test('BR-13 필터 선택지는 나, 표시 이름 순이고 공유된 카테고리만 있다', async (t) => {
  // 하린을 지민보다 먼저 가입시켜 ID 순서와 이름 순서를 다르게 한다
  const testApp = await startTestApp();
  t.after(() => testApp.close(), { timeout: 5_000 });
  const harin = { displayName: '하린', email: harinEmail };
  const harinToken = await join(testApp, harin);
  const jiminToken = await join(testApp, jimin);
  const seojunToken = await join(testApp, seojun);
  const defaultOf = async (ownerEmail: string) => (await readOwner(testApp.pool, ownerEmail)).categoryId;

  const hobby = await addCategory(testApp, harinToken, '취미');
  const work = await addCategory(testApp, jiminToken, '업무');
  const personal = await addCategory(testApp, jiminToken, '개인');
  await addCategory(testApp, jiminToken, '비밀');
  const myWork = await addCategory(testApp, seojunToken, '업무');
  const myPersonal = await addCategory(testApp, seojunToken, '개인');
  const jiminDefault = await defaultOf(email);

  const mine = { owner: seojun, isMine: true, categories: [
    { id: await defaultOf(seojunEmail), name: '기본' }, { id: myWork, name: '업무' }, { id: myPersonal, name: '개인' },
  ] };
  assert.deepEqual(await read(testApp, seojunToken, '/api/filters'), [mine]);

  await shareCategories(testApp.pool, seojunEmail, [hobby]);
  await shareCategories(testApp.pool, seojunEmail, [personal, work, jiminDefault]);
  assert.deepEqual(await read(testApp, seojunToken, '/api/filters'), [
    mine,
    { owner: jimin, isMine: false, categories: [
      { id: jiminDefault, name: '기본' }, { id: work, name: '업무' }, { id: personal, name: '개인' },
    ] },
    { owner: harin, isMine: false, categories: [{ id: hobby, name: '취미' }] },
  ]);
});

test('BR-01 조회는 로그인해야 한다', async (t) => {
  const { testApp, accessToken } = await useAccount(t);
  const { id } = await add(testApp, accessToken, report);
  const paths = ['/api/schedules', `/api/calendar?${january}`, `/api/schedules/${id}`, '/api/filters',
    // 401이 400보다 먼저이다
    '/api/schedules?sort=title', '/api/calendar', '/api/schedules/abc'];
  for (const path of paths) {
    await assertResponse(await request(testApp, 'GET', path), 401, unauthorized, path);
  }
});

// now를 바꾸면 액세스 토큰이 만료되므로 다시 로그인한다
async function loginAt(testApp: TestApp, instant: string) {
  now = instant;
  return (await logIn(testApp)).accessToken;
}

const calendarRows = (items: CalendarItem[]) =>
  items.map((item) => [item.occurrenceIndex, item.startDate, item.endDate, item.status]);
const listRows = (items: ListItem[]) => items.map((item) => [item.title, item.startDate, item.endDate, item.status]);

test('FR-05 일정을 등록하고 늦어진 기간을 고쳐 완료한다', { timeout: 30_000 }, async (t) => {
  now = '2027-01-04T00:00:00Z';
  const { testApp, accessToken } = await useAccount(t, fixedClock);
  let token = accessToken;
  const categoryId = await addCategory(testApp, token, '업무');
  const body = {
    title: '제안서 작성', startDate: '2027-01-05', endDate: '2027-01-07', startTime: '10:00', endTime: '18:00',
    recurrence: 'none', categoryId,
  };
  const { id } = await add(testApp, token, body);
  const assertShown = async (endDate: string, status: string) => {
    const label = `${now} ${endDate} ${status}`;
    assert.deepEqual(listRows(await readList(testApp, token)),
      [['제안서 작성', '2027-01-05', endDate, status]], label);
    assert.deepEqual(calendarRows(await readCalendar(testApp, token, january)),
      [[0, '2027-01-05', endDate, status]], label);
  };
  await assertShown('2027-01-07', 'notStarted');

  // 한국 시각으로 5일 09:59와 10:00, 7일 18:01, 8일 09:00
  for (const [instant, status] of [['2027-01-05T00:59:00Z', 'notStarted'], ['2027-01-05T01:00:00Z', 'inProgress'],
    ['2027-01-07T09:01:00Z', 'inProgress'], ['2027-01-08T00:00:00Z', 'overdue']]) {
    token = await loginAt(testApp, instant);
    await assertShown('2027-01-07', status);
  }
  await assertEmpty(await complete(testApp, token, id, 0));
  await assertShown('2027-01-07', 'done');
  await assertEmpty(await uncomplete(testApp, token, id, 0));
  await assertShown('2027-01-07', 'overdue');

  assert.equal((await update(testApp, token, id, { ...body, endDate: '2027-01-08' })).status, 200);
  await assertShown('2027-01-08', 'inProgress');
  await assertEmpty(await complete(testApp, token, id, 0));
  await assertShown('2027-01-08', 'done');

  await assertEmpty(await remove(testApp, token, id));
  assert.deepEqual(await readList(testApp, token), []);
  assert.deepEqual(await readCalendar(testApp, token, january), []);
  await assertResponse(await request(testApp, 'GET', `/api/schedules/${id}`, { accessToken: token }),
    404, scheduleNotFound);
});

test('BR-07 제목과 주기를 바꾸면 모든 회차에 반영된다', { timeout: 30_000 }, async (t) => {
  now = '2027-01-13T00:00:00Z';
  const { testApp, accessToken } = await useAccount(t, fixedClock);
  const { id } = await add(testApp, accessToken, report);
  for (const index of [0, 1]) await assertEmpty(await complete(testApp, accessToken, id, index));
  const months = [january, 'from=2027-02-01&to=2027-02-28', 'from=2027-03-01&to=2027-03-31'];
  const assertMonth = async (query: string, title: string, expected: unknown[][]) => {
    const items = await readCalendar(testApp, accessToken, query);
    assert.deepEqual(calendarRows(items), expected, query);
    assert.deepEqual(items.map((item) => item.title), expected.map(() => title), query);
  };

  const renamed = { ...report, title: '정기 보고' };
  assert.equal((await update(testApp, accessToken, id, renamed)).status, 200);
  const weekly = [
    [0, '2027-01-04', '2027-01-04', 'done'], [1, '2027-01-11', '2027-01-11', 'done'],
    [2, '2027-01-18', '2027-01-18', 'notStarted'], [3, '2027-01-25', '2027-01-25', 'notStarted'],
  ];
  await assertMonth(january, '정기 보고', weekly);

  const monthly = { ...renamed, recurrence: 'monthly' };
  await assertResponse(await update(testApp, accessToken, id, monthly), 409, recurrenceConflict);
  await assertMonth(january, '정기 보고', weekly);

  assert.equal((await update(testApp, accessToken, id, { ...monthly, confirmRecurrenceChange: true })).status, 200);
  await assertMonth(months[0], '정기 보고', [[0, '2027-01-04', '2027-01-04', 'overdue']]);
  await assertMonth(months[1], '정기 보고', [[1, '2027-02-04', '2027-02-04', 'notStarted']]);
  await assertMonth(months[2], '정기 보고', [[2, '2027-03-04', '2027-03-04', 'notStarted']]);
  await assertEmpty(await complete(testApp, accessToken, id, 0));
  await assertMonth(january, '정기 보고', [[0, '2027-01-04', '2027-01-04', 'done']]);

  await assertEmpty(await remove(testApp, accessToken, id));
  assert.deepEqual(await readList(testApp, accessToken), []);
  for (const query of months) assert.deepEqual(await readCalendar(testApp, accessToken, query), [], query);
});

test('BR-15 옮긴 일정과 완료 기록이 캘린더와 목록에 반영된다', { timeout: 30_000 }, async (t) => {
  now = '2027-01-06T00:00:00Z';
  const { testApp, accessToken } = await useAccount(t, fixedClock);
  const material = await add(testApp, accessToken, plain);
  const weekly = await add(testApp, accessToken, report);
  await assertEmpty(await complete(testApp, accessToken, weekly.id, 0));
  const rows = async (query: string) => (await readCalendar(testApp, accessToken, query))
    .map((item) => [item.title, item.occurrenceIndex, item.startDate, item.endDate, item.status,
      item.startTime, item.endTime]);
  const weeklyRow = (index: number, date: string, status = 'notStarted') =>
    ['주간 보고', index, date, date, status, '09:00', '10:00'];
  const materialRow = (startDate: string, endDate: string) =>
    ['자료 정리', 0, startDate, endDate, 'notStarted', null, null];

  const original = materialRow('2027-01-13', '2027-01-14');
  assert.deepEqual(await rows(january), [
    weeklyRow(0, '2027-01-04', 'done'), weeklyRow(1, '2027-01-11'), original,
    weeklyRow(2, '2027-01-18'), weeklyRow(3, '2027-01-25'),
  ]);
  assert.deepEqual(await rows('from=2027-01-10&to=2027-01-16'), [weeklyRow(1, '2027-01-11'), original]);
  assert.deepEqual(await rows('from=2027-01-13&to=2027-01-13'), [original]);

  await assertResponse(await move(testApp, accessToken, material.id, { days: 1, occurrenceIndex: 0 }),
    200, moved('2027-01-14', '2027-01-14', true, null));
  await assertResponse(await move(testApp, accessToken, weekly.id, { days: 1, occurrenceIndex: 2 }),
    200, moved('2027-01-05', '2027-01-19', true, '2027-01-26'));

  assert.deepEqual(await rows(january), [
    weeklyRow(0, '2027-01-05', 'done'), weeklyRow(1, '2027-01-12'), materialRow('2027-01-14', '2027-01-15'),
    weeklyRow(2, '2027-01-19'), weeklyRow(3, '2027-01-26'),
  ]);
  assert.deepEqual(listRows(await readList(testApp, accessToken)), [
    ['주간 보고', '2027-01-05', '2027-01-05', 'incomplete'],
    ['자료 정리', '2027-01-14', '2027-01-15', 'notStarted'],
  ]);
});

test('BR-12 캘린더에서 시작일시가 같으면 제목 순이다', async (t) => {
  now = defaultNow;
  const { testApp, accessToken } = await useAccount(t, fixedClock);
  for (const title of ['나', '가']) await add(testApp, accessToken, { ...oneDay('2027-01-08'), title });
  const items = await readCalendar(testApp, accessToken, january);
  assert.deepEqual(items.map((item) => item.title), ['가', '나']);
});
