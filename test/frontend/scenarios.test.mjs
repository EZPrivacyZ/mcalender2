// US-01~US-11. 사전 조건만 API와 SQL로 만들고, 나머지 단계는 화면에서 한다 (docs/3-user-scenario.md)
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { after, before, test } from 'node:test';
import { PASSWORD, startStack, WEB } from './kit.mjs';

let stack;
before(async () => { stack = await startStack(); });
after(() => stack?.close());

// --- 자료 준비 (API)
async function person(displayName, categories = [], s = stack) {
  const user = await s.signUp(displayName);
  user.cat = Object.fromEntries((await s.call(user.token, 'GET', '/api/categories')).map((c) => [c.name, c.id]));
  for (const name of categories) user.cat[name] = (await s.call(user.token, 'POST', '/api/categories', { name })).id;
  user.add = async (title, startDate, { endDate = startDate, category = '기본', startTime = null, endTime = null, recurrence = 'none', done = [] } = {}) => {
    const { id } = await s.call(user.token, 'POST', '/api/schedules', { title, startDate, endDate, startTime, endTime, recurrence, categoryId: user.cat[category] });
    for (const index of done) await s.call(user.token, 'PUT', `/api/schedules/${id}/completions/${index}`);
    return id;
  };
  return user;
}
async function share(owner, subscriber, ...categories) {
  await stack.call(subscriber.token, 'POST', '/api/share-requests', { email: owner.email, reason: '함께 보기' });
  const request = (await stack.call(owner.token, 'GET', '/api/shares')).receivedRequests.find((r) => r.subscriber.email === subscriber.email);
  await stack.call(owner.token, 'POST', `/api/share-requests/${request.id}/approve`, { categoryIds: categories.map((name) => owner.cat[name]) });
}
const completions = async (id) => (await stack.sql('SELECT occurrence_index AS i FROM completions WHERE schedule_id = $1 ORDER BY 1', [id])).map((r) => r.i);

// --- 화면
async function open(user, path = '/', s = stack) {
  const page = await s.openPage();
  page.setDefaultTimeout(10_000);
  if (user) await s.logIn(page, user, path);
  else await page.goto(WEB + path);
  return page;
}
const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const check = (scope, name) => scope.getByRole('checkbox', { name, exact: true });
const field = (scope, name) => scope.getByLabel(name, { exact: true });
const select = (scope, name, label) => scope.getByRole('combobox', { name, exact: true }).selectOption({ label });
const region = (page, name) => page.getByRole('region', { name, exact: true });
const item = (page, name, value) => region(page, name).getByRole('listitem').filter({ hasText: value });
const group = (page, name) => page.getByRole('group', { name, exact: true });
const dialog = (page, name) => page.getByRole('dialog', name ? { name, exact: true } : undefined);
const heading = (page, name) => page.getByRole('heading', { name, exact: true }).waitFor();
const see = (scope, value) => scope.getByText(value, { exact: true }).first().waitFor();
const has = (locator, value) => locator.filter({ hasText: value }).first().waitFor();
const link = (page, name) => page.getByRole('navigation').getByRole('link', { name, exact: true });
const go = (page, name) => link(page, name).click();
const responded = (page, method, path) => page.waitForResponse((r) => r.request().method() === method && new URL(r.url()).pathname.includes(path));
const fieldError = (page, name) => page.locator('.field', { has: page.getByLabel(name, { exact: true }) }).locator('.fieldError');

// --- 로그인
async function logIn(page, email, password) {
  await field(page, '이메일').fill(email);
  await field(page, '비밀번호').fill(password);
  await button(page, '로그인').click();
}
async function fillSignUp(page, { email, name, password, confirmation = password }) {
  await field(page, '이메일').fill(email);
  await page.getByLabel(/^표시 이름/).fill(name);
  await field(page, '비밀번호').fill(password);
  await field(page, '비밀번호 확인').fill(confirmation);
  await button(page, '가입').click();
}

// --- 일정 대화상자
async function fillSchedule(page, { title, startDate, startTime, endDate, endTime, category, recurrence }) {
  const form = dialog(page).first();
  for (const [name, value] of [['제목', title], ['시작일', startDate], ['시작 시간', startTime], ['종료일', endDate], ['종료 시간', endTime]]) {
    if (value !== undefined) await field(form, name).fill(value);
  }
  if (category) await select(form, '카테고리', category);
  if (recurrence) await select(form, '반복', recurrence);
}
async function saveNew(page) {
  const saved = responded(page, 'POST', '/api/schedules');
  await button(dialog(page), '저장').click();
  const { id } = await (await saved).json();
  await dialog(page).waitFor({ state: 'hidden' });
  return id;
}
async function save(page) {
  await button(dialog(page), '저장').click();
  await dialog(page).waitFor({ state: 'hidden' });
}
async function close(page) {
  await button(dialog(page), '닫기').click();
  await dialog(page).waitFor({ state: 'hidden' });
}

