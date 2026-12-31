// FE-11 관리자 통계 (W-07). 집계는 스키마 전체를 세므로 시험마다 전용 스택을 띄운다
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startStack, WEB } from './kit.mjs';

async function withStack(run) {
  const stack = await startStack();
  try { await run(stack); } finally { await stack.close(); }
}
// 사용자를 counts만큼 만든다. 첫 사용자가 관리자이다. counts[i]는 그 사용자의 일정 수이고 첫 일정은 매주 반복이다
async function seed(stack, counts) {
  const users = [];
  let recurring = true;
  for (const count of counts) {
    const user = await stack.signUp(`사용자${users.length}`);
    const [category] = await stack.call(user.token, 'GET', '/api/categories');
    user.add = (title = '일정') => stack.call(user.token, 'POST', '/api/schedules', { title, categoryId: category.id, startDate: '2027-01-11', endDate: '2027-01-11', recurrence: recurring ? 'weekly' : 'none' });
    user.categoryId = category.id;
    user.ids = [];
    for (let i = 0; i < count; i += 1) { user.ids.push((await user.add()).id); recurring = false; }
    users.push(user);
  }
  await stack.sql('UPDATE users SET is_admin = true WHERE email = $1', [users[0].email]);
  return users;
}
async function open(stack, user, path = '/admin') {
  const page = await stack.openPage();
  page.setDefaultTimeout(10_000);
  await stack.logIn(page, user, path);
  return page;
}
const link = (page, name) => page.getByRole('navigation').getByRole('link', { name, exact: true });
async function expectStats(page, users, average) {
  const table = page.getByRole('table');
  await table.getByRole('row').filter({ hasText: `${average}` }).waitFor();
  const rows = await table.getByRole('row').evaluateAll((list) => list.map((tr) => [...tr.cells].map((c) => c.textContent.trim())));
  assert.deepEqual(rows, [['지표', '현재', '목표'], ['사용자 수', users, '1000명'], ['사용자당 평균 일정 수', average, '10개 이상']]);
}
const reopen = async (page) => {
  const answered = page.waitForResponse((r) => r.url().endsWith('/api/admin/stats') && r.request().method() === 'GET');
  await link(page, '관리자').click();
  await answered;
};

test('FR-19 BR-24 관리자 메뉴가 보이고 5명과 2.4개, 화면을 다시 열면 2.6개가 나온다', () => withStack(async (stack) => {
  const [harin, jimin, seojun] = await seed(stack, [0, 5, 3, 2, 2]);
  const page = await open(stack, harin, '/');
  await link(page, '관리자').click();
  await expectStats(page, '5명', '2.4개');
  assert.equal(await link(page, '관리자').getAttribute('aria-current'), 'page');
  const main = await page.locator('main').innerText();
  for (const user of [jimin, seojun]) assert.ok(!main.includes(user.email) && !main.includes(user.displayName), '사용자 목록이 보이면 안 된다');
  // 공유만으로는 평균이 바뀌지 않는다
  await stack.call(seojun.token, 'POST', '/api/share-requests', { email: jimin.email, reason: '함께 보기' });
  const [request] = (await stack.call(jimin.token, 'GET', '/api/shares')).receivedRequests;
  await stack.call(jimin.token, 'POST', `/api/share-requests/${request.id}/approve`, { categoryIds: [jimin.categoryId] });
  await reopen(page);
  await expectStats(page, '5명', '2.4개');
  await jimin.add();
  await reopen(page);
  await expectStats(page, '5명', '2.6개');
  assert.deepEqual(page.problems, []);
}));

test('FR-19 일정을 삭제하면 평균에서 빠지고 소수 둘째 자리까지 나온다', () => withStack(async (stack) => {
  const [harin, jimin] = await seed(stack, [0, 3, 2, 1]);
  const page = await open(stack, harin);
  await expectStats(page, '4명', '1.5개');
  await stack.call(jimin.token, 'DELETE', `/api/schedules/${jimin.ids[1]}`);
  await page.reload();
  await expectStats(page, '4명', '1.25개');
  assert.deepEqual(page.problems, []);
}));

for (const [counts, users, average] of [[[0, 1, 0], '3명', '0.33개'], [[2, 2], '2명', '2개'], [[0], '1명', '0개']]) {
  test(`FR-19 평균은 둘째 자리에서 반올림하고 끝의 0을 적지 않는다 (${average})`, () => withStack(async (stack) => {
    const [admin] = await seed(stack, counts);
    const page = await open(stack, admin);
    await expectStats(page, users, average);
    assert.deepEqual(page.problems, []);
  }));
}

test('FR-19 BR-24 관리자가 아니면 메뉴가 없고 주소로 열면 거부 문구만 나온다', () => withStack(async (stack) => {
  const [, jimin] = await seed(stack, [0, 1]);
  const page = await open(stack, jimin, '/');
  await link(page, '마이페이지').waitFor();
  assert.equal(await link(page, '관리자').count(), 0);
  await page.goto(`${WEB}/admin`);
  await page.getByText('관리자만 볼 수 있는 화면입니다.', { exact: true }).waitFor();
  assert.equal(await link(page, '관리자').count(), 0);
  assert.equal(await page.getByRole('table').count(), 0);
  const main = await page.locator('main').innerText();
  assert.ok(!main.includes('1000명'), '통계가 보이면 안 된다');
  assert.deepEqual(page.problems, []);
}));
