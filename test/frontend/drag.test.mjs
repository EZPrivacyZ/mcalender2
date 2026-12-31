// FE-09: 드래그 이동
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startStack } from './kit.mjs';

let stack;
before(async () => { stack = await startStack(); }); // 2027-01-08(금) 09:00
after(async () => { await stack?.close(); });

// --- seed
const categoryOf = async (user, name) => {
  const list = await stack.call(user.token, 'GET', '/api/categories');
  return (list.find((c) => c.name === name) ?? (await stack.call(user.token, 'POST', '/api/categories', { name }))).id;
};
const add = async (user, title, startDate, { endDate = startDate, startTime = null, endTime = null, recurrence = 'none' } = {}) =>
  (await stack.call(user.token, 'POST', '/api/schedules', { title, startDate, endDate, startTime, endTime, categoryId: await categoryOf(user, '기본'), recurrence })).id;
const share = async (subscriber, owner) => {
  await stack.call(subscriber.token, 'POST', '/api/share-requests', { email: owner.email, reason: '일정을 보고 싶습니다' });
  const { receivedRequests } = await stack.call(owner.token, 'GET', '/api/shares');
  await stack.call(owner.token, 'POST', `/api/share-requests/${receivedRequests[0].id}/approve`, { categoryIds: [await categoryOf(owner, '기본')] });
};
const saved = async (user, id) => {
  const s = await stack.call(user.token, 'GET', `/api/schedules/${id}`);
  const { startDate, endDate, startTime, endTime } = s;
  return { startDate, endDate, startTime, endTime };
};
// --- /seed

const WEEKLY = "'주간 보고'의 모든 회차를 하루 뒤로 옮겼습니다.";
const FAILED = '옮기지 못해 원래 날짜로 되돌렸습니다. 연결을 확인하고 다시 시도하세요.';

// today를 주면 화면의 오늘만 그 날짜로 옮긴다
async function open(user, { today, ...options } = {}) {
  const page = await stack.openPage(options);
  page.setDefaultTimeout(10_000);
  page.moves = [];
  page.on('request', (r) => r.method() === 'POST' && r.url().endsWith('/move') && page.moves.push(r.postDataJSON()));
  await stack.logIn(page, user);
  await page.locator('[data-view]').waitFor();
  if (today) {
    await page.clock.setFixedTime(new Date(`${today}T03:00:00Z`));
    await page.reload();
    await page.locator('[data-view]').waitFor();
  }
  return page;
}
const noProblems = (page) => assert.deepEqual(page.problems, []);
const button = (page, name) => page.getByRole('button', { name, exact: true });
const cell = (page, date) => page.locator(`[data-view] [data-date="${date}"]`);
const bar = (page, id, index = 0) => page.locator(`[data-view] [data-occurrence="${id}-${index}"]`);
const at = (page, id, index, from) => page.locator(`[data-view] [data-occurrence="${id}-${index}"][data-from="${from}"]`);
const message = (page, text) => page.getByText(text, { exact: true });
const froms = (page) => page.locator('[data-view] [data-occurrence]').evaluateAll((e) => e.map((x) => x.dataset.from).sort());
const moved = (page) => page.waitForResponse((r) => r.url().endsWith('/move') && r.request().method() === 'POST');
// 막대에서 grab 날짜의 열을 잡는 위치와, 놓을 칸의 빈 곳
async function positions(page, element, grab, drop) {
  const [box, from, to] = [await element.boundingBox(), await cell(page, grab).boundingBox(), await cell(page, drop).boundingBox()];
  return { sourcePosition: { x: from.x + from.width / 2 - box.x, y: box.height / 2 }, targetPosition: { x: to.width - 8, y: 8 } };
}
async function drag(page, element, grab, drop) {
  await element.dragTo(cell(page, drop), await positions(page, element, grab, drop));
}
// 마우스를 누른 채 drop 칸 위에 머문다. 끝낼 때는 page.mouse.up()
async function hover(page, element, grab, drop) {
  const { sourcePosition, targetPosition } = await positions(page, element, grab, drop);
  const [box, to] = [await element.boundingBox(), await cell(page, drop).boundingBox()];
  await page.mouse.move(box.x + sourcePosition.x, box.y + sourcePosition.y);
  await page.mouse.down();
  await page.mouse.move(to.x + targetPosition.x, to.y + targetPosition.y, { steps: 5 });
  await page.mouse.move(to.x + targetPosition.x - 1, to.y + targetPosition.y);
}

