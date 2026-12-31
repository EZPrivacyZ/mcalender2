// 일정 대화상자 (W-04, W-08, FE-06). node test/frontend/run.mjs test/frontend/scheduleDialog.test.mjs
// 캘린더에서 여는 경우는 calendar.test.mjs가 확인한다
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startStack } from './kit.mjs';

const FAILED = '처리하지 못했습니다. 연결을 확인하고 다시 시도하세요.';
const NOT_FOUND = '일정을 찾을 수 없습니다. 삭제되었거나 공유가 끝났습니다.';
const CHANGED = '저장된 반복 주기와 다릅니다. 일정을 다시 열어 확인하세요.';
const RANGE = '날짜를 1900년부터 2100년 사이로 고르세요.';
const ALL_REPEAT = '수정과 삭제는 모든 회차에 적용됩니다.';
const FIRST_DATE = '첫 회차의 날짜입니다. 바꾸면 모든 회차가 옮겨집니다.';
const ALL_DAY = '시간을 모두 비우면 종일 일정입니다.';
const READ_ONLY = '공유받은 일정은 보기만 할 수 있습니다.';

let stack;
before(async () => { stack = await startStack(); }); // 2027-01-08(금) 09:00
after(async () => { await stack?.close(); });

function scenario(name, run) {
  test(name, async () => {
    const pages = [];
    const open = async (user, options) => {
      const page = await stack.openPage(options);
      page.setDefaultTimeout(10_000);
      pages.push(page);
      await stack.logIn(page, user, '/list');
      return page;
    };
    try {
      await run(open);
      for (const page of pages) assert.deepEqual(page.problems, []);
    } finally {
      for (const page of pages) await page.context().close();
    }
  });
}

async function makeUser(name = '지민') {
  const user = await stack.signUp(name);
  const [basic] = await stack.call(user.token, 'GET', '/api/categories');
  const work = await stack.call(user.token, 'POST', '/api/categories', { name: '업무' });
  return { ...user, basic: basic.id, work: work.id };
}
const add = async (user, title, startDate, endDate = startDate, extra = {}) =>
  (await stack.call(user.token, 'POST', '/api/schedules', { title, startDate, endDate, categoryId: user.work, recurrence: 'none', ...extra })).id;
const weekly = (user, title = '주간 보고') => add(user, title, '2027-01-04', '2027-01-04', { startTime: '09:00', endTime: '10:00', recurrence: 'weekly' });

async function share(owner, viewer) {
  await stack.call(viewer.token, 'POST', '/api/share-requests', { email: owner.email, reason: '일정을 함께 봅니다' });
  const { receivedRequests } = await stack.call(owner.token, 'GET', '/api/shares');
  await stack.call(owner.token, 'POST', `/api/share-requests/${receivedRequests[0].id}/approve`, { categoryIds: [owner.work] });
}

// DB에 저장된 일정과 완료 기록. 거부했을 때 바뀌지 않았는지 비교한다
async function saved(user) {
  return stack.sql(
    `SELECT s.id, s.title, s.start_date::text AS start_date, s.end_date::text AS end_date, s.start_time::text AS start_time,
            s.end_time::text AS end_time, s.category_id, s.recurrence,
            array_remove(array_agg(c.occurrence_index ORDER BY c.occurrence_index), NULL) AS done
       FROM schedules s JOIN users u ON u.id = s.user_id LEFT JOIN completions c ON c.schedule_id = s.id
      WHERE u.email = $1 GROUP BY s.id ORDER BY s.id`,
    [user.email],
  );
}

