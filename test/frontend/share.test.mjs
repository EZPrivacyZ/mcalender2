// FE-10 공유 (W-05)
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startStack } from './kit.mjs';

const MONTH = '/api/calendar?from=2027-01-01&to=2027-01-31';
let stack;
before(async () => { stack = await startStack(); });
after(() => stack?.close());

// --- 자료 준비 (API)
async function person(displayName, email) {
  const user = await stack.signUp(displayName, email);
  user.cat = Object.fromEntries((await stack.call(user.token, 'GET', '/api/categories')).map((c) => [c.name, c.id]));
  return user;
}
async function addCategory(user, name) {
  user.cat[name] = (await stack.call(user.token, 'POST', '/api/categories', { name })).id;
}
const addSchedule = (user, title, category) =>
  stack.call(user.token, 'POST', '/api/schedules', { title, categoryId: user.cat[category], startDate: '2027-01-11', endDate: '2027-01-11', recurrence: 'none' });
const shares = (user) => stack.call(user.token, 'GET', '/api/shares');
async function ask(subscriber, owner, reason = '회의 날짜를 맞추고 싶습니다') {
  await stack.call(subscriber.token, 'POST', '/api/share-requests', { email: owner.email, reason });
  return (await shares(owner)).receivedRequests.find((r) => r.subscriber.email === subscriber.email).id;
}
async function share(owner, subscriber, ...categories) {
  const id = await ask(subscriber, owner);
  await stack.call(owner.token, 'POST', `/api/share-requests/${id}/approve`, { categoryIds: categories.map((name) => owner.cat[name]) });
}
const titles = async (user) => (await stack.call(user.token, 'GET', MONTH)).map((o) => o.title).sort();

// --- 화면
async function open(user) {
  const page = await stack.openPage();
  page.setDefaultTimeout(10_000);
  await stack.logIn(page, user, '/share');
  await region(page, '받은 요청').waitFor();
  return page;
}
const region = (page, name) => page.getByRole('region', { name, exact: true });
const item = (page, name, text) => region(page, name).getByRole('listitem').filter({ hasText: text });
const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const check = (scope, name) => scope.getByRole('checkbox', { name, exact: true });
const text = (scope, value) => scope.getByText(value, { exact: true });
const dialog = (page, name) => page.getByRole('dialog', { name, exact: true });
const has = (locator, value) => locator.filter({ hasText: value }).first().waitFor();
const responded = (page, method, path) => page.waitForResponse((r) => r.request().method() === method && new URL(r.url()).pathname.includes(path));

test('FR-10 BR-09 BR-19 승인할 카테고리는 처음에 비어 있고, 기본을 고르면 안내가 붙으며, 고르지 않으면 승인되지 않는다', async () => {
  const [jimin, seojun] = [await person('지민'), await person('서준')];
  await addCategory(jimin, '업무');
  await ask(seojun, jimin);
  const page = await open(jimin);
  const request = item(page, '받은 요청', seojun.email);
  await has(request, `서준 (${seojun.email})`);
  await has(request, '이유: 회의 날짜를 맞추고 싶습니다');
  await has(request, '이후 이 카테고리에 추가하는 일정도 공유됩니다.');
  await has(request, '승인한 뒤에는 카테고리를 바꿀 수 없습니다.');
  const group = request.getByRole('group', { name: '공유할 카테고리', exact: true });
  assert.equal(await group.getByRole('checkbox').count(), 2);
  assert.equal(await check(group, '기본').isChecked(), false);
  assert.equal(await check(group, '업무').isChecked(), false);
  const note = text(page, '카테고리를 지정하지 않은 일정도 공유됩니다.');
  assert.equal(await note.count(), 0);
  await check(group, '업무').check();
  assert.equal(await note.count(), 0);
  await check(group, '기본').check();
  await note.waitFor();
  await check(group, '기본').uncheck();
  await note.waitFor({ state: 'hidden' });
  await check(group, '업무').uncheck();
  await button(request, '승인').click();
  await has(request.locator('.fieldError'), '공유할 카테고리를 하나 이상 고르세요.');
  const data = await shares(jimin);
  assert.equal(data.receivedRequests.length, 1);
  assert.deepEqual(data.subscribers, []);
  assert.deepEqual(page.problems, []);
});

