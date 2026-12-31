// 느린 연결, 여러 탭, 일부만 넣은 입력에서 잘못 저장되거나 입력을 잃지 않는지 확인한다
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startStack, WEB } from './kit.mjs';

let stack;
before(async () => { stack = await startStack({ accessTokenMinutes: 15 }); });
after(() => stack?.close());

async function person(name) {
  const user = await stack.signUp(name);
  user.categoryId = (await stack.call(user.token, 'GET', '/api/categories'))[0].id;
  return user;
}
const add = (user, title, fields = {}) =>
  stack.call(user.token, 'POST', '/api/schedules', { title, startDate: '2027-01-12', endDate: '2027-01-12', startTime: null, endTime: null, categoryId: user.categoryId, recurrence: 'none', ...fields });
const get = (user, id) => stack.call(user.token, 'GET', `/api/schedules/${id}`);
async function open(user, path = '/') {
  const page = await stack.openPage();
  page.setDefaultTimeout(8_000);
  await stack.logIn(page, user, path);
  return page;
}
const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const menu = (page, name) => page.getByRole('navigation').getByRole('link', { name, exact: true });
const bar = (page, id) => page.locator(`[data-view] [data-occurrence="${id}-0"]`);
const cell = (page, date) => page.locator(`[data-view] [data-date="${date}"]`);
const region = (page, name) => page.getByRole('region', { name, exact: true });
const fulfilled = (page, method, path) => page.waitForResponse((r) => r.request().method() === method && new URL(r.url()).pathname.includes(path));

// 응답을 붙잡아 두었다가 release()로 푼다
async function hold(page, method, pattern) {
  const gate = Promise.withResolvers();
  const arrived = Promise.withResolvers();
  await page.route(pattern, async (route) => {
    if (route.request().method() !== method) return route.fallback();
    arrived.resolve();
    await gate.promise;
    await route.continue();
  });
  return { arrived: arrived.promise, release: gate.resolve };
}

test('BR-01 다른 탭에서 다른 사용자로 로그인하면 앞 탭은 그 사용자의 자료를 읽거나 쓰지 않고 로그인 화면으로 간다', async () => {
  const [jimin, seojun] = [await person('지민'), await person('서준')];
  await stack.call(seojun.token, 'POST', '/api/categories', { name: '서준것' });
  const first = await open(jimin);
  await first.locator('[data-view]').waitFor();
  const second = await stack.openTab(first.context());
  await second.goto(WEB);
  await button(second, '로그아웃').click();
  await second.getByLabel('이메일', { exact: true }).fill(seojun.email);
  await second.getByLabel('비밀번호', { exact: true }).fill(seojun.password);
  await button(second, '로그인').click();
  await second.locator('header').getByText('서준', { exact: true }).waitFor();
  await stack.setNow('2027-01-08T09:16');
  try {
    await menu(first, '마이페이지').click();
    await first.getByText('로그인이 필요합니다. 다시 로그인하세요.', { exact: true }).waitFor();
    assert.equal(await first.getByText('서준것').count(), 0);
    // 뒤 사용자의 로그인은 그대로이다
    await second.reload();
    await second.locator('header').getByText('서준', { exact: true }).waitFor();
  } finally {
    await stack.setNow('2027-01-08T09:00');
  }
});

test('FR-04 시간을 일부만 넣으면 종일로 저장하지 않고 오류를 보인다', async () => {
  const user = await person('지민');
  const { id } = await add(user, '회의', { startTime: '09:00', endTime: '10:00' });
  const page = await open(user);
  await bar(page, id).click();
  const dialog = page.getByRole('dialog', { name: '일정 수정', exact: true });
  for (const name of ['시작 시간', '종료 시간']) {
    await dialog.getByLabel(name, { exact: true }).focus();
    await page.keyboard.press('Delete');
    assert.equal(await dialog.getByLabel(name, { exact: true }).evaluate((e) => e.validity.badInput), true);
  }
  await button(dialog, '저장').click();
  await dialog.locator('.fieldError').first().waitFor();
  assert.match(await dialog.locator('.fieldError').first().textContent(), /시작 시간과 종료 시간을 모두 입력하거나/);
  assert.equal((await get(user, id)).startTime, '09:00');
});