const byName = (scope, role, name) => scope.getByRole(role, { name, exact: true });
const dialogOf = (page, name) => byName(page, 'dialog', name);
const button = (scope, name) => byName(scope, 'button', name);
const text = (scope, value) => scope.getByText(value, { exact: true });
const input = (scope, label) => scope.getByLabel(label, { exact: true });
const select = (scope, label) => byName(scope, 'combobox', label);
const chosen = (scope, label) => select(scope, label).locator('option:checked').textContent();
const row = (page, id) => page.locator(`tr[data-schedule="${id}"]`);
const rowText = (page, id) => row(page, id).evaluate((r) => [...r.cells].slice(1).map((c) => c.textContent.trim()));
const openRow = (page, id) => row(page, id).getByRole('button').click();
const buttons = async (dialog) => (await dialog.getByRole('button').allTextContents()).map((s) => s.trim());
const closed = (dialog) => dialog.waitFor({ state: 'hidden' });
const fieldError = (page, label) => page.locator('.field', { has: input(page, label) }).locator('.fieldError');
const values = async (dialog) => ({
  title: await input(dialog, '제목').inputValue(),
  startDate: await input(dialog, '시작일').inputValue(),
  startTime: await input(dialog, '시작 시간').inputValue(),
  endDate: await input(dialog, '종료일').inputValue(),
  endTime: await input(dialog, '종료 시간').inputValue(),
  category: await chosen(dialog, '카테고리'),
  recurrence: await chosen(dialog, '반복'),
});
async function fill(dialog, fields) {
  for (const [label, value] of Object.entries(fields)) await input(dialog, label).fill(value);
}
function watch(page, method) {
  const sent = [];
  page.on('request', (request) => {
    if (request.method() === method && new URL(request.url()).pathname.startsWith('/api/schedules')) sent.push(request);
  });
  return sent;
}
// method 요청을 붙잡는다. release()하면 서버로 보낸다
async function hold(page, method) {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  await page.route((url) => url.pathname.startsWith('/api/schedules'), async (route) => {
    if (route.request().method() !== method) return route.fallback();
    await gate;
    await route.continue();
  });
  return () => release();
}

scenario('FR-04 목록에서 등록, 수정, 삭제하면 닫힌 뒤 반영되고 필터와 기간이 유지된다', async (open) => {
  const user = await makeUser();
  const other = await add(user, '기존 일정', '2027-01-20');
  const page = await open(user);
  await row(page, other).waitFor();
  await input(page, '기간 시작일').fill('2027-01-01');
  await input(page, '기간 종료일').fill('2027-01-31');
  await byName(byName(page, 'group', '진행 상태'), 'checkbox', '완료').uncheck();
  await byName(byName(page, 'group', '나'), 'checkbox', '기본').uncheck();
  const kept = async () => {
    assert.equal(await input(page, '기간 시작일').inputValue(), '2027-01-01');
    assert.equal(await input(page, '기간 종료일').inputValue(), '2027-01-31');
    assert.equal(await byName(byName(page, 'group', '진행 상태'), 'checkbox', '완료').isChecked(), false);
    assert.equal(await byName(byName(page, 'group', '나'), 'checkbox', '기본').isChecked(), false);
  };

  await button(page, '일정 등록').click();
  const create = dialogOf(page, '일정 등록');
  await create.waitFor();
  await input(create, '제목').waitFor();
  assert.deepEqual(await values(create), {
    title: '', startDate: '2027-01-08', startTime: '', endDate: '2027-01-08', endTime: '', category: '기본', recurrence: '반복 없음',
  });
  assert.deepEqual(await select(create, '카테고리').locator('option').allTextContents(), ['기본', '업무']);
  assert.deepEqual((await select(create, '반복').locator('option').allTextContents()).sort(), ['매년', '매월', '매일', '매주', '반복 없음']);
  assert.deepEqual(await buttons(create), ['닫기', '저장']);
  assert.equal(await create.locator('[data-completion]').count(), 0);
  assert.equal(await text(create, ALL_DAY).count(), 1);
  // 반복을 골라도 반복 안내는 저장된 반복 일정에만 나온다
  await select(create, '반복').selectOption({ label: '매주' });
  assert.equal(await text(create, ALL_REPEAT).count() + await text(create, FIRST_DATE).count(), 0);
  await select(create, '반복').selectOption({ label: '반복 없음' });
  await fill(create, { 제목: '제안서 작성', 시작일: '2027-01-12', '시작 시간': '10:00', 종료일: '2027-01-14', '종료 시간': '18:00' });
  await select(create, '카테고리').selectOption({ label: '업무' });
  const posts = watch(page, 'POST');
  await button(create, '저장').click();
  await closed(create);
  assert.equal(posts.length, 1);
  const [, added] = await saved(user);
  assert.deepEqual(
    [added.title, added.start_date, added.start_time, added.end_date, added.end_time, added.category_id, added.recurrence],
    ['제안서 작성', '2027-01-12', '10:00:00', '2027-01-14', '18:00:00', user.work, 'none'],
  );
  await row(page, added.id).waitFor();
  assert.equal((await rowText(page, added.id))[0], '01-12(화) 10:00 ~ 01-14(목) 18:00');
  await kept();

  await openRow(page, added.id);
  const edit = dialogOf(page, '일정 수정');
  await input(edit, '제목').fill('제안서 수정');
  await fill(edit, { '시작 시간': '', '종료 시간': '' }); // 종일 일정이 된다
  await button(edit, '저장').click();
  await closed(edit);
  await text(row(page, added.id), '제안서 수정').waitFor();
  assert.equal((await rowText(page, added.id))[0], '01-12(화) ~ 01-14(목)');
  assert.equal((await saved(user))[1].start_time, null);
  await kept();

  await openRow(page, added.id);
  await button(edit, '삭제').click();
  const confirm = dialogOf(page, "'제안서 수정'을 삭제할까요?");
  await text(confirm, '삭제한 일정은 되돌릴 수 없습니다.').waitFor();
  const deletes = watch(page, 'DELETE');
  await button(confirm, '취소').click();
  await closed(confirm);
  assert.equal(await edit.isVisible(), true);
  assert.equal((await saved(user)).length, 2);
  await button(edit, '삭제').click();
  await button(confirm, '삭제').click();
  await closed(edit);
  await row(page, added.id).waitFor({ state: 'detached' });
  assert.equal(deletes.length, 1);
  assert.deepEqual((await saved(user)).map((s) => s.id), [other]);
  await kept();
});