// --- 캘린더
const cell = (page, date) => page.locator(`[data-view] [data-date="${date}"]`);
const bar = (page, id, index = 0, extra = '') => page.locator(`[data-view] [data-occurrence="${id}-${index}"]${extra}`).first();
const bars = (page, id) => page.locator(`[data-view] [data-occurrence^="${id}-"]`);
const froms = (page, id) => bars(page, id).evaluateAll((list) => list.map((e) => e.dataset.from).sort());
async function emptySpot(page, date) {
  const { width } = await cell(page, date).boundingBox();
  return { x: width - 8, y: 8 };
}
async function complete(page, id, index) {
  await bar(page, id, index).click();
  await button(dialog(page), '완료로 표시').click();
  await button(dialog(page), '완료 취소').waitFor();
  await close(page);
  await bar(page, id, index, '[data-status="done"]').waitFor();
}
// 막대의 첫 칸을 잡아 date에 놓고 서버의 응답을 기다린다
async function drag(page, id, index, date) {
  const source = bar(page, id, index);
  const from = await source.getAttribute('data-from');
  const [box, column] = [await source.boundingBox(), await cell(page, from).boundingBox()];
  const moved = responded(page, 'POST', '/move');
  await source.dragTo(cell(page, date), { sourcePosition: { x: Math.min(box.width, column.width) / 2, y: box.height / 2 }, targetPosition: await emptySpot(page, date) });
  await moved;
}

// --- 목록
const row = (page, id) => page.locator(`tr[data-schedule="${id}"]`);
const cells = async (page, id) => (await row(page, id).locator('td').allInnerTexts()).map((t) => t.trim());
const status = (page, id, value) => has(row(page, id).locator('.statusText'), new RegExp(`^${value}$`));
async function rows(page, ids) {
  const expected = ids.map(String);
  await page.waitForFunction((want) => [...document.querySelectorAll('tr[data-schedule]')].map((r) => r.dataset.schedule).join() === want, expected.join()).catch(() => {});
  assert.deepEqual(await page.locator('tr[data-schedule]').evaluateAll((list) => list.map((r) => r.dataset.schedule)), expected);
}
async function period(page, from, to) {
  await field(page, '기간 시작일').fill(from);
  await field(page, '기간 종료일').fill(to);
}

test('US-01 가입하고 카테고리를 준비한다', async () => {
  await stack.setNow('2027-01-04T09:00');
  const email = `jimin-${randomBytes(4).toString('hex')}@example.com`;
  const other = await person('남', ['업무']);
  const page = await open(null, '/list');
  await heading(page, '로그인');
  assert.equal(await page.getByRole('navigation').count(), 0);
  await button(page, '회원가입').click();
  await heading(page, '회원가입');
  const good = { email, name: '지민', password: PASSWORD };
  for (const [input, at, message] of [
    [{ ...good, password: 'plan2027' }, '비밀번호', '8~11자 비밀번호에는 영문, 숫자, 특수문자를 모두 넣으세요.'],
    [{ ...good, confirmation: 'plan#2028' }, '비밀번호 확인', '비밀번호가 서로 다릅니다. 다시 입력하세요.'],
    [{ ...good, name: '가'.repeat(21) }, null, '표시 이름을 1~20자로 입력하세요.'],
  ]) {
    await fillSignUp(page, input);
    await has(at ? fieldError(page, at) : page.locator('.fieldError'), message);
    await heading(page, '회원가입');
  }
  assert.deepEqual(await stack.sql('SELECT id FROM users WHERE email = $1', [email]), []);
  await fillSignUp(page, good);
  await has(page.locator('.notice'), '가입했습니다. 로그인하세요.');
  assert.equal(await field(page, '이메일').inputValue(), email);
  await button(page, '회원가입').click();
  await fillSignUp(page, good);
  await see(page, '이미 가입된 이메일입니다. 로그인하거나 다른 이메일을 입력하세요.');
  await button(page, '로그인').click();
  await heading(page, '로그인');
  await logIn(page, email, PASSWORD);
  await link(page, '캘린더').and(page.locator('[aria-current="page"]')).waitFor();
  await go(page, '마이페이지');
  const categories = region(page, '카테고리');
  await has(categories.getByRole('listitem'), '기본');
  await has(categories.getByRole('listitem').first(), '삭제할 수 없음');
  const name = field(page, '새 카테고리 이름 (20자까지)');
  for (const value of ['업무', '개인']) {
    await name.fill(value);
    await button(categories, '추가').click();
    await item(page, '카테고리', value).waitFor();
    assert.equal(await name.inputValue(), '');
  }
  for (const [value, message] of [['', '카테고리 이름을 1~20자로 입력하세요.'], ['업무', '이미 있는 카테고리입니다. 다른 이름을 입력하세요.'], ['가'.repeat(21), '카테고리 이름을 1~20자로 입력하세요.']]) {
    await name.fill(value);
    const answered = responded(page, 'POST', '/api/categories');
    await button(categories, '추가').click();
    await answered;
    await has(fieldError(page, '새 카테고리 이름 (20자까지)'), message);
  }
  const names = await categories.getByRole('listitem').allInnerTexts();
  assert.deepEqual(names.map((t) => t.split('\n')[0].replace(/\s*(삭제할 수 없음|삭제)\s*$/, '').trim()), ['기본', '업무', '개인']);
  assert.ok(other.cat.업무, '다른 사용자의 같은 이름은 상관없다');
  assert.deepEqual(page.problems, []);
});

