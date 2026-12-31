// FE-03, FE-04: 마이페이지의 카테고리, 비밀번호 재설정, 카테고리 삭제 (W-06, W-08)
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { PASSWORD, WEB, startStack } from './kit.mjs';

const NAME_LENGTH = '카테고리 이름을 1~20자로 입력하세요.';
const NAME_TAKEN = '이미 있는 카테고리입니다. 다른 이름을 입력하세요.';
const NOT_FOUND = '카테고리를 찾을 수 없습니다. 이미 삭제되었을 수 있습니다.';
const WRONG_CURRENT = '현재 비밀번호가 맞지 않습니다. 다시 입력하세요.';
const PASSWORD_LENGTH = '비밀번호는 8~64자로 입력하세요.';
const THREE_KINDS = '8~11자 비밀번호에는 영문, 숫자, 특수문자를 모두 넣으세요.';
const TWO_KINDS = '영문, 숫자, 특수문자 중 2종류 이상을 넣으세요.';
const CHARACTERS = '영문, 숫자, 키보드 특수문자만 쓸 수 있습니다. 공백과 한글을 빼고 입력하세요.';
const MISMATCH = '비밀번호가 서로 다릅니다. 다시 입력하세요.';
const CHANGED = '비밀번호를 바꿨습니다.';
const FAILED = '처리하지 못했습니다. 연결을 확인하고 다시 시도하세요.';
const LOAD_FAILED = '불러오지 못했습니다. 연결을 확인하고 다시 시도하세요.';
const IRREVERSIBLE = '삭제는 되돌릴 수 없습니다.';
const MOVE = "카테고리만 삭제하고 일정은 '기본'으로 옮기기";
const removeToo = (count) => `일정 ${count}건도 함께 삭제하기`;

let stack;
before(async () => { stack = await startStack(); });
after(() => stack?.close());

// ---- API로 자료 준비

const category = (user, name) => stack.call(user.token, 'POST', '/api/categories', { name });
const schedule = (user, categoryId, title) => stack.call(user.token, 'POST', '/api/schedules', {
  title, startDate: '2027-01-11', endDate: '2027-01-11', startTime: null, endTime: null, categoryId, recurrence: 'none',
});
const defaultId = async (user) => (await stack.call(user.token, 'GET', '/api/categories')).find((c) => c.isDefault).id;

// subscriber가 요청하고 owner가 승인한다
async function share(owner, subscriber, categoryIds) {
  await stack.call(subscriber.token, 'POST', '/api/share-requests', { email: owner.email, reason: '일정을 보고 싶습니다' });
  const { receivedRequests } = await stack.call(owner.token, 'GET', '/api/shares');
  const { id } = receivedRequests.find((r) => r.subscriber.email === subscriber.email);
  await stack.call(owner.token, 'POST', `/api/share-requests/${id}/approve`, { categoryIds });
}

// 저장된 상태. 바뀌지 않았는지 확인한다
const snapshot = async (user) => ({
  categories: (await stack.call(user.token, 'GET', '/api/categories')).map((c) => c.name),
  schedules: await stack.sql(
    `SELECT s.title, c.name AS category FROM schedules s JOIN categories c ON c.id = s.category_id
       JOIN users u ON u.id = s.user_id WHERE u.email = $1 ORDER BY s.title`, [user.email]),
  shares: await stack.sql(
    `SELECT c.name AS category, v.email FROM share_categories sc JOIN categories c ON c.id = sc.category_id
       JOIN users u ON u.id = sc.owner_id JOIN users v ON v.id = sc.subscriber_id
      WHERE u.email = $1 ORDER BY 1, 2`, [user.email]),
});

// ---- 화면