scenario('FR-05 BR-16 내 일정은 저장된 값, 상태, 완료 버튼, 삭제·닫기·저장이 있다', async (open) => {
  const user = await makeUser();
  const id = await add(user, '견적서 검토', '2027-01-06', '2027-01-07');
  const page = await open(user);
  await openRow(page, id);
  const dialog = dialogOf(page, '일정 수정');
  await input(dialog, '제목').waitFor();
  assert.deepEqual(await values(dialog), {
    title: '견적서 검토', startDate: '2027-01-06', startTime: '', endDate: '2027-01-07', endTime: '', category: '업무', recurrence: '반복 없음',
  });
  const completion = dialog.locator('[data-completion]');
  await text(completion, '상태').waitFor();
  await text(completion, '지연').waitFor();
  assert.deepEqual(await buttons(dialog), ['완료로 표시', '삭제', '닫기', '저장']);
  assert.equal(await text(dialog, ALL_REPEAT).count() + await text(dialog, FIRST_DATE).count(), 0);
  assert.equal(await text(dialog, ALL_DAY).count(), 1);
  await input(dialog, '제목').fill('버릴 제목');
  await button(dialog, '닫기').click();
  await closed(dialog);
  assert.equal((await saved(user))[0].title, '견적서 검토');
});

scenario('FR-15 BR-07 목록에서 연 내 반복 일정에는 완료 버튼 없이 안내와 첫 회차의 날짜가 있다', async (open) => {
  const user = await makeUser();
  const id = await weekly(user);
  const page = await open(user);
  // 첫 회차가 지난 기간을 조회해도 입력 칸은 첫 회차의 날짜이다
  await input(page, '기간 시작일').fill('2027-01-11');
  await input(page, '기간 종료일').fill('2027-01-31');
  await text(row(page, id), '01-11(월) 09:00~10:00').waitFor();
  await openRow(page, id);
  const dialog = dialogOf(page, '일정 수정');
  await text(dialog.locator('[data-completion]'), '완료는 캘린더에서 회차별로 표시합니다.').waitFor();
  assert.deepEqual(await values(dialog), {
    title: '주간 보고', startDate: '2027-01-04', startTime: '09:00', endDate: '2027-01-04', endTime: '10:00', category: '업무', recurrence: '매주',
  });
  assert.deepEqual(await buttons(dialog), ['삭제', '닫기', '저장']);
  assert.equal(await text(dialog, ALL_REPEAT).count(), 1);
  assert.equal(await text(dialog, FIRST_DATE).count(), 1);
  assert.equal(await text(dialog, ALL_DAY).count(), 1);

  await button(dialog, '삭제').click();
  const confirm = dialogOf(page, "'주간 보고'를 삭제할까요?");
  await text(confirm, '완료한 회차를 포함해 모든 회차가 삭제되며 되돌릴 수 없습니다.').waitFor();
  await button(confirm, '삭제').click();
  await closed(dialog);
  await row(page, id).waitFor({ state: 'detached' });
  assert.deepEqual(await saved(user), []);
});