test('US-02 비밀번호를 바꾸고 다시 로그인한다', async () => {
  await stack.setNow('2027-01-04T09:00');
  const jimin = await person('지민');
  const page = await open(jimin, '/my');
  const form = region(page, '비밀번호 재설정');
  const submit = async (current, next, confirmation = next) => {
    await field(form, '현재 비밀번호').fill(current);
    await field(form, '새 비밀번호').fill(next);
    await field(form, '새 비밀번호 확인').fill(confirmation);
    await button(form, '비밀번호 재설정').click();
  };
  for (const [values, at, message] of [
    [['wrong#2027', 'mcalendar2027'], '현재 비밀번호', '현재 비밀번호가 맞지 않습니다. 다시 입력하세요.'],
    [[PASSWORD, 'mcalendar2027', 'mcalendar2028'], '새 비밀번호 확인', '비밀번호가 서로 다릅니다. 다시 입력하세요.'],
    [[PASSWORD, 'mcalendar27'], '새 비밀번호', '8~11자 비밀번호에는 영문, 숫자, 특수문자를 모두 넣으세요.'],
  ]) {
    await submit(...values);
    await has(fieldError(page, at), message);
  }
  await submit(PASSWORD, 'mcalendar2027');
  await has(page.locator('.notice'), '비밀번호를 바꿨습니다.');
  assert.equal(await field(form, '새 비밀번호').inputValue(), '');
  await button(page, '로그아웃').click();
  await heading(page, '로그인');
  await page.goto(`${WEB}/list`);
  await heading(page, '로그인');
  await logIn(page, jimin.email, PASSWORD);
  await see(page, '이메일 또는 비밀번호가 맞지 않습니다. 확인하고 다시 입력하세요.');
  await logIn(page, jimin.email, 'mcalendar2027');
  await link(page, '캘린더').waitFor();
  assert.deepEqual(page.problems, []);
});

test('US-03 일정을 등록하고 완료할 때까지 관리한다', async () => {
  await stack.setNow('2027-01-04T09:00');
  const jimin = await person('지민', ['업무']);
  await jimin.add('겹치는 일정', '2027-01-05', { startTime: '10:00', endTime: '11:00' });
  const page = await open(jimin);
  await cell(page, '2027-01-05').click({ position: await emptySpot(page, '2027-01-05') });
  const form = dialog(page, '일정 등록');
  assert.equal(await field(form, '시작일').inputValue(), '2027-01-05');
  assert.equal(await field(form, '종료일').inputValue(), '2027-01-05');
  for (const [values, message] of [
    [{ title: '', startTime: '10:00', endDate: '2027-01-07', endTime: '18:00' }, '제목을 1~100자로 입력하세요.'],
    [{ title: '가'.repeat(101) }, '제목을 1~100자로 입력하세요.'],
    [{ title: '제안서 작성', endTime: '' }, '시작 시간과 종료 시간을 모두 입력하거나 모두 비우세요.'],
    [{ endTime: '18:00', endDate: '2027-01-04' }, '종료가 시작보다 빠릅니다. 종료 날짜나 시간을 고치세요.'],
  ]) {
    await fillSchedule(page, values);
    const answered = responded(page, 'POST', '/api/schedules');
    await button(form, '저장').click();
    await answered;
    await has(form.locator('.fieldError'), message);
  }
  assert.equal((await stack.sql('SELECT count(*)::int AS n FROM schedules s JOIN users u ON u.id = s.user_id WHERE u.email = $1', [jimin.email]))[0].n, 1);
  await fillSchedule(page, { endDate: '2027-01-07', category: '업무' });
  const id = await saveNew(page);
  await bar(page, id, 0, '[data-status="notStarted"]').waitFor();
  // 카테고리와 시간을 비우면 '기본'의 종일 일정
  await button(page, '일정 등록').click();
  await fillSchedule(page, { title: '버릴 일' });
  const extra = await saveNew(page);

  await go(page, '목록');
  await status(page, id, '미시작');
  assert.deepEqual((await cells(page, extra)).slice(1, 5), ['01-04(월)', '버릴 일', '나', '기본']);
  await row(page, extra).getByRole('button', { name: '버릴 일', exact: true }).click();
  await button(dialog(page, '일정 수정'), '삭제').click();
  const confirm = dialog(page, "'버릴 일'을 삭제할까요?");
  await see(confirm, '삭제한 일정은 되돌릴 수 없습니다.');
  await button(confirm, '삭제').click();
  await row(page, extra).waitFor({ state: 'detached' });
  await go(page, '캘린더');
  await bar(page, id).waitFor();
  assert.equal(await bars(page, extra).count(), 0);

  await go(page, '목록');
  for (const [now, expected] of [['2027-01-05T10:00', '진행중'], ['2027-01-07T18:30', '진행중'], ['2027-01-08T09:00', '지연']]) {
    await stack.setNow(now);
    await page.reload();
    await status(page, id, expected);
  }
  await row(page, id).getByRole('button', { name: '제안서 작성', exact: true }).click();
  await field(dialog(page, '일정 수정'), '종료일').fill('2027-01-08');
  await save(page);
  await status(page, id, '진행중');
  const done = check(row(page, id), '제안서 작성 완료');
  await done.click();
  await status(page, id, '완료');
  await done.click();
  await status(page, id, '진행중');
  await stack.setNow('2027-01-09T09:00');
  await page.reload();
  await status(page, id, '지연');
  await done.click();
  await status(page, id, '완료');
  assert.equal((await cells(page, id))[1], '01-05(화) 10:00 ~ 01-08(금) 18:00');
  assert.deepEqual(page.problems, []);
});