test('FR-04 화면을 연 뒤에 생긴 카테고리의 일정도 자기 카테고리로 보인다', async () => {
  const user = await person('지민');
  const { id } = await add(user, '회의');
  const page = await open(user);
  await bar(page, id).waitFor();
  const { id: categoryId } = await stack.call(user.token, 'POST', '/api/categories', { name: '뒤에생김' });
  await stack.call(user.token, 'PUT', `/api/schedules/${id}`, { title: '회의', startDate: '2027-01-12', endDate: '2027-01-12', startTime: null, endTime: null, categoryId, recurrence: 'none' });
  await bar(page, id).click();
  const select = page.getByRole('combobox', { name: '카테고리', exact: true });
  await select.waitFor();
  assert.equal(await select.evaluate((e) => e.selectedOptions[0].textContent), '뒤에생김');
  await select.selectOption({ label: '기본' });
  await button(page.getByRole('dialog'), '저장').click();
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  assert.equal((await get(user, id)).categoryId, user.categoryId);
});

test('FR-17 옮기는 중이거나 옮긴 결과를 받기 전에는 다시 끌 수 없다', async () => {
  const user = await person('지민');
  const [a, b] = [await add(user, '가'), await add(user, '나', { startDate: '2027-01-20', endDate: '2027-01-20' })];
  const page = await open(user);
  await bar(page, a.id).waitFor();
  const moves = [];
  page.on('request', (r) => r.method() === 'POST' && r.url().endsWith('/move') && moves.push(r.url()));
  const isGrabbable = async (id) => {
    await bar(page, id).hover();
    await page.mouse.down();
    const box = await cell(page, '2027-01-28').boundingBox();
    await page.mouse.move(box.x + 60, box.y + 60, { steps: 6 });
    const dropping = await page.locator('[data-drop="true"]').count();
    await page.keyboard.press('Escape');
    await page.mouse.up();
    return dropping > 0;
  };
  const move = await hold(page, 'POST', '**/move');
  const reload = await hold(page, 'GET', '**/api/calendar?*');
  await bar(page, a.id).dragTo(cell(page, '2027-01-13'));
  await move.arrived;
  assert.equal(await isGrabbable(b.id), false, '옮기는 중');
  move.release();
  await reload.arrived;
  assert.equal(await isGrabbable(a.id), false, '다시 조회하는 중');
  reload.release();
  await page.locator(`[data-occurrence="${a.id}-0"][data-from="2027-01-13"]`).waitFor();
  assert.equal(moves.length, 1);
});

test('FR-17 옮기는 동안 기간을 바꾸면 결과 문구를 다른 기간에 보이지 않는다', async () => {
  const user = await person('지민');
  const { id } = await add(user, '주간', { recurrence: 'weekly' });
  const page = await open(user);
  await bar(page, id).waitFor();
  const move = await hold(page, 'POST', '**/move');
  await bar(page, id).dragTo(cell(page, '2027-01-13'));
  await move.arrived;
  await button(page, '다음').click();
  await page.getByRole('heading', { name: '2027년 2월', exact: true }).waitFor();
  const done = fulfilled(page, 'GET', '/api/calendar');
  move.release();
  await done;
  await page.locator('[data-from="2027-02-03"]').waitFor();
  assert.equal(await page.getByText('옮겼습니다').count(), 0);
});

test('FR-10 승인한 뒤 새 목록을 받기 전에는 다시 누를 수 없다', async () => {
  const [jimin, seojun] = [await person('지민'), await person('서준')];
  await stack.call(seojun.token, 'POST', '/api/share-requests', { email: jimin.email, reason: '함께 보기' });
  const page = await open(jimin, '/share');
  await page.getByRole('checkbox', { name: '기본', exact: true }).check();
  const reload = await hold(page, 'GET', '**/api/shares');
  await button(page, '승인').click();
  await reload.arrived;
  assert.equal(await button(page, '승인').isDisabled(), true);
  assert.equal(await button(page, '거절').isDisabled(), true);
  reload.release();
  await region(page, '내가 공유 중인 상대').getByRole('listitem').waitFor();
});

