// FE-12: PRD 4.2절의 수용 기준 가운데 다른 화면 시험이 단언하지 않는 것
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { after, before, test } from 'node:test';
import { startStack, WEB } from './kit.mjs';

let stack;
before(async () => { stack = await startStack(); }); // 2027-01-08(금) 09:00
after(async () => { await stack?.close(); });

async function person(displayName, categories = []) {
  const user = await stack.signUp(displayName);
  user.cat = Object.fromEntries((await stack.call(user.token, 'GET', '/api/categories')).map((c) => [c.name, c.id]));
  for (const name of categories) user.cat[name] = (await stack.call(user.token, 'POST', '/api/categories', { name })).id;
  user.add = async (title, startDate, { endDate = startDate, category = '기본', recurrence = 'none' } = {}) =>
    (await stack.call(user.token, 'POST', '/api/schedules', { title, startDate, endDate, recurrence, categoryId: user.cat[category] })).id;
  return user;
}
async function share(owner, subscriber, ...categories) {
  await stack.call(subscriber.token, 'POST', '/api/share-requests', { email: owner.email, reason: '함께 보기' });
  const request = (await stack.call(owner.token, 'GET', '/api/shares')).receivedRequests.find((r) => r.subscriber.email === subscriber.email);
  await stack.call(owner.token, 'POST', `/api/share-requests/${request.id}/approve`, { categoryIds: categories.map((name) => owner.cat[name]) });
}

async function open(t, user, path = '/') {
  const page = await stack.openPage();
  page.setDefaultTimeout(10_000);
  t.after(() => page.context().close());
  if (user) await stack.logIn(page, user, path);
  else await page.goto(WEB + path);
  return page;
}
const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const check = (scope, name) => scope.getByRole('checkbox', { name, exact: true });
const field = (scope, name) => scope.getByLabel(name, { exact: true });
const group = (page, name) => page.getByRole('group', { name, exact: true });
const region = (page, name) => page.getByRole('region', { name, exact: true });
const item = (page, name, text) => region(page, name).getByRole('listitem').filter({ hasText: text });
const see = (scope, value) => scope.getByText(value, { exact: true }).first().waitFor();
const go = (page, name) => page.getByRole('navigation').getByRole('link', { name, exact: true }).click();
const row = (page, id) => page.locator(`tr[data-schedule="${id}"]`);
const bar = (page, id, index = 0) => page.locator(`[data-view] [data-occurrence="${id}-${index}"]`).first();
const cell = (page, date) => page.locator(`[data-view] [data-date="${date}"]`);
// 화면의 목록이나 캘린더에 정확히 이 일정들만 남을 때까지 기다린다
async function only(page, selector, attribute, ids) {
  const expected = ids.map(String).sort().join();
  const read = () => page.locator(selector).evaluateAll((list, name) => [...new Set(list.map((e) => e.getAttribute(name).split('-')[0]))].sort().join(), attribute);
  await page.waitForFunction(
    ([s, a, want]) => [...new Set([...document.querySelectorAll(s)].map((e) => e.getAttribute(a).split('-')[0]))].sort().join() === want,
    [selector, attribute, expected],
  ).catch(() => {});
  assert.equal(await read(), expected);
}
const listed = (page, ids) => only(page, 'tr[data-schedule]', 'data-schedule', ids);
const drawn = (page, ids) => only(page, '[data-view] [data-occurrence]', 'data-occurrence', ids);

test('FR-01 3종류 8자와 2종류 12자 비밀번호로 화면에서 가입하고 로그인한다', async (t) => {
  for (const password of ['abc12!de', 'abcdefgh1234']) {
    const page = await open(t, null, '/login');
    const email = `${randomBytes(5).toString('hex')}@example.com`;
    await button(page, '회원가입').click();
    await field(page, '이메일').fill(email);
    await page.getByLabel(/^표시 이름/).fill('지민');
    await field(page, '비밀번호').fill(password);
    await field(page, '비밀번호 확인').fill(password);
    await button(page, '가입').click();
    await see(page, '가입했습니다. 로그인하세요.');
    await field(page, '비밀번호').fill(password);
    await button(page, '로그인').click();
    await button(page, '로그아웃').waitFor();
    assert.deepEqual(page.problems, [], password);
  }
});

test("FR-04 캘린더에서 날짜를 골라 100자 제목만 넣으면 '기본'의 종일 일정으로 저장된다", async (t) => {
  const user = await person('지민', ['업무']);
  const page = await open(t, user);
  await cell(page, '2027-01-20').waitFor();
  const { width } = await cell(page, '2027-01-20').boundingBox();
  await cell(page, '2027-01-20').click({ position: { x: width - 8, y: 8 } });
  const dialog = page.getByRole('dialog', { name: '일정 등록', exact: true });
  await field(dialog, '제목').fill('가'.repeat(100));
  await button(dialog, '저장').click();
  await dialog.waitFor({ state: 'hidden' });
  const rows = await stack.sql(
    `SELECT s.title, c.name AS category, s.start_date::text AS start, s.end_date::text AS end, s.start_time, s.end_time
       FROM schedules s JOIN categories c ON c.id = s.category_id JOIN users u ON u.id = s.user_id WHERE u.email = $1`,
    [user.email],
  );
  assert.deepEqual(rows, [{ title: '가'.repeat(100), category: '기본', start: '2027-01-20', end: '2027-01-20', start_time: null, end_time: null }]);
  assert.deepEqual(page.problems, []);
});