test('US-04 반복 일정을 등록하고 회차별로 완료한다', async () => {
  await stack.setNow('2027-01-04T09:00');
  const jimin = await person('지민', ['업무']);
  const page = await open(jimin);
  await button(page, '일정 등록').click();
  await fillSchedule(page, { title: '주간 보고', startTime: '09:00', endTime: '10:00', category: '업무', recurrence: '매주' });
  const id = await saveNew(page);
  await bar(page, id, 3).waitFor();
  assert.deepEqual((await froms(page, id)).filter((d) => d.startsWith('2027-01')), ['2027-01-04', '2027-01-11', '2027-01-18', '2027-01-25']);
  await complete(page, id, 0);
  await bar(page, id, 1, ':not([data-status="done"])').waitFor();
  assert.deepEqual(await completions(id), [0]);

  // 갱신 토큰은 7일이므로 중간에 한 번 연다
  await stack.setNow('2027-01-08T09:00');
  await page.reload();
  await bar(page, id, 1).waitFor();
  await stack.setNow('2027-01-12T09:00');
  await page.reload();
  await go(page, '목록');
  await status(page, id, '미완료'); // 기간이 없으면 항상 미완료
  await period(page, '2027-01-01', '2027-01-31');
  await rows(page, [id]);
  assert.deepEqual((await cells(page, id)).slice(1, 3), ['01-04(월) 09:00~10:00', '주간 보고 (매주)']);
  await status(page, id, '미완료');
  const onlyOverdue = async () => {
    for (const name of ['진행중', '미시작', '완료']) await check(group(page, '진행 상태'), name).uncheck();
  };
  await onlyOverdue();
  await rows(page, [id]);
  await status(page, id, '미완료');
  assert.equal((await cells(page, id))[1], '01-04(월) 09:00~10:00');

  await go(page, '캘린더');
  await complete(page, id, 1);
  await go(page, '목록');
  await period(page, '2027-01-01', '2027-01-31');
  await onlyOverdue();
  await see(page, '조건에 맞는 일정이 없습니다. 기간을 넓히거나 필터를 초기화하세요.');

  await go(page, '캘린더');
  await complete(page, id, 2);
  await complete(page, id, 3);
  await go(page, '목록');
  await period(page, '2027-01-01', '2027-01-31');
  await status(page, id, '완료');

  // 한 회차만 취소한다
  await go(page, '캘린더');
  await bar(page, id, 2).click();
  await button(dialog(page), '완료 취소').click();
  await button(dialog(page), '완료로 표시').waitFor();
  await close(page);
  assert.deepEqual(await completions(id), [0, 1, 3]);

  // 31일 매월 일정은 2월을 건너뛴다
  await button(page, '일정 등록').click();
  await fillSchedule(page, { title: '월말 정산', startDate: '2027-01-31', endDate: '2027-01-31', recurrence: '매월' });
  const monthly = await saveNew(page);
  await button(page, '다음').click();
  await heading(page, '2027년 2월');
  await bar(page, monthly, 0).waitFor();
  await bar(page, id, 4).waitFor();
  assert.deepEqual((await froms(page, monthly)).filter((d) => d.startsWith('2027-02')), []);
  await button(page, '다음').click();
  await heading(page, '2027년 3월');
  await bar(page, monthly, 2).waitFor();
  assert.deepEqual(await froms(page, monthly), ['2027-03-31']);
  assert.deepEqual(page.problems, []);
});