for (const [path, ready] of [['/', '[data-view]'], ['/share', 'section:has-text("받은 요청") .hint']]) {
  test(`FR-08 FR-10 ${path}에서 조회가 모두 실패해도 다시 시도를 한 번 누르면 모두 불러온다`, async () => {
    const page = await open(await person('지민'), '/my');
    await region(page, '카테고리').getByRole('listitem').first().waitFor();
    const patterns = ['**/api/filters', '**/api/calendar?*', '**/api/shares', '**/api/categories'];
    for (const pattern of patterns) await page.route(pattern, (route) => route.abort());
    await menu(page, path === '/' ? '캘린더' : '공유').click();
    await button(page, '다시 시도').waitFor();
    for (const pattern of patterns) await page.unroute(pattern);
    await button(page, '다시 시도').click();
    await page.locator(ready).first().waitFor();
  });
}

test('FR-10 다시 조회가 실패해도 쓰던 공유 요청이 남는다', async () => {
  const [jimin, seojun] = [await person('지민'), await person('서준')];
  await stack.call(seojun.token, 'POST', '/api/share-requests', { email: jimin.email, reason: '함께 보기' });
  const page = await open(jimin, '/share');
  const reason = page.getByRole('textbox', { name: '이유', exact: true });
  await reason.fill('길게 쓴 이유');
  await page.route('**/api/shares', (route) => route.abort());
  await button(page, '거절').click();
  await button(page, '다시 시도').waitFor();
  await page.unroute('**/api/shares');
  await button(page, '다시 시도').click();
  await page.getByText('대기 중인 요청이 없습니다.', { exact: true }).waitFor();
  assert.equal(await reason.inputValue(), '길게 쓴 이유');
});

test('FR-03 삭제 확인이 열린 뒤에 온 다른 카테고리의 안내가 확인을 바꾸지 않는다', async () => {
  const user = await person('지민');
  for (const name of ['가', '나']) await stack.call(user.token, 'POST', '/api/categories', { name });
  const page = await open(user, '/my');
  const remove = (name) => region(page, '카테고리').getByRole('listitem').filter({ has: page.getByText(name, { exact: true }) }).getByRole('button', { name: '삭제' });
  await remove('나').waitFor();
  const gates = [];
  await page.route('**/deletion', async (route) => {
    const gate = Promise.withResolvers();
    gates.push(gate);
    await gate.promise;
    await route.continue();
  });
  await Promise.all([page.waitForRequest('**/deletion'), remove('가').click()]);
  await Promise.all([page.waitForRequest('**/deletion'), remove('나').click()]);
  while (gates.length < 2) await new Promise((resolve) => setImmediate(resolve));
  gates[0].resolve();
  const dialog = page.getByRole('dialog', { name: "'가' 카테고리를 삭제할까요?", exact: true });
  await dialog.waitFor();
  const second = fulfilled(page, 'GET', '/deletion');
  gates[1].resolve();
  await second;
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await dialog.count(), 1);
});

test('FR-06 기간에 날짜를 일부만 넣어도 초기화하면 빈칸이 된다', async () => {
  const page = await open(await person('지민'), '/list');
  const from = page.getByLabel('기간 시작일', { exact: true });
  await from.focus();
  await page.keyboard.type('2027');
  assert.equal(await from.evaluate((e) => e.validity.badInput), true);
  await button(page, '초기화').click();
  assert.equal(await from.evaluate((e) => e.validity.badInput), false);
});

test('FR-05 주기 변경을 확인한 뒤 저장이 실패해도 키보드로 이어서 저장할 수 있다', async () => {
  const user = await person('지민');
  const { id } = await add(user, '주간', { recurrence: 'weekly' });
  const page = await open(user);
  await bar(page, id).click();
  const dialog = page.getByRole('dialog', { name: '일정 수정', exact: true });
  await dialog.getByRole('combobox', { name: '반복', exact: true }).selectOption('daily');
  await page.route(`**/api/schedules/${id}`, (route) => (route.request().method() === 'PUT' ? route.abort() : route.fallback()));
  await button(dialog, '저장').click();
  await button(page.getByRole('dialog', { name: '반복 주기를 바꿀까요?', exact: true }), '주기 변경').click();
  await dialog.locator('.actionError').waitFor();
  assert.equal(await page.getByRole('dialog').count(), 1);
  // 처리 중에 비활성이던 [저장]은 포커스를 잃지만 Tab은 그 자리에서 이어진다
  await page.keyboard.press('Shift+Tab');
  assert.equal(await button(dialog, '저장').evaluate((e) => e === document.activeElement), true);
});