const button = (scope, name, options) => scope.getByRole('button', { name, exact: true, ...options });
const region = (page, name) => page.getByRole('region', { name, exact: true });
const categories = (page) => region(page, '카테고리');
const items = (page) => categories(page).getByRole('listitem');
const item = (page, name) => items(page).filter({ has: page.getByText(name, { exact: true }) });
const nameInput = (page) => page.getByLabel('새 카테고리 이름 (20자까지)', { exact: true });
const passwordInput = (page, label) => page.getByLabel(label, { exact: true });
const fieldError = (page, control) => page.locator('.field', { has: control }).locator('.fieldError');
const names = async (page) => (await items(page).allInnerTexts()).map((text) => text.replace(/삭제할 수 없음|삭제/, '').trim());
const dialogOf = (page, name) => page.getByRole('dialog', { name: `'${name}' 카테고리를 삭제할까요?`, exact: true });
const radio = (dialog, name) => dialog.getByRole('radio', { name, exact: true });

function watch(page, method, pattern) {
  const seen = [];
  page.on('request', (r) => r.method() === method && pattern.test(new URL(r.url()).pathname) && seen.push(new URL(r.url())));
  return seen;
}

async function hold(page, pattern, method) {
  const gate = Promise.withResolvers();
  await page.route(pattern, async (route) => {
    if (route.request().method() === method) await gate.promise;
    await route.continue();
  });
  return () => gate.resolve();
}

const abort = (page, pattern, method) =>
  page.route(pattern, (route) => (route.request().method() === method ? route.abort() : route.continue()));

async function open(t, user) {
  const page = await stack.openPage();
  page.setDefaultTimeout(10_000);
  t.after(() => page.context().close());
  await stack.logIn(page, user, '/my');
  await items(page).first().waitFor();
  return page;
}

async function add(page, name) {
  await nameInput(page).fill(name);
  const response = page.waitForResponse((r) => r.url().endsWith('/api/categories') && r.request().method() === 'POST');
  await button(categories(page), '추가').click();
  await response;
}

async function openDelete(page, name) {
  await button(item(page, name), '삭제').click();
  const dialog = dialogOf(page, name);
  await dialog.waitFor();
  return dialog;
}

async function confirmDelete(page, name) {
  await button(dialogOf(page, name), '삭제').click();
  await dialogOf(page, name).waitFor({ state: 'hidden' });
  await item(page, name).waitFor({ state: 'detached' });
}

async function changePassword(page, current, next, confirmation = next) {
  await passwordInput(page, '현재 비밀번호').fill(current);
  await passwordInput(page, '새 비밀번호').fill(next);
  await passwordInput(page, '새 비밀번호 확인').fill(confirmation);
  await button(region(page, '비밀번호 재설정'), '비밀번호 재설정').click();
}

const passwordValues = (page) =>
  Promise.all(['현재 비밀번호', '새 비밀번호', '새 비밀번호 확인'].map((label) => passwordInput(page, label).inputValue()));