test('US-05 반복 일정의 주기를 바꾸거나 삭제한다', async () => {
  await stack.setNow('2027-01-13T09:00');
  const jimin = await person('지민', ['업무']);
  const weekly = { category: '업무', recurrence: 'weekly', done: [0, 1] };
  const id = await jimin.add('주간 보고', '2027-01-04', weekly);
  const once = await jimin.add('회의', '2027-01-05', weekly);
  const removed = await jimin.add('점검', '2027-01-06', weekly);
  const page = await open(jimin);

  await bar(page, id, 1).click();
  await field(dialog(page, '일정 수정'), '제목').fill('정기 보고');
  await save(page);
  for (const index of [0, 1, 2, 3]) await has(bar(page, id, index), '정기 보고');
  assert.deepEqual(await completions(id), [0, 1]);

  await bar(page, id, 1).click();
  const form = dialog(page, '일정 수정');
  await select(form, '반복', '매월');
  await button(form, '저장').click();
  const confirm = dialog(page, '반복 주기를 바꿀까요?');
  await see(confirm, "'정기 보고'의 완료 기록이 모두 초기화되며 되돌릴 수 없습니다.");
  await button(confirm, '취소').click();
  await confirm.waitFor({ state: 'hidden' });
  assert.deepEqual(await completions(id), [0, 1]);
  assert.equal((await stack.sql('SELECT recurrence FROM schedules WHERE id = $1', [id]))[0].recurrence, 'weekly');
  await button(form, '저장').click();
  await button(confirm, '주기 변경').click();
  await dialog(page).first().waitFor({ state: 'hidden' });
  await bar(page, id, 0, '[data-status="overdue"]').waitFor();
  assert.deepEqual((await froms(page, id)).filter((d) => d.startsWith('2027-01')), ['2027-01-04']);
  assert.deepEqual(await completions(id), []);
  await complete(page, id, 0);
  for (const [month, date] of [['2027년 2월', '2027-02-04'], ['2027년 3월', '2027-03-04']]) {
    await button(page, '다음').click();
    await heading(page, month);
    await bar(page, id, month.includes('2월') ? 1 : 2).waitFor();
    assert.ok((await froms(page, id)).includes(date), `${date} 회차`);
  }

  // 반복 없음으로 바꾸면 첫 회차의 일반 일정만 남는다
  await go(page, '캘린더');
  await bar(page, once, 1).click();
  await select(dialog(page, '일정 수정'), '반복', '반복 없음');
  await button(dialog(page, '일정 수정'), '저장').click();
  await button(dialog(page, '반복 주기를 바꿀까요?'), '주기 변경').click();
  await dialog(page).first().waitFor({ state: 'hidden' });
  await bar(page, once, 1).waitFor({ state: 'detached' });
  assert.deepEqual(await froms(page, once), ['2027-01-05']);

  await bar(page, removed, 1).click();
  await button(dialog(page, '일정 수정'), '삭제').click();
  const remove = dialog(page, "'점검'을 삭제할까요?");
  await see(remove, '완료한 회차를 포함해 모든 회차가 삭제되며 되돌릴 수 없습니다.');
  await button(remove, '삭제').click();
  await bar(page, removed, 1).waitFor({ state: 'detached' });
  assert.equal(await bars(page, removed).count(), 0);
  await go(page, '목록');
  await row(page, id).waitFor();
  assert.equal(await row(page, removed).count(), 0);
  assert.deepEqual(page.problems, []);
});

test('US-06 캘린더에서 일정을 보고 옮긴다', async () => {
  await stack.setNow('2027-01-06T09:00');
  const [jimin, harin] = [await person('지민'), await person('하린')];
  const data = await jimin.add('자료 정리', '2027-01-13', { endDate: '2027-01-14' });
  const report = await jimin.add('주간 보고', '2027-01-04', { startTime: '09:00', endTime: '10:00', recurrence: 'weekly', done: [0] });
  const monthly = await jimin.add('매월 점검', '2027-01-28', { recurrence: 'monthly', done: [1] });
  const shared = await harin.add('공유 일정', '2027-01-20');
  await share(harin, jimin, '기본');
  const page = await open(jimin);
  await bar(page, data).waitFor();
  assert.deepEqual(await bars(page, data).evaluateAll((list) => list.map((e) => [e.dataset.from, e.dataset.to])), [['2027-01-13', '2027-01-14']]);
  assert.match(await bar(page, data).innerText(), /^\(기\) 자료 정리/);
  assert.equal(await bar(page, shared).evaluate((e) => e.draggable), false);
  // 터치로는 끌리지 않는다
  assert.equal(await bar(page, data).evaluate((e) => {
    e.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }));
    return e.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() }));
  }), false);
  await button(page, '주').click(); // 일 6일 → 주 10일~16일
  await button(page, '다음').click();
  await heading(page, '2027년 1월 10일(일) ~ 16일(토)');
  await bar(page, data).waitFor();
  await button(page, '일').click();
  for (let day = 10; day < 13; day += 1) await button(page, '다음').click();
  await heading(page, '2027년 1월 13일(수)');
  await bar(page, data).waitFor();
  assert.equal(await bar(page, data).evaluate((e) => e.draggable), false); // 일 단위에서는 끌 수 없다
  await button(page, '월').click();
  await cell(page, '2027-01-13').waitFor();

  await drag(page, data, 0, '2027-01-14');
  await bar(page, data, 0, '[data-from="2027-01-14"][data-to="2027-01-15"]').waitFor();
  await drag(page, report, 2, '2027-01-19');
  await see(page, "'주간 보고'의 모든 회차를 하루 뒤로 옮겼습니다.");
  await bar(page, report, 0, '[data-from="2027-01-05"][data-status="done"]').waitFor();
  assert.deepEqual((await froms(page, report)).filter((d) => d.startsWith('2027-01')), ['2027-01-05', '2027-01-12', '2027-01-19', '2027-01-26']);
  await bar(page, report, 0).click();
  assert.equal(await field(dialog(page), '시작 시간').inputValue(), '09:00');
  await close(page);

  // Q35: 2월 28일 회차를 3월 3일로, 다시 되돌리기
  await button(page, '다음').click();
  await heading(page, '2027년 2월');
  await drag(page, monthly, 1, '2027-03-03');
  await see(page, '매월 31일 일정이 되어 3월 3일에는 나타나지 않습니다. 다음 회차는 3월 31일입니다.');
  await bar(page, monthly, 0, '[data-from="2027-01-31"]').waitFor();
  assert.equal(await cell(page, '2027-03-03').count(), 1);
  assert.equal((await froms(page, monthly)).includes('2027-03-03'), false);
  assert.deepEqual(await completions(monthly), [1]);
  await button(page, '이전').click();
  await heading(page, '2027년 1월');
  await drag(page, monthly, 0, '2027-01-28');
  await see(page, "'매월 점검'의 모든 회차를 3일 앞으로 옮겼습니다.");
  await button(page, '다음').click();
  await bar(page, monthly, 1, '[data-from="2027-02-28"][data-status="done"]').waitFor();
  assert.deepEqual(page.problems, []);
});