scenario('BR-20 공유받은 일정은 보기만 하고, 반복 일정은 목록의 날짜와 상태를 보인다', async (open) => {
  const jimin = await makeUser('지민');
  const seojun = await makeUser('서준');
  await share(jimin, seojun);
  const single = await add(jimin, '제안서 작성', '2027-01-05', '2027-01-07', { startTime: '10:00', endTime: '18:00' });
  const repeat = await weekly(jimin);
  await stack.call(jimin.token, 'PUT', `/api/schedules/${repeat}/completions/0`);
  const page = await open(seojun);
  await input(page, '기간 시작일').fill('2027-01-07');
  await input(page, '기간 종료일').fill('2027-01-31');
  await text(row(page, repeat), '01-11(월) 09:00~10:00').waitFor();
  const dialog = dialogOf(page, '일정 보기');
  const view = async (id, title, expected) => {
    await openRow(page, id);
    await text(dialog, READ_ONLY).waitFor();
    assert.equal(await text(dialog, title).count(), 1);
    assert.deepEqual((await dialog.locator('dd').allTextContents()).map((s) => s.trim()), expected);
    assert.deepEqual(await buttons(dialog), ['닫기']);
    assert.equal(await dialog.locator('input, select, textarea').count(), 0);
    assert.equal(await dialog.locator('[data-completion]').count(), 0);
    await button(dialog, '닫기').click();
    await closed(dialog);
  };
  await view(single, '제안서 작성', ['지민', '01-05(화) 10:00 ~ 01-07(목) 18:00', '업무', '반복 없음', '지연']);
  await view(repeat, '주간 보고', ['지민', '01-11(월) 09:00~10:00', '업무', '매주', '미완료']);
});

scenario('FR-04 오류 문구가 해당 칸 아래에 나오고 입력은 남으며 저장되지 않는다', async (open) => {
  const user = await makeUser();
  const page = await open(user);
  await button(page, '일정 등록').click();
  const dialog = dialogOf(page, '일정 등록');
  const base = { 제목: '회의', 시작일: '2027-01-12', '시작 시간': '', 종료일: '2027-01-12', '종료 시간': '' };
  const cases = [
    [{ 제목: '' }, '제목', '제목을 1~100자로 입력하세요.'],
    [{ 제목: '가'.repeat(101) }, '제목', '제목을 1~100자로 입력하세요.'],
    [{ 시작일: '', 종료일: '' }, '시작일', '시작일과 종료일을 고르세요.'],
    [{ 종료일: '' }, '종료일', '시작일과 종료일을 고르세요.'],
    [{ '시작 시간': '10:00' }, '종료일', '시작 시간과 종료 시간을 모두 입력하거나 모두 비우세요.'],
    [{ '종료 시간': '10:00' }, '시작일', '시작 시간과 종료 시간을 모두 입력하거나 모두 비우세요.'],
    [{ 종료일: '2027-01-11' }, '종료일', '종료가 시작보다 빠릅니다. 종료 날짜나 시간을 고치세요.'],
    [{ '시작 시간': '10:00', '종료 시간': '09:00' }, '종료일', '종료가 시작보다 빠릅니다. 종료 날짜나 시간을 고치세요.'],
    [{ 시작일: '1899-12-31' }, '시작일', RANGE],
    [{ 종료일: '2101-01-01' }, '종료일', RANGE],
    [{ 종료일: '2029-01-13' }, '종료일', '반복 일정의 기간은 2년까지입니다. 종료일을 앞당기세요.', '매일'], // 732일
  ];
  for (const [change, label, message, recurrence = '반복 없음'] of cases) {
    const fields = { ...base, ...change };
    await fill(dialog, fields);
    await select(dialog, '반복').selectOption({ label: recurrence });
    const answered = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/api/schedules'));
    await button(dialog, '저장').click();
    assert.equal((await answered).status(), 400, message);
    const error = fieldError(page, label);
    await error.filter({ hasText: message }).waitFor();
    assert.equal((await error.textContent()).trim(), message);
    assert.equal(await dialog.locator('.fieldError').count(), 1, message);
    for (const [name, value] of Object.entries(fields)) assert.equal(await input(dialog, name).inputValue(), value, `${message} ${name}`);
  }
  assert.deepEqual(await saved(user), []);
});