const canLogIn = async (user, password) => (await fetch(`${stack.apiUrl}/api/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Origin: WEB },
  body: JSON.stringify({ email: user.email, password }),
})).ok;

// ---- FE-03

test("FR-02 '기본'이 맨 위에 '삭제할 수 없음'으로 나오고, 추가한 카테고리는 끝에 나오며 입력 칸이 비워진다", async (t) => {
  const user = await stack.signUp('지민');
  const other = await stack.signUp('서준');
  await category(other, '남의것');
  const page = await open(t, user);
  await page.getByRole('main').getByText(user.email).waitFor();
  await page.getByRole('main').getByText(user.displayName).first().waitFor();
  assert.deepEqual(await names(page), ['기본']);
  await item(page, '기본').getByText('삭제할 수 없음', { exact: true }).waitFor();
  assert.equal(await button(item(page, '기본'), '삭제').count(), 0);

  for (const name of ['업무', '개인']) {
    await add(page, name);
    await item(page, name).waitFor();
    assert.equal(await nameInput(page).inputValue(), '');
  }
  assert.deepEqual(await names(page), ['기본', '업무', '개인']);
  assert.equal(await button(item(page, '업무'), '삭제').count(), 1);
  assert.equal(await item(page, '업무').getByText('삭제할 수 없음').count(), 0);
  await page.reload();
  await item(page, '개인').waitFor();
  assert.deepEqual(await names(page), ['기본', '업무', '개인']);
  assert.deepEqual(page.problems, []);
});

test('FR-02 빈 이름, 21자, 같은 이름은 칸 아래에 문구가 나오고 입력이 유지되며 추가되지 않는다', async (t) => {
  const user = await stack.signUp('지민');
  await category(user, '업무');
  const page = await open(t, user);
  const cases = [['', NAME_LENGTH], ['업무', NAME_TAKEN], ['가'.repeat(21), NAME_LENGTH], ['기본', NAME_TAKEN], ['   ', NAME_LENGTH]];
  for (const [name, message] of cases) {
    await add(page, name);
    await fieldError(page, nameInput(page)).getByText(message, { exact: true }).waitFor();
    assert.equal(await nameInput(page).inputValue(), name);
    assert.equal(await nameInput(page).getAttribute('aria-invalid'), 'true');
  }
  assert.deepEqual((await snapshot(user)).categories, ['기본', '업무']);

  // 20자는 되고, 성공하면 오류가 사라진다. HTML은 글자 그대로 보인다
  for (const name of ['나'.repeat(20), '<b>굵게</b>']) {
    await add(page, name);
    await item(page, name).waitFor();
    assert.equal(await page.locator('.fieldError').count(), 0);
  }
  assert.deepEqual(await names(page), ['기본', '업무', '나'.repeat(20), '<b>굵게</b>']);
  assert.deepEqual(page.problems, []);
});

test('FR-02 추가하는 동안 비활성이고 두 번 보내지 않으며, 연결이 안 되면 버튼 위에 문구가 나오고 입력이 남는다', async (t) => {
  const user = await stack.signUp('지민');
  const page = await open(t, user);
  const posts = watch(page, 'POST', /^\/api\/categories$/);
  await abort(page, '**/api/categories', 'POST');
  await nameInput(page).fill('업무');
  await button(categories(page), '추가').click();
  const error = categories(page).locator('.actionError');
  await error.getByText(FAILED, { exact: true }).waitFor();
  assert.equal(await error.getAttribute('role'), 'alert');
  assert.equal(await nameInput(page).inputValue(), '업무');
  assert.deepEqual((await snapshot(user)).categories, ['기본']);

  await page.unroute('**/api/categories');
  const release = await hold(page, '**/api/categories', 'POST');
  const before = posts.length;
  await button(categories(page), '추가').click();
  await button(categories(page), '추가', { disabled: true }).waitFor();
  await nameInput(page).press('Enter');
  release();
  await item(page, '업무').waitFor();
  await button(categories(page), '추가', { disabled: false }).waitFor();
  assert.equal(posts.length, before + 1);
  assert.equal(await error.count(), 0);
  assert.deepEqual(page.problems, []);
});

test('FR-02 카테고리를 조회하지 못하면 문구와 [다시 시도]를 보이고 다시 시도하면 나온다', async (t) => {
  const user = await stack.signUp('지민');
  const page = await stack.openPage();
  page.setDefaultTimeout(10_000);
  t.after(() => page.context().close());
  await abort(page, '**/api/categories', 'GET');
  await stack.logIn(page, user, '/my');
  await page.getByText(LOAD_FAILED, { exact: true }).waitFor();
  await page.getByRole('navigation').waitFor();
  await page.unroute('**/api/categories');
  await button(page, '다시 시도').click();
  await item(page, '기본').waitFor();
  assert.equal(await page.getByText(LOAD_FAILED, { exact: true }).count(), 0);
  assert.deepEqual(page.problems, []);
});

test('FR-20 비밀번호를 바꾸면 입력 칸을 비우고 알리며 로그인이 유지된다', async (t) => {
  const user = await stack.signUp('지민');
  const page = await open(t, user);
  await changePassword(page, PASSWORD, 'mcalendar2027');
  await page.locator('.notice').getByText(CHANGED, { exact: true }).waitFor();
  assert.equal(await page.locator('.notice').getAttribute('role'), 'status');
  assert.deepEqual(await passwordValues(page), ['', '', '']);
  assert.equal(new URL(page.url()).pathname, '/my');
  await page.reload();
  await item(page, '기본').waitFor();
  assert.equal(await canLogIn(user, 'mcalendar2027'), true);
  assert.equal(await canLogIn(user, PASSWORD), false);
  assert.deepEqual(page.problems, []);
});

test('FR-20 현재 비밀번호와 새 비밀번호의 오류는 해당 칸 아래에 나오고 로그인 화면으로 가지 않는다', async (t) => {
  const user = await stack.signUp('지민');
  const page = await open(t, user);
  const cases = [
    ['wrong#2027', 'mcalendar2027', [['현재 비밀번호', WRONG_CURRENT]]],
    [PASSWORD, 'mcalendar27', [['새 비밀번호', THREE_KINDS]]],
    [PASSWORD, 'ab1!ab1', [['새 비밀번호', PASSWORD_LENGTH]]],
    [PASSWORD, 'abcdefghijkl', [['새 비밀번호', TWO_KINDS]]],
    [PASSWORD, 'plan #2028', [['새 비밀번호', CHARACTERS]]],
    ['wrong#2027', 'short', [['현재 비밀번호', WRONG_CURRENT], ['새 비밀번호', PASSWORD_LENGTH]]],
  ];
  for (const [current, next, errors] of cases) {
    const response = page.waitForResponse((r) => r.url().endsWith('/api/account/password') && r.request().method() === 'POST');
    await changePassword(page, current, next);
    await response;
    for (const [label, message] of errors) {
      await fieldError(page, passwordInput(page, label)).getByText(message, { exact: true }).waitFor();
    }
    assert.equal(await page.locator('.fieldError').count(), errors.length, next);
    assert.deepEqual(await passwordValues(page), [current, next, next]);
    assert.equal(await page.locator('.notice').count(), 0);
    assert.equal(new URL(page.url()).pathname, '/my');
  }
  assert.equal(await canLogIn(user, PASSWORD), true);
  assert.deepEqual(page.problems, []);
});

test('FR-20 새 비밀번호 확인이 다르면 요청을 보내지 않고, 처리 중에는 비활성이며 한 번만 보낸다', async (t) => {
  const user = await stack.signUp('지민');
  const page = await open(t, user);
  const posts = watch(page, 'POST', /^\/api\/account\/password$/);
  await changePassword(page, PASSWORD, 'mcalendar2027', 'mcalendar2028');
  await fieldError(page, passwordInput(page, '새 비밀번호 확인')).getByText(MISMATCH, { exact: true }).waitFor();
  assert.equal(await page.locator('.fieldError').count(), 1);
  assert.deepEqual(await passwordValues(page), [PASSWORD, 'mcalendar2027', 'mcalendar2028']);

  const release = await hold(page, '**/api/account/password', 'POST');
  await changePassword(page, PASSWORD, 'mcalendar2027');
  const form = region(page, '비밀번호 재설정');
  await button(form, '비밀번호 재설정', { disabled: true }).waitFor();
  await passwordInput(page, '새 비밀번호 확인').press('Enter');
  release();
  await page.locator('.notice').getByText(CHANGED, { exact: true }).waitFor();
  await button(form, '비밀번호 재설정', { disabled: false }).waitFor();
  assert.equal(posts.length, 1);
  assert.deepEqual(page.problems, []);
});

// ---- FE-04

test('FR-03 소속 일정과 공유가 없으면 처리 방법을 묻지 않고 바로 삭제한다', async (t) => {
  const user = await stack.signUp('지민');
  await category(user, '개인');
  const page = await open(t, user);
  const deletes = watch(page, 'DELETE', /^\/api\/categories\/\d+$/);
  const dialog = await openDelete(page, '개인');
  await dialog.getByText(IRREVERSIBLE, { exact: true }).waitFor();
  assert.equal(await dialog.getByRole('radio').count(), 0);
  const text = await dialog.innerText();
  for (const absent of ['건이 있습니다', '공유']) assert.ok(!text.includes(absent), text);
  assert.equal(await button(dialog, '삭제').isDisabled(), false);
  await confirmDelete(page, '개인');
  assert.equal(deletes.length, 1);
  assert.equal(deletes[0].searchParams.has('schedules'), false);
  assert.deepEqual((await snapshot(user)).categories, ['기본']);
  assert.deepEqual(page.problems, []);
});

for (const [choice, value, left] of [
  [MOVE, 'move', [{ title: '병원', category: '기본' }, { title: '운동', category: '기본' }]],
  [removeToo(2), 'delete', []],
]) {
  test(`BR-17 소속 일정이 있으면 고르기 전에는 [삭제]가 비활성이고, ${value}를 고르면 그대로 처리한다`, async (t) => {
    const user = await stack.signUp('지민');
    const { id } = await category(user, '개인');
    await schedule(user, id, '병원');
    await schedule(user, id, '운동');
    const page = await open(t, user);
    const deletes = watch(page, 'DELETE', /^\/api\/categories\/\d+$/);
    const dialog = await openDelete(page, '개인');
    await dialog.getByText('일정 2건이 있습니다.', { exact: true }).waitFor();
    await dialog.getByText(IRREVERSIBLE, { exact: true }).waitFor();
    assert.equal(await dialog.getByRole('radio').count(), 2);
    for (const name of [MOVE, removeToo(2)]) assert.equal(await radio(dialog, name).isChecked(), false);
    assert.equal(await button(dialog, '삭제').isDisabled(), true);
    assert.ok(!(await dialog.innerText()).includes('공유'), '공유하지 않으면 공유 안내가 없다');
    await radio(dialog, choice).check();
    await button(dialog, '삭제', { disabled: false }).waitFor();
    await confirmDelete(page, '개인');
    assert.deepEqual(deletes.map((url) => url.searchParams.get('schedules')), [value]);
    const state = await snapshot(user);
    assert.deepEqual(state.categories, ['기본']);
    assert.deepEqual(state.schedules, left);
    assert.deepEqual(page.problems, []);
  });
}

test("BR-17 '기본'이 공유 중이면 고르기 전부터 상대 이름을 모두 적어 옮긴 일정도 공유됨을 알린다", async (t) => {
  const user = await stack.signUp('지민');
  const seojun = await stack.signUp('서준');
  const { id } = await category(user, '개인');
  await schedule(user, id, '병원');
  await share(user, seojun, [await defaultId(user)]);
  const page = await open(t, user);
  let dialog = await openDelete(page, '개인');
  await dialog.getByText("'기본'은 서준에게 공유 중입니다. 옮긴 일정도 공유됩니다.", { exact: true }).waitFor();
  const text = await dialog.innerText();
  assert.ok(text.indexOf(MOVE) < text.indexOf("'기본'은 서준") && text.indexOf("'기본'은 서준") < text.indexOf(removeToo(1)), text);
  assert.ok(!text.includes('공유가 종료') && !text.includes('공유 대상에서'), text);
  await button(dialog, '취소').click();
  await dialog.waitFor({ state: 'hidden' });

  const jiu = await stack.signUp('지우');
  await share(user, jiu, [await defaultId(user)]);
  dialog = await openDelete(page, '개인');
  await dialog.getByText("'기본'은 서준, 지우에게 공유 중입니다. 옮긴 일정도 공유됩니다.", { exact: true }).waitFor();
  assert.deepEqual(page.problems, []);
});

test('BR-23 삭제할 카테고리가 공유 중이고 다른 공유 카테고리가 남으면 공유 대상에서 빠진다고 알린다', async (t) => {
  const user = await stack.signUp('지민');
  const seojun = await stack.signUp('서준');
  const work = await category(user, '업무');
  const personal = await category(user, '개인');
  await share(user, seojun, [work.id, personal.id]);
  const page = await open(t, user);
  const dialog = await openDelete(page, '개인');
  await dialog.getByText("'개인'은 서준에게 공유 중입니다. 삭제하면 공유 대상에서 빠집니다.", { exact: true }).waitFor();
  const text = await dialog.innerText();
  assert.ok(!text.includes('종료') && !text.includes("'기본'"), text);
  await confirmDelete(page, '개인');
  assert.deepEqual((await snapshot(user)).shares, [{ category: '업무', email: seojun.email }]);
  assert.deepEqual(page.problems, []);
});

test('BR-23 공유 카테고리가 그것뿐이면 공유가 종료된다고 알리고, 안내는 일정과 되돌릴 수 없음보다 앞이다', async (t) => {
  const user = await stack.signUp('지민');
  const jiu = await stack.signUp('지우');
  const { id } = await category(user, '업무');
  await schedule(user, id, '회의');
  await share(user, jiu, [id]);
  const page = await open(t, user);
  const dialog = await openDelete(page, '업무');
  await dialog.getByText('삭제하면 지우와의 공유가 종료됩니다.', { exact: true }).waitFor();
  const text = await dialog.innerText();
  assert.ok(!text.includes('공유 대상에서'), text);
  const order = ['지우와의', '일정 1건이 있습니다.', IRREVERSIBLE].map((part) => text.indexOf(part));
  assert.ok(order[0] >= 0 && order[0] < order[1] && order[1] < order[2], text);
  await radio(dialog, MOVE).check();
  await confirmDelete(page, '업무');
  const state = await snapshot(user);
  assert.deepEqual(state.shares, []);
  assert.deepEqual(state.schedules, [{ title: '회의', category: '기본' }]);
  assert.deepEqual(page.problems, []);
});

test('BR-23 이어지는 상대와 끝나는 상대가 함께 있으면 두 줄을 나눠 보인다', async (t) => {
  const user = await stack.signUp('지민');
  const seojun = await stack.signUp('서준');
  const jiu = await stack.signUp('지우');
  const work = await category(user, '업무');
  const personal = await category(user, '개인');
  await share(user, seojun, [work.id, personal.id]);
  await share(user, jiu, [work.id]);
  const page = await open(t, user);
  const dialog = await openDelete(page, '업무');
  await dialog.getByText("'업무'는 서준에게 공유 중입니다. 삭제하면 공유 대상에서 빠집니다.", { exact: true }).waitFor();
  await dialog.getByText('삭제하면 지우와의 공유가 종료됩니다.', { exact: true }).waitFor();
  assert.deepEqual(page.problems, []);
});

test('BR-23 표시 이름이 같은 상대는 이메일을 함께 적는다', async (t) => {
  const user = await stack.signUp('지민');
  const first = await stack.signUp('서준');
  const second = await stack.signUp('서준');
  const work = await category(user, '업무');
  await share(user, first, [work.id]);
  await share(user, second, [work.id]);
  const page = await open(t, user);
  const dialog = await openDelete(page, '업무');
  await dialog.getByText(`삭제하면 서준 (${first.email}), 서준 (${second.email})과의 공유가 종료됩니다.`, { exact: true }).waitFor();
  assert.deepEqual(page.problems, []);
});

test('FR-03 [취소]나 Escape를 누르면 아무것도 바뀌지 않고, 다시 열면 고른 것이 없다', async (t) => {
  const user = await stack.signUp('지민');
  const seojun = await stack.signUp('서준');
  const { id } = await category(user, '개인');
  await schedule(user, id, '병원');
  await share(user, seojun, [id]);
  const before = await snapshot(user);
  const page = await open(t, user);
  const deletes = watch(page, 'DELETE', /^\/api\/categories\//);
  for (const close of [(dialog) => button(dialog, '취소').click(), () => page.keyboard.press('Escape')]) {
    const dialog = await openDelete(page, '개인');
    assert.equal(await radio(dialog, removeToo(1)).isChecked(), false);
    assert.equal(await button(dialog, '삭제').isDisabled(), true);
    await radio(dialog, removeToo(1)).check();
    await close(dialog);
    await dialog.waitFor({ state: 'hidden' });
    await item(page, '개인').waitFor();
  }
  await page.reload();
  await item(page, '개인').waitFor();
  assert.equal(deletes.length, 0);
  assert.deepEqual(await snapshot(user), before);
  assert.deepEqual(page.problems, []);
});

test('FR-03 삭제 중에는 [삭제]가 비활성이고, 실패하면 대화상자 안에 문구가 나오며 고른 것이 남는다', async (t) => {
  const user = await stack.signUp('지민');
  const { id } = await category(user, '개인');
  await schedule(user, id, '병원');
  const before = await snapshot(user);
  const page = await open(t, user);
  const deletes = watch(page, 'DELETE', /^\/api\/categories\//);
  await abort(page, /\/api\/categories\/\d+(\?|$)/, 'DELETE');
  const dialog = await openDelete(page, '개인');
  await radio(dialog, MOVE).check();
  await button(dialog, '삭제').click();
  await dialog.locator('.actionError').getByText(FAILED, { exact: true }).waitFor();
  assert.equal(await radio(dialog, MOVE).isChecked(), true);
  assert.deepEqual(await snapshot(user), before);

  await page.unroute(/\/api\/categories\/\d+(\?|$)/);
  const release = await hold(page, /\/api\/categories\/\d+(\?|$)/, 'DELETE');
  const count = deletes.length;
  await button(dialog, '삭제').click();
  await button(dialog, '삭제', { disabled: true }).waitFor();
  release();
  await dialog.waitFor({ state: 'hidden' });
  await item(page, '개인').waitFor({ state: 'detached' });
  assert.equal(deletes.length, count + 1);
  assert.deepEqual(page.problems, []);
});

test('BR-17 안내를 조회하지 못하면 대화상자를 열지 않고 그 줄에 문구를 보인다', async (t) => {
  const user = await stack.signUp('지민');
  await category(user, '업무');
  const gone = await category(user, '개인');
  const page = await open(t, user);

  await abort(page, '**/api/categories/*/deletion', 'GET');
  await button(item(page, '업무'), '삭제').click();
  await item(page, '업무').locator('.actionError').getByText(FAILED, { exact: true }).waitFor();
  assert.equal(await page.getByRole('dialog').count(), 0);
  await page.unroute('**/api/categories/*/deletion');

  // 다른 화면에서 이미 삭제한 카테고리
  await stack.call(user.token, 'DELETE', `/api/categories/${gone.id}`);
  await button(item(page, '개인'), '삭제').click();
  await item(page, '개인').locator('.actionError').getByText(NOT_FOUND, { exact: true }).waitFor();
  assert.equal(await page.getByRole('dialog').count(), 0);
  assert.deepEqual(page.problems, []);
});

test('FR-03 확인하는 사이에 다른 화면에서 삭제되면 대화상자 안에 문구가 나온다', async (t) => {
  const user = await stack.signUp('지민');
  const { id } = await category(user, '개인');
  const page = await open(t, user);
  const dialog = await openDelete(page, '개인');
  await dialog.getByText(IRREVERSIBLE, { exact: true }).waitFor();
  await stack.call(user.token, 'DELETE', `/api/categories/${id}`);
  await button(dialog, '삭제').click();
  await dialog.locator('.actionError').getByText(NOT_FOUND, { exact: true }).waitFor();
  await button(dialog, '취소').click();
  await dialog.waitFor({ state: 'hidden' });
  assert.deepEqual(page.problems, []);
});