test('FR-17 여러 날 일정의 가운데를 잡아 이틀 뒤로 옮기면 길이가 유지되고 문구가 없다', async () => {
  const user = await stack.signUp('지민');
  const id = await add(user, '자료 정리', '2027-01-12', { endDate: '2027-01-14' });
  const page = await open(user);
  await at(page, id, 0, '2027-01-12').waitFor();
  const response = moved(page);
  await drag(page, bar(page, id), '2027-01-13', '2027-01-15');
  assert.equal((await response).status(), 200);
  await at(page, id, 0, '2027-01-14').waitFor();
  assert.equal(await bar(page, id).getAttribute('data-to'), '2027-01-16');
  assert.deepEqual(page.moves, [{ days: 2, occurrenceIndex: 0 }]);
  assert.deepEqual(await saved(user, id), { startDate: '2027-01-14', endDate: '2027-01-16', startTime: null, endTime: null });
  assert.equal(await page.getByText(/옮겼|옮기지/).count(), 0);
  assert.equal(await page.getByRole('dialog').count(), 0);
  noProblems(page);
});

test('BR-15 주 단위에서 옮겨도 시각은 그대로이다', async () => {
  const user = await stack.signUp('지민');
  const timed = await add(user, '회의', '2027-01-04', { startTime: '09:00', endTime: '10:00' });
  const long = await add(user, '출장', '2027-01-05', { endDate: '2027-01-06', startTime: '10:00', endTime: '18:00' });
  const page = await open(user);
  await button(page, '주').click();
  await page.locator('[data-view="week"]').waitFor();
  await at(page, timed, 0, '2027-01-04').waitFor();
  await drag(page, bar(page, timed), '2027-01-04', '2027-01-07');
  await at(page, timed, 0, '2027-01-07').waitFor();
  assert.match(await bar(page, timed).textContent(), /09:00~10:00/);
  assert.deepEqual(await saved(user, timed), { startDate: '2027-01-07', endDate: '2027-01-07', startTime: '09:00', endTime: '10:00' });
  await drag(page, bar(page, long), '2027-01-06', '2027-01-04');
  await at(page, long, 0, '2027-01-03').waitFor();
  assert.deepEqual(await saved(user, long), { startDate: '2027-01-03', endDate: '2027-01-04', startTime: '10:00', endTime: '18:00' });
  assert.deepEqual(page.moves.map((m) => m.days), [3, -2]);
  noProblems(page);
});

test('BR-07 반복 일정의 한 회차를 옮기면 전체가 옮겨지고 완료 기록이 같은 순번에 남는다', async () => {
  const user = await stack.signUp('지민');
  const id = await add(user, '주간 보고', '2027-01-04', { startTime: '09:00', endTime: '10:00', recurrence: 'weekly' });
  await stack.call(user.token, 'PUT', `/api/schedules/${id}/completions/0`);
  const page = await open(user);
  await at(page, id, 2, '2027-01-18').waitFor();
  await drag(page, bar(page, id, 2), '2027-01-18', '2027-01-19');
  await message(page, WEEKLY).waitFor();
  await at(page, id, 2, '2027-01-19').waitFor();
  assert.deepEqual(await froms(page), ['2027-01-05', '2027-01-12', '2027-01-19', '2027-01-26', '2027-02-02']);
  assert.equal(await at(page, id, 0, '2027-01-05').getAttribute('data-status'), 'done');
  assert.equal(await bar(page, id, 1).getAttribute('data-status'), 'notStarted');
  assert.deepEqual(page.moves, [{ days: 1, occurrenceIndex: 2 }]);

  await button(page, '주').click(); // 단위를 바꾸면 문구를 지운다
  await message(page, WEEKLY).waitFor({ state: 'detached' });
  await at(page, id, 0, '2027-01-05').waitFor();
  await drag(page, bar(page, id), '2027-01-05', '2027-01-03');
  await message(page, "'주간 보고'의 모든 회차를 2일 앞으로 옮겼습니다.").waitFor();
  await at(page, id, 0, '2027-01-03').waitFor();

  await hover(page, bar(page, id), '2027-01-03', '2027-01-03'); // 다음 끌기를 시작해도 지운다
  await message(page, "'주간 보고'의 모든 회차를 2일 앞으로 옮겼습니다.").waitFor({ state: 'detached' });
  await page.mouse.up();
  noProblems(page);
});