test('FR-07 FR-08 세 사람의 일정에서 고른 두 사람의 지연만, 캘린더에서는 고른 대상만 나온다', async (t) => {
  const me = await person('서준', ['업무']);
  const [jimin, harin] = [await person('지민', ['업무']), await person('하린')];
  const mine = await me.add('내 지연', '2027-01-05');
  const theirs = await jimin.add('지민 지연', '2027-01-05', { category: '업무' });
  const theirsLater = await jimin.add('지민 예정', '2027-01-20', { category: '업무' });
  const hers = await harin.add('하린 지연', '2027-01-06');
  await share(jimin, me, '업무');
  await share(harin, me, '기본');

  const page = await open(t, me, '/list');
  await listed(page, [mine, theirs, theirsLater, hers]);
  await check(group(page, '나'), '나').uncheck();
  for (const name of ['진행중', '미시작', '완료']) await check(group(page, '진행 상태'), name).uncheck();
  await listed(page, [theirs, hers]);

  await go(page, '캘린더');
  await drawn(page, [mine, theirs, theirsLater, hers]);
  await check(group(page, '하린'), '하린').uncheck();
  await drawn(page, [mine, theirs, theirsLater]);
  await check(group(page, '나'), '기본').uncheck();
  await drawn(page, [theirs, theirsLater]);
  assert.deepEqual(page.problems, []);
});

test('FR-09 BR-21 200자 이유로 반대 방향의 요청을 보내면 상대의 받은 요청에 나오고 대기·승인·거절이 함께 보인다', async (t) => {
  const me = await person('서준');
  const [approver, rejecter, target] = [await person('지민'), await person('하린'), await person('민호')];
  await share(approver, me, '기본');
  await stack.call(me.token, 'POST', '/api/share-requests', { email: rejecter.email, reason: '거절될 요청' });
  const [{ id }] = (await stack.call(rejecter.token, 'GET', '/api/shares')).receivedRequests;
  await stack.call(rejecter.token, 'POST', `/api/share-requests/${id}/reject`);
  await share(me, target, '기본'); // 내가 target에게 공유 중이다

  const page = await open(t, me, '/share');
  const reason = `${'가'.repeat(197)}끝표시`;
  const form = region(page, '공유 요청');
  await field(form, '상대 이메일').fill(target.email);
  await field(form, '이유').fill(reason);
  await button(form, '요청 보내기').click();
  for (const [email, status] of [[target.email, '대기'], [approver.email, '승인'], [rejecter.email, '거절']]) {
    await item(page, '보낸 요청', email).locator('.statusText', { hasText: status }).waitFor();
  }

  const other = await open(t, target, '/share');
  await item(other, '받은 요청', me.email).getByText(reason).waitFor();
  assert.deepEqual([page.problems, other.problems], [[], []]);
});

test('FR-10 카테고리 2개를 골라 승인하면 요청은 승인이 되고 요청자에게 그 2개의 일정만 보인다', async (t) => {
  const owner = await person('지민', ['업무', '개인']);
  const me = await person('서준');
  const work = await owner.add('업무 일', '2027-01-11', { category: '업무' });
  const personal = await owner.add('개인 일', '2027-01-12', { category: '개인' });
  await owner.add('기본 일', '2027-01-13');
  await stack.call(me.token, 'POST', '/api/share-requests', { email: owner.email, reason: '함께 보기' });

  const page = await open(t, owner, '/share');
  const request = item(page, '받은 요청', me.email);
  await check(request, '업무').check();
  await check(request, '개인').check();
  await button(request, '승인').click();
  await item(page, '내가 공유 중인 상대', me.email).waitFor();

  const sub = await open(t, me, '/share');
  await item(sub, '보낸 요청', owner.email).locator('.statusText', { hasText: '승인' }).waitFor();
  await go(sub, '목록');
  await listed(sub, [work, personal]);
  assert.deepEqual([page.problems, sub.problems], [[], []]);
});

test("FR-11 BR-19 다른 카테고리의 일정을 화면에서 '업무'로 옮기면 구독자가 다시 조회할 때 보인다", async (t) => {
  const owner = await person('지민', ['업무', '개인']);
  const me = await person('서준');
  const id = await owner.add('옮길 일', '2027-01-12', { category: '개인' });
  await share(owner, me, '업무');
  const sub = await open(t, me, '/list');
  await see(sub, '일정이 없습니다. [일정 등록]을 눌러 추가하세요.');

  const page = await open(t, owner, '/list');
  await row(page, id).getByRole('button').click();
  const dialog = page.getByRole('dialog', { name: '일정 수정', exact: true });
  await dialog.getByRole('combobox', { name: '카테고리', exact: true }).selectOption({ label: '업무' });
  await button(dialog, '저장').click();
  await dialog.waitFor({ state: 'hidden' });

  await sub.reload();
  await listed(sub, [id]);
  assert.deepEqual([page.problems, sub.problems], [[], []]);
});