test('US-07 공유를 요청하고 승인받아 일정을 본다', async () => {
  await stack.setNow('2027-01-08T09:00');
  const jimin = await person('지민', ['업무', '개인']);
  const [seojun, harin] = [await person('서준'), await person('하린')];
  const work = await jimin.add('업무 회의', '2027-01-11', { category: '업무', done: [0] });
  await jimin.add('기본 일정', '2027-01-11');
  await jimin.add('개인 일정', '2027-01-11', { category: '개인' });
  const mine = await seojun.add('서준 일정', '2027-01-12');
  const sub = await open(seojun, '/share');
  const owner = await open(jimin, '/share');
  const request = async (page, email, reason) => {
    const form = region(page, '공유 요청');
    await field(form, '상대 이메일').fill(email);
    await field(form, '이유').fill(reason);
    const answered = responded(page, 'POST', '/api/share-requests');
    await button(form, '요청 보내기').click();
    await answered;
  };
  for (const [email, reason, message] of [
    ['nobody@example.com', '이유', '가입하지 않은 이메일입니다. 주소를 확인하세요.'],
    [seojun.email, '이유', '자신에게는 요청할 수 없습니다. 상대의 이메일을 입력하세요.'],
    [jimin.email, '', '이유를 1~200자로 입력하세요.'],
  ]) {
    await request(sub, email, reason);
    await see(sub, message);
  }
  await request(sub, jimin.email, '회의 날짜를 맞추고 싶습니다');
  await has(item(sub, '보낸 요청', jimin.email), '대기');
  await request(sub, jimin.email, '한 번 더');
  await see(sub, '이 상대에게 보낸 요청이 대기 중입니다. 승인이나 거절을 기다리세요.');

  await go(owner, '공유');
  const received = item(owner, '받은 요청', seojun.email);
  await has(received, '이유: 회의 날짜를 맞추고 싶습니다');
  await button(received, '승인').click();
  await see(owner, '공유할 카테고리를 하나 이상 고르세요.');
  await check(received, '업무').check();
  await button(received, '승인').click();
  await has(item(owner, '내가 공유 중인 상대', seojun.email), '카테고리: 업무');

  await go(sub, '공유');
  await has(item(sub, '보낸 요청', jimin.email), '승인');
  await go(sub, '목록');
  await row(sub, work).waitFor();
  await rows(sub, [work, mine]);
  assert.deepEqual((await cells(sub, work)).slice(2), ['업무 회의', '지민', '업무', '완료']);
  assert.equal(await row(sub, work).getByRole('checkbox').count(), 0);
  await row(sub, work).getByRole('button', { name: '업무 회의', exact: true }).click();
  const view = dialog(sub, '일정 보기');
  await see(view, '공유받은 일정은 보기만 할 수 있습니다.');
  for (const name of ['저장', '삭제', '완료로 표시', '완료 취소']) assert.equal(await button(view, name).count(), 0, name);
  await close(sub);
  await go(sub, '캘린더');
  await bar(sub, work, 0, '[data-mine="false"]').waitFor();
  assert.match(await bar(sub, work).innerText(), /지민 업무 회의/);

  await go(owner, '목록');
  await button(owner, '일정 등록').click();
  await fillSchedule(owner, { title: '새 업무', category: '업무' });
  const added = await saveNew(owner);
  assert.equal(await row(owner, mine).count(), 0); // 공유는 단방향이다
  await go(sub, '목록');
  await row(sub, added).waitFor();

  // 거절하면 공유되지 않고 다시 요청할 수 있다
  const third = await open(harin, '/share');
  await request(third, jimin.email, '보고 싶습니다');
  await go(owner, '공유');
  await button(item(owner, '받은 요청', harin.email), '거절').click();
  await item(owner, '받은 요청', harin.email).waitFor({ state: 'detached' });
  await go(third, '공유');
  await has(item(third, '보낸 요청', jimin.email), '거절');
  await request(third, jimin.email, '다시 요청');
  await has(item(third, '보낸 요청', '다시 요청'), '대기');
  await go(third, '목록');
  await see(third, '일정이 없습니다. [일정 등록]을 눌러 추가하세요.');
  assert.deepEqual([sub.problems, owner.problems, third.problems], [[], [], []]);
});