scenario('FR-04 다른 곳에서 지운 카테고리를 고르면 [저장] 위에 문구가 나오고 저장되지 않는다', async (open) => {
  const user = await makeUser();
  const page = await open(user);
  await button(page, '일정 등록').click();
  const dialog = dialogOf(page, '일정 등록');
  await input(dialog, '제목').fill('회의');
  await select(dialog, '카테고리').selectOption({ label: '업무' });
  await stack.call(user.token, 'DELETE', `/api/categories/${user.work}`);
  await button(dialog, '저장').click();
  const error = dialog.locator('.actionError');
  await error.waitFor();
  assert.equal((await error.textContent()).trim(), '카테고리를 찾을 수 없습니다. 이미 삭제되었을 수 있습니다.');
  assert.equal(await input(dialog, '제목').inputValue(), '회의');
  assert.deepEqual(await saved(user), []);
});

scenario('FR-04 저장 중에는 [저장]이 비활성이라 한 번만 보내고, 실패하면 입력이 남는다', async (open) => {
  const user = await makeUser();
  const page = await open(user);
  await button(page, '일정 등록').click();
  const dialog = dialogOf(page, '일정 등록');
  await input(dialog, '제목').fill('회의');

  const schedules = (url) => url.pathname === '/api/schedules';
  await page.route(schedules, (route) => (route.request().method() === 'POST' ? route.abort() : route.fallback()));
  await button(dialog, '저장').click();
  const error = dialog.locator('.actionError');
  await error.waitFor();
  assert.equal((await error.textContent()).trim(), FAILED);
  assert.equal(await error.getAttribute('role'), 'alert');
  assert.equal(await input(dialog, '제목').inputValue(), '회의');
  await page.unroute(schedules);

  const release = await hold(page, 'POST');
  const posts = watch(page, 'POST');
  await button(dialog, '저장').click();
  await dialog.locator('button:disabled', { hasText: '저장' }).waitFor();
  await input(dialog, '제목').press('Enter');
  await button(dialog, '저장').evaluate((b) => b.click());
  // 처리 중에 닫아도 요청은 끝까지 가고 목록에 반영된다
  await page.keyboard.press('Escape');
  await closed(dialog);
  release();
  await page.locator('tr[data-schedule]').waitFor();
  assert.equal(posts.length, 1);
  assert.deepEqual((await saved(user)).map((s) => s.title), ['회의']);
});

scenario('FR-13 BR-07 주기를 바꾸면 확인을 묻고, 취소하면 저장하지 않으며, 확인하면 함께 저장한다', async (open) => {
  const user = await makeUser();
  const id = await weekly(user, '정기 보고');
  await stack.call(user.token, 'PUT', `/api/schedules/${id}/completions/0`);
  const before = await saved(user);
  const page = await open(user);
  await openRow(page, id);
  const dialog = dialogOf(page, '일정 수정');
  await input(dialog, '제목').fill('월간 보고');
  await select(dialog, '반복').selectOption({ label: '매월' });
  const puts = watch(page, 'PUT');
  const confirm = dialogOf(page, '반복 주기를 바꿀까요?');
  const stillEditing = async () => {
    await closed(confirm);
    assert.equal(await dialog.isVisible(), true);
    assert.equal(await input(dialog, '제목').inputValue(), '월간 보고');
    assert.equal(await chosen(dialog, '반복'), '매월');
  };

  await button(dialog, '저장').click();
  // 문구의 제목은 입력 중인 값이 아니라 저장된 제목이다
  await text(confirm, "'정기 보고'의 완료 기록이 모두 초기화되며 되돌릴 수 없습니다.").waitFor();
  assert.deepEqual(await buttons(confirm), ['취소', '주기 변경']);
  await button(confirm, '취소').click();
  await stillEditing();

  await button(dialog, '저장').click();
  await confirm.waitFor();
  await page.keyboard.press('Escape'); // 맨 위의 W-08만 닫힌다
  await stillEditing();
  assert.equal(puts.length, 0);
  assert.deepEqual(await saved(user), before);

  await button(dialog, '저장').click();
  await button(confirm, '주기 변경').click();
  await closed(confirm);
  await closed(dialog);
  await text(row(page, id), '월간 보고 (매월)').waitFor();
  assert.equal(puts.length, 1);
  assert.equal(puts[0].postDataJSON().confirmRecurrenceChange, true);
  const [after] = await saved(user);
  assert.deepEqual([after.title, after.recurrence, after.done], ['월간 보고', 'monthly', []]);
});