test('FR-10 BR-09 승인하면 내가 공유 중인 상대로 옮겨지고 고른 카테고리의 일정만 보인다', async () => {
  const [jimin, seojun] = [await person('지민'), await person('서준')];
  await addCategory(jimin, '업무');
  await addCategory(jimin, '개인');
  for (const name of ['기본', '업무', '개인']) await addSchedule(jimin, `${name} 일정`, name);
  await ask(seojun, jimin);
  const page = await open(jimin);
  await text(region(page, '내가 공유 중인 상대'), '공유 중인 상대가 없습니다. 받은 요청을 승인하면 여기에 나옵니다.').waitFor();
  const request = item(page, '받은 요청', seojun.email);
  await check(request, '업무').check();
  await button(request, '승인').click();
  const partner = item(page, '내가 공유 중인 상대', seojun.email);
  await has(partner, '카테고리: 업무');
  await text(region(page, '받은 요청'), '대기 중인 요청이 없습니다.').waitFor();
  assert.equal(await item(page, '받은 요청', seojun.email).count(), 0);
  assert.equal(await partner.getByRole('checkbox').count(), 0); // 승인한 뒤에는 바꾸는 수단이 없다
  assert.deepEqual(await titles(seojun), ['업무 일정']);
  assert.deepEqual(page.problems, []);
});

test('FR-10 거절하면 받은 요청에서 사라지고 공유되지 않는다', async () => {
  const [jimin, seojun] = [await person('지민'), await person('서준')];
  await addSchedule(jimin, '비공개', '기본');
  await ask(seojun, jimin);
  const page = await open(jimin);
  await button(item(page, '받은 요청', seojun.email), '거절').click();
  await text(region(page, '받은 요청'), '대기 중인 요청이 없습니다.').waitFor();
  assert.equal(await item(page, '내가 공유 중인 상대', seojun.email).count(), 0);
  assert.equal((await shares(seojun)).sentRequests[0].status, 'rejected');
  assert.deepEqual(await titles(seojun), []);
  assert.deepEqual(page.problems, []);
});

test('FR-09 BR-21 요청을 보내면 입력 칸이 비워지고 보낸 요청 맨 위에 대기로 나온다', async () => {
  const [seojun, jimin, harin] = [await person('서준'), await person('지민'), await person('하린')];
  const old = await ask(seojun, harin, '앞선 요청');
  await stack.call(harin.token, 'POST', `/api/share-requests/${old}/reject`);
  const page = await open(seojun);
  await text(region(page, '내가 공유받는 상대'), '공유받는 일정이 없습니다. 요청이 승인되면 여기에 나옵니다.').waitFor();
  const form = region(page, '공유 요청');
  const [email, reason] = [form.getByLabel('상대 이메일', { exact: true }), form.getByLabel('이유', { exact: true })];
  await text(form, '0/200자').waitFor();
  await email.fill(jimin.email);
  await reason.fill('회의 날짜');
  await text(form, '5/200자').waitFor();
  await button(form, '요청 보내기').click();
  await item(page, '보낸 요청', jimin.email).waitFor();
  assert.equal(await email.inputValue(), '');
  assert.equal(await reason.inputValue(), '');
  await text(form, '0/200자').waitFor();
  const rows = region(page, '보낸 요청').getByRole('listitem');
  assert.equal(await rows.count(), 2);
  await has(rows.first(), `지민 (${jimin.email})`);
  await has(rows.first(), '이유: 회의 날짜');
  const status = (row) => row.locator('.statusText').evaluate((e) => [e.dataset.status, e.textContent.trim()]);
  assert.deepEqual(await status(rows.first()), ['pending', '대기']);
  assert.deepEqual(await status(rows.nth(1)), ['rejected', '거절']);
  assert.deepEqual(page.problems, []);
});

test('FR-09 BR-08 요청의 오류 문구가 해당 칸 아래에 나오고 입력한 내용이 유지된다', async () => {
  const [seojun, jimin, harin, waiting] = [await person('서준'), await person('지민'), await person('하린'), await person('대기')];
  await share(harin, seojun, '기본');
  await ask(seojun, waiting);
  const page = await open(seojun);
  const form = region(page, '공유 요청');
  const fields = { email: form.getByLabel('상대 이메일', { exact: true }), reason: form.getByLabel('이유', { exact: true }) };
  const before = await shares(seojun);
  for (const [field, email, reason, message] of [
    ['email', 'nobody@example.com', '이유', '가입하지 않은 이메일입니다. 주소를 확인하세요.'],
    ['email', seojun.email, '이유', '자신에게는 요청할 수 없습니다. 상대의 이메일을 입력하세요.'],
    ['email', 'abc', '이유', '이메일 주소 형식으로 입력하세요.'],
    ['reason', jimin.email, '', '이유를 1~200자로 입력하세요.'],
    ['reason', jimin.email, '가'.repeat(201), '이유를 1~200자로 입력하세요.'],
    ['email', waiting.email, '이유', '이 상대에게 보낸 요청이 대기 중입니다. 승인이나 거절을 기다리세요.'],
    ['email', harin.email, '이유', "이미 이 상대의 일정을 공유받고 있습니다. '내가 공유받는 상대'에서 확인하세요."],
  ]) {
    await fields.email.fill(email);
    await fields.reason.fill(reason);
    const answered = responded(page, 'POST', '/api/share-requests');
    await button(form, '요청 보내기').click();
    await answered;
    const error = form.locator('.field', { has: page.getByLabel(field === 'email' ? '상대 이메일' : '이유', { exact: true }) }).locator('.fieldError');
    await has(error, message);
    assert.equal(await error.innerText(), message);
    assert.equal(await fields.email.inputValue(), email);
    assert.equal(await fields.reason.inputValue(), reason);
  }
  assert.deepEqual(await shares(seojun), before);
  assert.deepEqual(page.problems, []);
});