for (const [who, end] of [
  ['소유자가 중지하면', async (t, owner, me) => {
    const page = await open(t, owner, '/share');
    await button(item(page, '내가 공유 중인 상대', me.email), '공유 중지').click();
    await button(page.getByRole('dialog'), '공유 중지').click();
    await item(page, '내가 공유 중인 상대', me.email).waitFor({ state: 'detached' });
  }],
  ['구독자가 해제하면', async (t, owner, me) => {
    const page = await open(t, me, '/share');
    await button(item(page, '내가 공유받는 상대', owner.email), '구독 해제').click();
    await button(page.getByRole('dialog'), '구독 해제').click();
    await item(page, '내가 공유받는 상대', owner.email).waitFor({ state: 'detached' });
  }],
]) {
  test(`FR-12 BR-10 ${who} 구독자의 캘린더와 목록에서 소유자의 일정이 사라진다`, async (t) => {
    const owner = await person('지민');
    const me = await person('서준');
    const theirs = await owner.add('지민 일', '2027-01-12');
    const mine = await me.add('내 일', '2027-01-13');
    await share(owner, me, '기본');
    const sub = await open(t, me);
    await drawn(sub, [theirs, mine]);
    await end(t, owner, me);
    await go(sub, '캘린더'); // 다시 조회한다
    await drawn(sub, [mine]);
    await go(sub, '목록');
    await listed(sub, [mine]);
    assert.deepEqual(sub.problems, []);
  });
}

test("FR-15 BR-22 4회 중 3회를 완료하면 한 건이 '미완료'이고 '완료' 필터에도 나오며, 4회면 '완료'이다", async (t) => {
  const user = await person('지민');
  const id = await user.add('주간 보고', '2027-01-04', { recurrence: 'weekly' });
  const done = (index) => stack.call(user.token, 'PUT', `/api/schedules/${id}/completions/${index}`);
  for (const index of [0, 1, 2]) await done(index);
  const page = await open(t, user, '/list');
  await field(page, '기간 시작일').fill('2027-01-01');
  await field(page, '기간 종료일').fill('2027-01-31');
  const status = (name) => row(page, id).locator('.statusText', { hasText: new RegExp(`^${name}$`) }).waitFor();
  await status('미완료');
  const answered = page.waitForResponse((r) => r.url().includes('statuses=done'));
  for (const name of ['지연', '진행중', '미시작']) await check(group(page, '진행 상태'), name).uncheck();
  await answered;
  await listed(page, [id]);
  assert.equal(await page.locator('tr[data-schedule]').count(), 1);
  await status('미완료');

  await done(3);
  await page.reload();
  await field(page, '기간 시작일').fill('2027-01-01');
  await field(page, '기간 종료일').fill('2027-01-31');
  await status('완료');
  assert.deepEqual(page.problems, []);
});

test('FR-16 일 단위에서도 내 일정과 공유받은 일정이 월 단위와 같이 구분된다', async (t) => {
  const owner = await person('지민');
  const me = await person('서준');
  const theirs = await owner.add('지민 일', '2027-01-08');
  const mine = await me.add('내 일', '2027-01-08');
  await share(owner, me, '기본');
  const page = await open(t, me);
  const look = (id) => bar(page, id).evaluate((e) => [e.dataset.mine, getComputedStyle(e).backgroundColor, e.textContent.trim()]);
  await drawn(page, [theirs, mine]);
  const month = [await look(mine), await look(theirs)];
  await button(page, '일').click();
  await page.locator('[data-view="day"]').waitFor();
  await drawn(page, [theirs, mine]);
  assert.deepEqual([await look(mine), await look(theirs)], month);
  assert.notEqual(month[0][1], month[1][1]);
  assert.deepEqual(page.problems, []);
});

test('FR-17 2100년 12월 31일의 일정을 다음 날로 끌면 이유가 나오고 일정은 그대로이다', async (t) => {
  const user = await person('지민');
  const id = await user.add('마지막 날', '2100-12-31');
  const page = await open(t, user);
  await page.clock.setFixedTime(new Date('2100-12-10T03:00:00Z'));
  await page.reload();
  await bar(page, id).waitFor();
  const { width } = await cell(page, '2101-01-01').boundingBox();
  await bar(page, id).dragTo(cell(page, '2101-01-01'), { targetPosition: { x: width - 8, y: 8 } });
  await see(page, '날짜를 1900년부터 2100년 사이로 고르세요.');
  assert.equal(await bar(page, id).getAttribute('data-from'), '2100-12-31');
  assert.equal((await stack.call(user.token, 'GET', `/api/schedules/${id}`)).startDate, '2100-12-31');
  assert.deepEqual(page.problems, []);
});