test('BR-15 놓은 날짜에 회차가 없으면 다음 회차를 알리고, 되돌리면 완료 기록이 다시 보인다', async () => {
  const user = await stack.signUp('지민');
  const id = await add(user, '월말 정산', '2027-01-28', { recurrence: 'monthly' });
  await stack.call(user.token, 'PUT', `/api/schedules/${id}/completions/1`); // 2월 28일
  const page = await open(user);
  await button(page, '다음').click();
  await at(page, id, 1, '2027-02-28').waitFor();
  await drag(page, bar(page, id, 1), '2027-02-28', '2027-03-03');
  await message(page, '매월 31일 일정이 되어 3월 3일에는 나타나지 않습니다. 다음 회차는 3월 31일입니다.').waitFor();
  await at(page, id, 0, '2027-01-31').waitFor();
  assert.deepEqual(await froms(page), ['2027-01-31']);
  assert.deepEqual(page.moves, [{ days: 3, occurrenceIndex: 1 }]);

  await drag(page, bar(page, id, 0), '2027-01-31', '2027-02-01'); // 하루 뒤: 매월 1일
  await at(page, id, 0, '2027-02-01').waitFor();
  await drag(page, bar(page, id, 0), '2027-02-01', '2027-01-31');
  await at(page, id, 0, '2027-01-31').waitFor();
  await drag(page, bar(page, id, 0), '2027-01-31', '2027-01-31'); // 같은 날짜는 보내지 않는다
  await button(page, '이전').click();
  await at(page, id, 0, '2027-01-31').waitFor();
  await drag(page, bar(page, id, 0), '2027-01-31', '2027-01-28');
  await at(page, id, 0, '2027-01-28').waitFor();
  await button(page, '다음').click();
  await at(page, id, 1, '2027-02-28').waitFor();
  assert.equal(await bar(page, id, 1).getAttribute('data-status'), 'done');
  assert.deepEqual(page.moves.map((m) => m.days), [3, 1, -1, -3]);
  noProblems(page);
});

test('BR-15 매년 일정의 문구는 매년이고 올해가 아닌 날짜에는 연도를 적는다', async () => {
  const user = await stack.signUp('지민');
  const id = await add(user, '기념일', '2028-02-28', { recurrence: 'yearly' });
  const page = await open(user, { today: '2029-02-10' });
  await at(page, id, 1, '2029-02-28').waitFor();
  await drag(page, bar(page, id, 1), '2029-02-28', '2029-03-01');
  await message(page, '매년 2월 29일 일정이 되어 3월 1일에는 나타나지 않습니다. 다음 회차는 2032년 2월 29일입니다.').waitFor();
  assert.deepEqual(await saved(user, id), { startDate: '2028-02-29', endDate: '2028-02-29', startTime: null, endTime: null });
  noProblems(page);
});

test('BR-15 다음 회차가 없으면 다음 회차의 문장을 뺀다', async () => {
  const user = await stack.signUp('지민');
  const id = await add(user, '마감', '2100-11-28', { recurrence: 'monthly' });
  const page = await open(user, { today: '2100-12-10' });
  await at(page, id, 1, '2100-12-28').waitFor();
  await drag(page, bar(page, id, 1), '2100-12-28', '2100-12-31');
  await message(page, '매월 1일 일정이 되어 12월 31일에는 나타나지 않습니다.').waitFor();
  await at(page, id, 0, '2100-12-01').waitFor();
  noProblems(page);
});

test('FR-17 끄는 동안 놓을 날짜 하나만 강조한다', async () => {
  const user = await stack.signUp('지민');
  const id = await add(user, '회의', '2027-01-12');
  const page = await open(user);
  await at(page, id, 0, '2027-01-12').waitFor();
  const dropped = () => page.locator('[data-drop="true"]').evaluateAll((e) => e.map((x) => x.dataset.date));
  await hover(page, bar(page, id), '2027-01-12', '2027-01-20');
  await page.locator('[data-date="2027-01-20"][data-drop="true"]').waitFor();
  assert.deepEqual(await dropped(), ['2027-01-20']);
  await page.mouse.up();
  await at(page, id, 0, '2027-01-20').waitFor();
  assert.deepEqual(await dropped(), []);
  noProblems(page);
});

test('BR-15 공유받은 일정과 일 단위에서는 끌리지 않고, 날짜 칸 밖에 놓으면 옮기지 않는다', async () => {
  const me = await stack.signUp('서준');
  const owner = await stack.signUp('지민');
  const theirs = await add(owner, '제안서 작성', '2027-01-06');
  await share(me, owner);
  const mine = await add(me, '발표 준비', '2027-01-08');
  const page = await open(me);
  await bar(page, theirs).waitFor();
  const draggable = (id) => bar(page, id).evaluate((e) => e.draggable);
  for (const [unit, view] of [['월', 'month'], ['주', 'week'], ['일', 'day']]) {
    await button(page, unit).click();
    await page.locator(`[data-view="${view}"]`).waitFor();
    await bar(page, mine).waitFor();
    assert.equal(await draggable(mine), view !== 'day', unit);
    if (view !== 'day') assert.equal(await draggable(theirs), false, unit);
  }
  await button(page, '월').click();
  await bar(page, theirs).waitFor();
  await drag(page, bar(page, theirs), '2027-01-06', '2027-01-20');
  await bar(page, mine).dragTo(page.getByRole('heading', { name: '2027년 1월', exact: true }));
  await drag(page, bar(page, mine), '2027-01-08', '2027-01-08');
  // 뒤이은 이동이 끝나면 앞의 끌기가 보냈을 요청도 이미 세었다
  await drag(page, bar(page, mine), '2027-01-08', '2027-01-09');
  await at(page, mine, 0, '2027-01-09').waitFor();
  assert.deepEqual(page.moves, [{ days: 1, occurrenceIndex: 0 }]);
  assert.equal((await saved(owner, theirs)).startDate, '2027-01-06');
  noProblems(page);
});