test('FR-12 네 구역이 비어 있으면 W-05의 문구가 나온다', async () => {
  const page = await open(await person('하린'));
  for (const [name, message] of [
    ['받은 요청', '대기 중인 요청이 없습니다.'],
    ['내가 공유 중인 상대', '공유 중인 상대가 없습니다. 받은 요청을 승인하면 여기에 나옵니다.'],
    ['보낸 요청', '보낸 요청이 없습니다.'],
    ['내가 공유받는 상대', '공유받는 일정이 없습니다. 요청이 승인되면 여기에 나옵니다.'],
  ]) await text(region(page, name), message).waitFor();
  assert.deepEqual(page.problems, []);
});

test('FR-10 이유는 줄이지 않고 모두 보이며, 이름과 이유의 HTML은 글자로만 나온다', async () => {
  const jimin = await person('지민');
  const attacker = await person('<img src=x id=n>');
  const html = '<img src=x onerror="window.__xss=1"><b>굵게</b>';
  const reason = `${html}${'가'.repeat(190 - html.length)}끝표시`;
  await ask(attacker, jimin, reason);
  const page = await open(jimin);
  await page.setViewportSize({ width: 360, height: 640 });
  const request = item(page, '받은 요청', attacker.email);
  await has(request, attacker.displayName);
  const shown = request.getByText(reason); // 요소 하나의 글자에 전체 이유가 있다
  await shown.waitFor();
  assert.equal(await shown.evaluate((e) => getComputedStyle(e).textOverflow === 'ellipsis' || getComputedStyle(e).whiteSpace === 'nowrap'), false);
  assert.equal(await shown.evaluate((e) => e.scrollWidth <= e.clientWidth || e.clientWidth === 0), true);
  assert.equal(await page.locator('main img, main b').count(), 0);
  assert.equal(await page.evaluate(() => window.__xss), undefined);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
  assert.deepEqual(page.problems, []);
});

test('FR-12 BR-10 공유 중지는 확인한 뒤에만 되고, 취소하면 그대로다', async () => {
  const [jimin, seojun] = [await person('지민'), await person('서준')];
  await addCategory(jimin, '업무');
  await addSchedule(jimin, '업무 일정', '업무');
  await share(jimin, seojun, '기본', '업무');
  const page = await open(jimin);
  const partner = item(page, '내가 공유 중인 상대', seojun.email);
  await has(partner, '카테고리: 기본, 업무');
  const confirm = dialog(page, '서준과의 공유를 중지할까요?');
  await button(partner, '공유 중지').click();
  await has(confirm, '서준에게 내 일정이 보이지 않게 됩니다. 다시 공유하려면 새 요청을 받아 승인해야 합니다.');
  await button(confirm, '취소').click();
  await confirm.waitFor({ state: 'hidden' });
  assert.equal((await shares(jimin)).subscribers.length, 1);
  await button(partner, '공유 중지').click();
  await button(confirm, '공유 중지').click();
  await confirm.waitFor({ state: 'hidden' });
  await text(region(page, '내가 공유 중인 상대'), '공유 중인 상대가 없습니다. 받은 요청을 승인하면 여기에 나옵니다.').waitFor();
  assert.deepEqual(await titles(seojun), []);
  assert.deepEqual(await titles(jimin), ['업무 일정']);
  assert.equal((await shares(seojun)).sentRequests[0].status, 'approved');
  assert.deepEqual(page.problems, []);
});