test('US-08 내 일정과 공유받은 일정에서 필요한 것을 찾는다', async () => {
  await stack.setNow('2027-01-08T09:00');
  const [jimin, seojun] = [await person('지민', ['업무']), await person('서준', ['업무'])];
  const weekly = await jimin.add('주간 보고', '2027-01-04', { category: '업무', startTime: '09:00', endTime: '10:00', recurrence: 'weekly', done: [0] });
  const proposal = await jimin.add('제안서 작성', '2027-01-05', { endDate: '2027-01-07', category: '업무', startTime: '10:00', endTime: '18:00' });
  const estimate = await seojun.add('견적서 검토', '2027-01-06', { endDate: '2027-01-07', category: '업무' });
  const talk = await seojun.add('발표 준비', '2027-01-08', { endDate: '2027-01-11', category: '업무' });
  const dentist = await seojun.add('치과 예약', '2027-01-08', { startTime: '15:00', endTime: '16:00' });
  await share(jimin, seojun, '업무');
  const page = await open(seojun, '/list');
  await period(page, '2027-01-01', '2027-01-31');
  await rows(page, [weekly, proposal, estimate, talk, dentist]);
  for (const [id, expected] of [[weekly, '미완료'], [proposal, '지연'], [estimate, '지연'], [talk, '진행중'], [dentist, '미시작']]) await status(page, id, expected);
  await select(page, '정렬', '진행 상태');
  await rows(page, [proposal, estimate, talk, dentist, weekly]);
  for (const sort of ['사용자', '카테고리']) {
    const answered = responded(page, 'GET', '/api/schedules');
    await select(page, '정렬', sort);
    await answered;
    assert.equal(await page.locator('tr[data-schedule]').count(), 5);
  }
  await select(page, '정렬', '시작일시');
  const states = group(page, '진행 상태');
  for (const name of ['진행중', '미시작', '완료']) await check(states, name).uncheck();
  await rows(page, [proposal, estimate]);
  for (const name of ['진행중', '미시작', '완료']) await check(states, name).check();
  await check(group(page, '지민'), '지민').uncheck();
  await check(group(page, '나'), '기본').uncheck();
  await rows(page, [estimate, talk]);
  await button(page, '초기화').click();
  await period(page, '2027-01-07', '2027-01-31');
  await rows(page, [proposal, estimate, talk, dentist, weekly]);
  assert.equal((await cells(page, weekly))[1], '01-11(월) 09:00~10:00');

  await go(page, '캘린더');
  await bar(page, talk).waitFor();
  const colorOf = (id) => bar(page, id).evaluate((e) => [e.dataset.mine, getComputedStyle(e).backgroundColor]);
  const [[mine, mineColor], [theirs, theirColor]] = [await colorOf(estimate), await colorOf(proposal)];
  assert.deepEqual([mine, theirs], ['true', 'false']);
  assert.notEqual(mineColor, theirColor);
  await button(page, '주').click();
  await heading(page, '2027년 1월 3일(일) ~ 9일(토)');
  for (const id of [weekly, proposal, estimate, talk, dentist]) await bar(page, id).waitFor();
  await button(page, '일').click();
  await heading(page, '2027년 1월 8일(금)');
  await bar(page, dentist).waitFor();
  assert.equal(await bars(page, estimate).count(), 0);
  assert.deepEqual(page.problems, []);
});

test('US-09 쓰지 않는 카테고리를 정리한다', async () => {
  await stack.setNow('2027-01-08T09:00');
  const [jimin, seojun, minho] = [await person('지민', ['업무', '개인', '취미']), await person('서준'), await person('민호', ['업무'])];
  const moved = [await jimin.add('운동', '2027-01-11', { category: '개인' }), await jimin.add('독서', '2027-01-12', { category: '개인' })];
  await jimin.add('낚시', '2027-01-13', { category: '취미' });
  const hidden = await minho.add('민호 업무', '2027-01-11', { category: '업무' });
  await share(jimin, seojun, '기본', '업무');
  await share(minho, seojun, '업무');
  const page = await open(jimin, '/my');
  const remove = async (name) => {
    await button(item(page, '카테고리', name), '삭제').click();
    const box = dialog(page, `'${name}' 카테고리를 삭제할까요?`);
    await see(box, '삭제는 되돌릴 수 없습니다.');
    return box;
  };
  const radio = (box, name) => box.getByRole('radio', { name, exact: true });
  const move = "카테고리만 삭제하고 일정은 '기본'으로 옮기기";
  assert.equal(await button(item(page, '카테고리', '기본'), '삭제').count(), 0);
  let box = await remove('개인');
  await see(box, '일정 2건이 있습니다.');
  await see(box, "'기본'은 서준에게 공유 중입니다. 옮긴 일정도 공유됩니다.");
  assert.equal(await button(box, '삭제').isDisabled(), true);
  await button(box, '취소').click();
  await box.waitFor({ state: 'hidden' });
  assert.equal((await stack.call(jimin.token, 'GET', '/api/categories')).length, 4);
  box = await remove('개인');
  await radio(box, move).check();
  await button(box, '삭제').click();
  await item(page, '카테고리', '개인').waitFor({ state: 'detached' });
  box = await remove('취미');
  await radio(box, '일정 1건도 함께 삭제하기').check();
  await button(box, '삭제').click();
  await item(page, '카테고리', '취미').waitFor({ state: 'detached' });
  box = await remove('업무');
  await see(box, "'업무'는 서준에게 공유 중입니다. 삭제하면 공유 대상에서 빠집니다.");
  await button(box, '취소').click();

  const sub = await open(seojun, '/list');
  for (const id of moved) await row(sub, id).waitFor();
  await row(sub, hidden).waitFor();
  assert.equal(await sub.locator('tr[data-schedule]').count(), 3);

  const other = await open(minho, '/my');
  await button(item(other, '카테고리', '업무'), '삭제').click();
  const last = dialog(other, "'업무' 카테고리를 삭제할까요?");
  await see(last, '삭제하면 서준과의 공유가 종료됩니다.');
  await radio(last, move).check();
  await button(last, '삭제').click();
  await item(other, '카테고리', '업무').waitFor({ state: 'detached' });
  await Promise.all([sub.waitForResponse((r) => r.url().includes('/api/schedules')), go(sub, '목록')]);
  await row(sub, moved[0]).waitFor();
  assert.equal(await row(sub, hidden).count(), 0);
  assert.equal(await sub.locator('tr[data-schedule]').count(), 2);
  assert.deepEqual([page.problems, sub.problems, other.problems], [[], [], []]);
});