test('FR-17 터치에서는 끌리지 않고 W-04에서 날짜를 바꾼다', async () => {
  const user = await stack.signUp('지민');
  const id = await add(user, '회의', '2027-01-12');
  const page = await open(user, { hasTouch: true });
  await at(page, id, 0, '2027-01-12').waitFor();
  const prevented = (pointerType) =>
    bar(page, id).evaluate((element, type) => {
      const { x, y } = element.getBoundingClientRect();
      element.dispatchEvent(new PointerEvent('pointerdown', { pointerType: type, bubbles: true, clientX: x + 5, clientY: y + 5 }));
      return !element.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() }));
    }, pointerType);
  assert.equal(await prevented('touch'), true);
  assert.equal(await prevented('pen'), true);
  assert.equal(await prevented('mouse'), false, '터치 화면이 있어도 마우스로는 끈다');

  await page.reload();
  await bar(page, id).tap();
  const dialog = page.getByRole('dialog', { name: '일정 수정', exact: true });
  await dialog.getByLabel('시작일', { exact: true }).fill('2027-01-21');
  await dialog.getByLabel('종료일', { exact: true }).fill('2027-01-21');
  await dialog.getByRole('button', { name: '저장', exact: true }).click();
  await at(page, id, 0, '2027-01-21').waitFor();
  assert.deepEqual(page.moves, []);
  noProblems(page);
});

for (const [name, fulfill] of [
  ['연결이 끊기면', (route) => route.abort()],
  ['서버가 500이면', (route) => route.fulfill({ status: 500, headers: { 'Access-Control-Allow-Origin': 'http://app.mcalendar.test' }, contentType: 'application/json', body: '{"message":"서버 오류"}' })],
]) {
  test(`FR-17 ${name} 원래 날짜 그대로이고 문구가 나온다`, async () => {
    const user = await stack.signUp('지민');
    const id = await add(user, '회의', '2027-01-12');
    const page = await open(user);
    await at(page, id, 0, '2027-01-12').waitFor();
    await page.route('**/api/schedules/*/move', (route) => (route.request().method() === 'POST' ? fulfill(route) : route.continue()));
    await drag(page, bar(page, id), '2027-01-12', '2027-01-20');
    await message(page, FAILED).waitFor();
    assert.equal(await bar(page, id).getAttribute('data-from'), '2027-01-12');
    assert.equal((await saved(user, id)).startDate, '2027-01-12');
    noProblems(page);
  });
}

test('BR-03 범위 밖으로 옮기는 것을 서버가 거부하면 그 문구가 나오고 날짜가 그대로이다', async () => {
  const user = await stack.signUp('지민');
  const id = await add(user, '첫날', '1900-01-01');
  const page = await open(user, { today: '1900-01-15' });
  await at(page, id, 0, '1900-01-01').waitFor();
  const response = moved(page);
  await drag(page, bar(page, id), '1900-01-01', '1899-12-31');
  assert.equal((await response).status(), 400);
  await message(page, '날짜를 1900년부터 2100년 사이로 고르세요.').waitFor();
  assert.equal(await bar(page, id).getAttribute('data-from'), '1900-01-01');
  assert.equal((await saved(user, id)).startDate, '1900-01-01');
  noProblems(page);
});

test('FR-17 다른 곳에서 삭제한 일정을 옮기면 서버의 문구가 나온다', async () => {
  const user = await stack.signUp('지민');
  const id = await add(user, '회의', '2027-01-12');
  const page = await open(user);
  await at(page, id, 0, '2027-01-12').waitFor();
  await stack.call(user.token, 'DELETE', `/api/schedules/${id}`);
  await drag(page, bar(page, id), '2027-01-12', '2027-01-20');
  await message(page, '일정을 찾을 수 없습니다. 삭제되었거나 공유가 끝났습니다.').waitFor();
  noProblems(page);
});