scenario('BR-07 완료 기록이 없어도 주기 변경을 확인하고, 주기가 같으면 확인 값을 보내지 않는다', async (open) => {
  const user = await makeUser();
  const id = await add(user, '회의', '2027-01-12');
  const page = await open(user);
  const dialog = dialogOf(page, '일정 수정');
  const puts = watch(page, 'PUT');

  await openRow(page, id);
  await input(dialog, '제목').fill('회의 2');
  await button(dialog, '저장').click();
  await closed(dialog);
  await text(row(page, id), '회의 2').waitFor();
  assert.ok(!puts[0].postDataJSON().confirmRecurrenceChange);

  await openRow(page, id);
  await select(dialog, '반복').selectOption({ label: '매일' });
  await button(dialog, '저장').click();
  const confirm = dialogOf(page, '반복 주기를 바꿀까요?');
  await text(confirm, "'회의 2'의 완료 기록이 모두 초기화되며 되돌릴 수 없습니다.").waitFor();
  assert.equal(puts.length, 1);
  await button(confirm, '주기 변경').click();
  await closed(dialog);
  await text(row(page, id), '회의 2 (매일)').waitFor();
  assert.equal((await saved(user))[0].recurrence, 'daily');
});

scenario('BR-07 다른 탭에서 주기를 바꾼 일정을 옛 화면에서 저장하면 409 문구가 나오고 바뀌지 않는다', async (open) => {
  const user = await makeUser();
  const id = await weekly(user);
  const page = await open(user);
  await openRow(page, id);
  const dialog = dialogOf(page, '일정 수정');
  await input(dialog, '제목').fill('옛 화면의 제목');

  await stack.call(user.token, 'PUT', `/api/schedules/${id}`, {
    title: '주간 보고', startDate: '2027-01-04', endDate: '2027-01-04', startTime: '09:00', endTime: '10:00',
    categoryId: user.work, recurrence: 'monthly', confirmRecurrenceChange: true,
  });
  await stack.call(user.token, 'PUT', `/api/schedules/${id}/completions/0`);
  const before = await saved(user);

  const answered = page.waitForResponse((r) => r.request().method() === 'PUT');
  await button(dialog, '저장').click();
  const response = await answered;
  assert.equal(response.status(), 409);
  assert.ok(!response.request().postDataJSON().confirmRecurrenceChange);
  const error = dialog.locator('.actionError');
  await error.waitFor();
  assert.equal((await error.textContent()).trim(), CHANGED);
  assert.equal(await dialogOf(page, '반복 주기를 바꿀까요?').count(), 0);
  assert.equal(await input(dialog, '제목').inputValue(), '옛 화면의 제목');
  assert.equal(await chosen(dialog, '반복'), '매주');
  assert.deepEqual(await saved(user), before);
});

scenario('FR-05 완료 버튼은 바로 반영되고 대화상자와 입력은 그대로이며, 바깥을 눌러도 닫히지 않는다', async (open) => {
  const user = await makeUser();
  const id = await add(user, '견적서 검토', '2027-01-06', '2027-01-07');
  const page = await open(user);
  await openRow(page, id);
  const dialog = dialogOf(page, '일정 수정');
  const completion = dialog.locator('[data-completion]');
  await fill(dialog, { 제목: '고치는 중', '시작 시간': '09:00' });

  const release = await hold(page, 'PUT');
  await button(dialog, '완료로 표시').click();
  await completion.locator('button:disabled').waitFor();
  release();
  await button(dialog, '완료 취소').waitFor();
  await text(completion, '완료').waitFor();
  assert.equal(await input(dialog, '제목').inputValue(), '고치는 중');
  assert.equal(await input(dialog, '시작 시간').inputValue(), '09:00');
  await row(page, id).locator('[data-status="done"]').waitFor(); // 뒤의 목록도 새로 조회한다
  let [now] = await saved(user);
  assert.deepEqual([now.title, now.start_time, now.done], ['견적서 검토', null, [0]]);

  await button(dialog, '완료 취소').click();
  await button(dialog, '완료로 표시').waitFor();
  await text(completion, '지연').waitFor();
  assert.equal(await input(dialog, '제목').inputValue(), '고치는 중');
  await row(page, id).locator('[data-status="overdue"]').waitFor();

  await page.mouse.click(5, 5);
  // 뒤이은 동작이 끝난 뒤에도 열려 있어야 한다
  await button(dialog, '완료로 표시').click();
  await button(dialog, '완료 취소').waitFor();
  assert.equal(await dialog.isVisible(), true);
  assert.equal(await input(dialog, '제목').inputValue(), '고치는 중');

  await page.keyboard.press('Escape');
  await closed(dialog);
  [now] = await saved(user);
  assert.deepEqual([now.title, now.done], ['견적서 검토', [0]]);
});