test('US-10 공유를 끝내고 다시 공유한다', async () => {
  await stack.setNow('2027-01-08T09:00');
  const [jimin, seojun] = [await person('지민', ['업무', '개인']), await person('서준')];
  const work = await jimin.add('업무 일정', '2027-01-11', { category: '업무' });
  const personal = await jimin.add('개인 일정', '2027-01-12', { category: '개인' });
  await share(jimin, seojun, '업무');
  const owner = await open(jimin, '/share');
  const sub = await open(seojun, '/list');
  await row(sub, work).waitFor();
  await button(item(owner, '내가 공유 중인 상대', seojun.email), '공유 중지').click();
  await button(dialog(owner, '서준과의 공유를 중지할까요?'), '공유 중지').click();
  await item(owner, '내가 공유 중인 상대', seojun.email).waitFor({ state: 'detached' });
  await go(sub, '목록');
  await see(sub, '일정이 없습니다. [일정 등록]을 눌러 추가하세요.');
  await go(sub, '캘린더');
  await sub.locator('[data-view="month"]').waitFor();
  await go(sub, '공유');
  await has(item(sub, '보낸 요청', jimin.email), '승인');
  assert.equal(await item(sub, '내가 공유받는 상대', jimin.email).count(), 0);

  const reapply = async (reason, categories) => {
    const form = region(sub, '공유 요청');
    await field(form, '상대 이메일').fill(jimin.email);
    await field(form, '이유').fill(reason);
    await button(form, '요청 보내기').click();
    await has(item(sub, '보낸 요청', reason), '대기');
    await go(owner, '공유');
    const received = item(owner, '받은 요청', reason);
    for (const name of categories) await check(received, name).check();
    await button(received, '승인').click();
    await has(item(owner, '내가 공유 중인 상대', seojun.email), `카테고리: ${categories.join(', ')}`);
  };
  await reapply('다시 보고 싶습니다', ['업무', '개인']);
  await go(sub, '목록');
  await rows(sub, [work, personal]);

  // 구독자가 먼저 해제해도 같다
  await go(sub, '공유');
  await button(item(sub, '내가 공유받는 상대', jimin.email), '구독 해제').click();
  await button(dialog(sub, '지민의 일정 구독을 해제할까요?'), '구독 해제').click();
  await item(sub, '내가 공유받는 상대', jimin.email).waitFor({ state: 'detached' });
  await go(sub, '목록');
  await see(sub, '일정이 없습니다. [일정 등록]을 눌러 추가하세요.');
  assert.deepEqual([owner.problems, sub.problems], [[], []]);
});

test('US-11 서비스 통계를 확인한다', async () => {
  const own = await startStack(); // 전체를 세므로 다른 시나리오의 사용자와 나눈다
  try {
    const [harin, jimin, seojun, a, b] = [await person('하린', [], own), await person('지민', [], own), await person('서준', [], own), await person('가', [], own), await person('나', [], own)];
    await jimin.add('반복', '2027-01-04', { recurrence: 'weekly' });
    for (const [user, count] of [[jimin, 4], [seojun, 3], [a, 2], [b, 2]]) {
      for (let i = 0; i < count; i += 1) await user.add(`일정 ${i}`, '2027-01-11');
    }
    await own.sql('UPDATE users SET is_admin = true WHERE email = $1', [harin.email]);
    const page = await open(null, '/', own);
    await logIn(page, harin.email, PASSWORD);
    await go(page, '관리자');
    const rowOf = (name) => page.getByRole('row').filter({ hasText: name });
    await has(rowOf('사용자 수'), '5명');
    await has(rowOf('사용자 수'), '1000명');
    await has(rowOf('사용자당 평균 일정 수'), '2.4개');
    await has(rowOf('사용자당 평균 일정 수'), '10개 이상');

    const other = await open(jimin, '/list', own);
    await button(other, '일정 등록').click();
    await fillSchedule(other, { title: '새 일정' });
    await saveNew(other);
    await go(page, '관리자');
    await has(rowOf('사용자당 평균 일정 수'), '2.6개');
    assert.equal(await link(other, '관리자').count(), 0);
    await other.goto(`${WEB}/admin`);
    await see(other, '관리자만 볼 수 있는 화면입니다.');
    await go(page, '목록'); // 관리자도 공유받지 않은 일정은 볼 수 없다
    await see(page, '일정이 없습니다. [일정 등록]을 눌러 추가하세요.');
    assert.deepEqual([page.problems, other.problems], [[], []]);
  } finally {
    await own.close();
  }
});