test('FR-12 BR-10 구독 해제는 확인한 뒤에만 되고, 해제하면 일정이 보이지 않는다', async () => {
  const [jimin, seojun] = [await person('지민'), await person('서준')];
  await addSchedule(jimin, '지민 일정', '기본');
  await share(jimin, seojun, '기본');
  const page = await open(seojun);
  const owner = item(page, '내가 공유받는 상대', jimin.email);
  await has(owner, '카테고리: 기본');
  const confirm = dialog(page, '지민의 일정 구독을 해제할까요?');
  await button(owner, '구독 해제').click();
  await has(confirm, '목록과 캘린더에서 지민의 일정이 사라집니다. 다시 보려면 새로 요청해 승인받아야 합니다.');
  await page.keyboard.press('Escape');
  await confirm.waitFor({ state: 'hidden' });
  assert.equal((await shares(seojun)).owners.length, 1);
  await button(owner, '구독 해제').click();
  await button(confirm, '구독 해제').click();
  await confirm.waitFor({ state: 'hidden' });
  await text(region(page, '내가 공유받는 상대'), '공유받는 일정이 없습니다. 요청이 승인되면 여기에 나옵니다.').waitFor();
  assert.deepEqual(await titles(seojun), []);
  assert.deepEqual(page.problems, []);
});

test('FR-10 FR-12 다른 화면에서 먼저 바뀐 요청, 카테고리, 공유는 문구를 보이고 아무것도 바꾸지 않는다', async () => {
  const [jimin, seojun, harin, minho] = [await person('지민'), await person('서준'), await person('하린'), await person('민호')];
  await addCategory(jimin, '업무');
  await share(jimin, minho, '기본');
  const handled = await ask(seojun, jimin);
  await ask(harin, jimin);
  const page = await open(jimin);
  await item(page, '받은 요청', harin.email).waitFor();

  await stack.call(jimin.token, 'POST', `/api/share-requests/${handled}/reject`);
  const first = item(page, '받은 요청', seojun.email);
  await check(first, '업무').check();
  await button(first, '승인').click();
  await has(page.locator('.actionError'), '이미 처리한 요청입니다.');

  await stack.call(jimin.token, 'DELETE', `/api/categories/${jimin.cat.업무}`);
  const second = item(page, '받은 요청', harin.email);
  await check(second, '업무').check();
  await button(second, '승인').click();
  await has(second.locator('.actionError'), '카테고리를 찾을 수 없습니다. 이미 삭제되었을 수 있습니다.');
  assert.equal((await shares(harin)).sentRequests[0].status, 'pending');

  await stack.call(minho.token, 'DELETE', `/api/shares/owners/${(await shares(minho)).owners[0].userId}`);
  await button(item(page, '내가 공유 중인 상대', minho.email), '공유 중지').click();
  const confirm = dialog(page, '민호와의 공유를 중지할까요?');
  await button(confirm, '공유 중지').click();
  await has(confirm.locator('.actionError'), '진행 중인 공유를 찾을 수 없습니다. 이미 끝났을 수 있습니다.');
  assert.deepEqual(page.problems, []);
});

test('FR-10 서버에 닿지 못하면 누른 버튼 가까이에 문구가 나오고 요청은 그대로다', async () => {
  const [jimin, seojun] = [await person('지민'), await person('서준')];
  await ask(seojun, jimin);
  const page = await open(jimin);
  const request = item(page, '받은 요청', seojun.email);
  await check(request, '기본').check();
  await page.route('**/approve', (route) => route.abort());
  await button(request, '승인').click();
  await has(request.locator('.actionError[role="alert"]'), '처리하지 못했습니다. 연결을 확인하고 다시 시도하세요.');
  assert.equal(await check(request, '기본').isChecked(), true);
  assert.equal((await shares(jimin)).receivedRequests.length, 1);
  assert.deepEqual(page.problems, []);
});

test('FR-12 표시 이름이 같은 상대가 둘이면 이메일로 구분한다', async () => {
  const me = await person('서준');
  const [one, two] = [await person('지우'), await person('지우')];
  await share(me, one, '기본');
  await share(me, two, '기본');
  const page = await open(me);
  await item(page, '내가 공유 중인 상대', one.email).waitFor();
  await has(item(page, '내가 공유 중인 상대', two.email), `지우 (${two.email})`);
  await button(item(page, '내가 공유 중인 상대', two.email), '공유 중지').click();
  const confirm = dialog(page, `지우 (${two.email})와의 공유를 중지할까요?`);
  await button(confirm, '공유 중지').click();
  await confirm.waitFor({ state: 'hidden' });
  await item(page, '내가 공유 중인 상대', two.email).waitFor({ state: 'detached' });
  assert.deepEqual((await shares(me)).subscribers.map((s) => s.email), [one.email]);
  assert.deepEqual(page.problems, []);
});