scenario('FR-11 삭제되었거나 공유가 끝난 일정을 열면 문구와 [닫기]만 나오고, 닫으면 목록에서 사라진다', async (open) => {
  const jimin = await makeUser('지민');
  const seojun = await makeUser('서준');
  await share(jimin, seojun);
  const shared = await add(jimin, '지민의 일', '2027-01-12');
  const mine = await add(seojun, '지울 일', '2027-01-13');
  const page = await open(seojun);
  await row(page, shared).waitFor();
  await row(page, mine).waitFor();
  const dialog = page.getByRole('dialog');
  const gone = async (id) => {
    await openRow(page, id);
    await text(dialog, NOT_FOUND).waitFor();
    assert.deepEqual(await buttons(dialog), ['닫기']);
    assert.equal(await dialog.locator('input, select, dd').count(), 0);
    await button(dialog, '닫기').click();
    await closed(dialog);
    await row(page, id).waitFor({ state: 'detached' });
  };
  await stack.call(seojun.token, 'DELETE', `/api/schedules/${mine}`);
  await gone(mine);
  const { owners } = await stack.call(seojun.token, 'GET', '/api/shares');
  await stack.call(seojun.token, 'DELETE', `/api/shares/owners/${owners[0].userId}`);
  await gone(shared);
});

scenario('FR-04 삭제가 실패하면 확인 대화상자에 문구가 나오고 일정이 남는다', async (open) => {
  const user = await makeUser();
  const id = await add(user, '회의', '2027-01-12');
  const page = await open(user);
  await openRow(page, id);
  const dialog = dialogOf(page, '일정 수정');
  await button(dialog, '삭제').click();
  const confirm = dialogOf(page, "'회의'를 삭제할까요?");
  await page.route((url) => url.pathname === `/api/schedules/${id}`, (route) => (route.request().method() === 'DELETE' ? route.abort() : route.fallback()));
  await button(confirm, '삭제').click();
  const error = confirm.locator('.actionError');
  await error.waitFor();
  assert.equal((await error.textContent()).trim(), FAILED);
  assert.equal(await confirm.isVisible(), true);
  assert.equal((await saved(user)).length, 1);
  await button(confirm, '취소').click();
  await closed(confirm);
  assert.equal(await dialog.isVisible(), true);
});

scenario('BR-07 다른 탭에서 주기를 바꾼 뒤 완료 버튼으로 다시 조회해도, 저장은 열었을 때의 주기로 판단해 409이다', async (open) => {
  const user = await makeUser();
  const id = await add(user, '회의', '2027-01-12');
  const page = await open(user);
  await openRow(page, id);
  const dialog = dialogOf(page, '일정 수정');
  await input(dialog, '제목').fill('옛 화면의 제목');

  await stack.call(user.token, 'PUT', `/api/schedules/${id}`, {
    title: '회의', startDate: '2027-01-12', endDate: '2027-01-12', categoryId: user.work, recurrence: 'weekly', confirmRecurrenceChange: true,
  });
  await button(dialog, '완료로 표시').click(); // 다시 조회한 값의 주기는 '매주'이다
  await text(dialog.locator('[data-completion]'), '완료는 캘린더에서 회차별로 표시합니다.').waitFor(); // 다시 조회가 끝났다
  const before = await saved(user);

  const answered = page.waitForResponse((r) => r.request().method() === 'PUT' && r.url().endsWith(`/api/schedules/${id}`));
  await button(dialog, '저장').click();
  const error = dialog.locator('.actionError');
  await error.or(dialogOf(page, '반복 주기를 바꿀까요?')).first().waitFor();
  assert.equal(await dialogOf(page, '반복 주기를 바꿀까요?').count(), 0);
  const response = await answered;
  assert.equal(response.status(), 409);
  assert.ok(!response.request().postDataJSON().confirmRecurrenceChange);
  assert.equal((await error.textContent()).trim(), CHANGED);
  assert.deepEqual(await saved(user), before);
});
