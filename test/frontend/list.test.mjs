// 목록 화면 (W-03, FE-05). node test/frontend/run.mjs test/frontend/list.test.mjs
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startStack } from './kit.mjs';

const FAILED = '처리하지 못했습니다. 연결을 확인하고 다시 시도하세요.';
const LOAD_FAILED = '불러오지 못했습니다. 연결을 확인하고 다시 시도하세요.';
const NO_CATEGORY = '선택한 카테고리가 없습니다. 볼 카테고리를 고르세요.';
const NO_STATUS = '선택한 진행 상태가 없습니다. 볼 상태를 고르세요.';
const NONE = '일정이 없습니다. [일정 등록]을 눌러 추가하세요.';
const NO_MATCH = '조건에 맞는 일정이 없습니다. 기간을 넓히거나 필터를 초기화하세요.';

let stack;
before(async () => { stack = await startStack(); });
after(async () => { await stack?.close(); });

// 시험마다 새 context를 열고, 끝나면 콘솔 오류가 없었는지 확인한다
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

const categories = async (user) => Object.fromEntries((await stack.call(user.token, 'GET', '/api/categories')).map((c) => [c.name, c.id]));
const addCategory = async (user, name) => (await stack.call(user.token, 'POST', '/api/categories', { name })).id;
const add = async (user, categoryId, title, startDate, endDate = startDate, extra = {}) =>
  (await stack.call(user.token, 'POST', '/api/schedules', { title, startDate, endDate, categoryId, recurrence: 'none', ...extra })).id;

async function share(owner, viewer, categoryIds) {
  await stack.call(viewer.token, 'POST', '/api/share-requests', { email: owner.email, reason: '일정을 함께 봅니다' });
  const { receivedRequests } = await stack.call(owner.token, 'GET', '/api/shares');
  const request = receivedRequests.find((r) => r.subscriber.email === viewer.email);
  await stack.call(owner.token, 'POST', `/api/share-requests/${request.id}/approve`, { categoryIds });
}

// US-08의 사전 조건. 서준이 보는 다섯 일정
async function us08() {
  const jimin = await stack.signUp('지민');
  const seojun = await stack.signUp('서준');
  const theirs = await addCategory(jimin, '업무');
  const mine = await addCategory(seojun, '업무');
  const basic = (await categories(seojun))['기본'];
  await share(jimin, seojun, [theirs]);
  const weekly = await add(jimin, theirs, '주간 보고', '2027-01-04', '2027-01-04', { startTime: '09:00', endTime: '10:00', recurrence: 'weekly' });
  await stack.call(jimin.token, 'PUT', `/api/schedules/${weekly}/completions/0`);
  const proposal = await add(jimin, theirs, '제안서 작성', '2027-01-05', '2027-01-07', { startTime: '10:00', endTime: '18:00' });
  const estimate = await add(seojun, mine, '견적서 검토', '2027-01-06', '2027-01-07');
  const talk = await add(seojun, mine, '발표 준비', '2027-01-08', '2027-01-11');
  const dentist = await add(seojun, basic, '치과 예약', '2027-01-08', '2027-01-08', { startTime: '15:00', endTime: '16:00' });
  return { jimin, seojun, theirs, mine, basic, weekly, proposal, estimate, talk, dentist, all: [weekly, proposal, estimate, talk, dentist] };
}

const readRows = (page) =>
  page.locator('tr[data-schedule]').evaluateAll((rows) =>
    rows.map((row) => ({
      id: Number(row.dataset.schedule),
      cells: [...row.cells].slice(1).map((cell) => cell.textContent.trim()),
      status: row.querySelector('.statusText')?.dataset.status,
      checkboxes: row.cells[0].querySelectorAll('input[type="checkbox"]').length,
    })),
  );

async function waitRows(page, ids) {
  try {
    await page.waitForFunction(
      (expected) => JSON.stringify([...document.querySelectorAll('tr[data-schedule]')].map((r) => Number(r.dataset.schedule))) === expected,
      JSON.stringify(ids),
    );
  } catch {
    assert.deepEqual((await readRows(page)).map((r) => r.id), ids);
  }
}

// 목록 조회 요청만 모은다
function watchList(page) {
  const urls = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (request.method() === 'GET' && url.pathname === '/api/schedules') urls.push(url);
  });
  return urls;
}

const listPath = (url) => url.pathname === '/api/schedules';
const byName = (scope, role, name) => scope.getByRole(role, { name, exact: true });
const owner = (page, name) => byName(page, 'group', name);
const statusBox = (page, name) => byName(byName(page, 'group', '진행 상태'), 'checkbox', name);
const from = (page) => page.getByLabel('기간 시작일', { exact: true });
const to = (page) => page.getByLabel('기간 종료일', { exact: true });
const periodError = (page) => page.locator('.field', { has: from(page) }).locator('.fieldError');
const sortBy = (page, label) => byName(page, 'combobox', '정렬').selectOption({ label });
const text = (page, value) => page.getByText(value, { exact: true });

async function setPeriod(page, start, end) {
  await from(page).fill(start);
  await to(page).fill(end);
}

scenario('FR-06 BR-12 US-08의 다섯 일정이 1월 조회에서 W-03의 순서, 기간, 상태로 나온다', async (open) => {
  const d = await us08();
  const page = await open(d.seojun);
  await waitRows(page, d.all); // 처음에는 기간이 비어 전체 기간이다
  assert.equal(await from(page).inputValue(), '');
  assert.equal(await to(page).inputValue(), '');
  const requests = watchList(page);
  const answered = page.waitForResponse((r) => r.url().includes('from=2027-01-01') && r.url().includes('to=2027-01-31'));
  await setPeriod(page, '2027-01-01', '2027-01-31');
  await answered;
  await waitRows(page, d.all);
  assert.deepEqual((await readRows(page)).map((r) => [...r.cells, r.status, r.checkboxes]), [
    ['01-04(월) 09:00~10:00', '주간 보고 (매주)', '지민', '업무', '미완료', 'incomplete', 0],
    ['01-05(화) 10:00 ~ 01-07(목) 18:00', '제안서 작성', '지민', '업무', '지연', 'overdue', 0],
    ['01-06(수) ~ 01-07(목)', '견적서 검토', '나', '업무', '지연', 'overdue', 1],
    ['01-08(금) ~ 01-11(월)', '발표 준비', '나', '업무', '진행중', 'inProgress', 1],
    ['01-08(금) 15:00~16:00', '치과 예약', '나', '기본', '미시작', 'notStarted', 1],
  ]);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].searchParams.get('categoryIds'), null);
  assert.equal(requests[0].searchParams.get('statuses'), null);

  // US-08 예외 흐름: 7일부터 조회하면 주간 보고는 11일 회차가 되어 맨 뒤로 간다
  await from(page).fill('2027-01-07');
  await waitRows(page, [d.proposal, d.estimate, d.talk, d.dentist, d.weekly]);
  assert.equal((await readRows(page)).at(-1).cells[0], '01-11(월) 09:00~10:00');
});

scenario('FR-06 올해가 아닌 날짜에는 연도를 적는다', async (open) => {
  const user = await stack.signUp('지민');
  const basic = (await categories(user))['기본'];
  const id = await add(user, basic, '작년 일', '2026-12-30', '2027-01-02');
  const page = await open(user);
  await waitRows(page, [id]);
  assert.equal((await readRows(page))[0].cells[0], '2026-12-30(수) ~ 01-02(토)');
});

scenario('BR-13 소유자를 고르거나 풀면 카테고리가 함께 바뀌고, 이름이 같은 카테고리를 소유자별로 고른다', async (open) => {
  const d = await us08();
  const page = await open(d.seojun);
  await waitRows(page, d.all);
  const requests = watchList(page);
  const me = owner(page, '나');
  const jimin = owner(page, '지민');
  const meAll = byName(me, 'checkbox', '나');
  const basic = byName(me, 'checkbox', '기본');
  const work = byName(me, 'checkbox', '업무');
  for (const box of [meAll, basic, work, byName(jimin, 'checkbox', '지민'), byName(jimin, 'checkbox', '업무')]) assert.equal(await box.isChecked(), true);

  // US-08 4단계: 자신의 '업무'만. 지민의 같은 이름 카테고리는 나오지 않는다
  await basic.uncheck();
  assert.equal(await meAll.evaluate((e) => e.indeterminate), true);
  await byName(jimin, 'checkbox', '지민').uncheck();
  assert.equal(await byName(jimin, 'checkbox', '업무').isChecked(), false);
  await waitRows(page, [d.estimate, d.talk]);
  assert.equal(requests.at(-1).searchParams.get('categoryIds'), String(d.mine));

  // 일부만 고른 소유자를 누르면 모두 고른다
  await meAll.click();
  assert.equal(await basic.isChecked(), true);
  assert.equal(await work.isChecked(), true);
  assert.equal(await meAll.evaluate((e) => e.indeterminate), false);
  await waitRows(page, [d.estimate, d.talk, d.dentist]);

  // 모두 고른 소유자를 누르면 모두 푼다
  await byName(jimin, 'checkbox', '지민').check();
  await meAll.click();
  assert.equal(await basic.isChecked(), false);
  assert.equal(await work.isChecked(), false);
  await waitRows(page, [d.weekly, d.proposal]);
  assert.equal(requests.at(-1).searchParams.get('categoryIds'), String(d.theirs));
  assert.equal(await byName(page, 'link', '카테고리 관리').getAttribute('href'), '/my');
});

scenario('BR-13 카테고리를 모두 풀면 요청을 보내지 않고 W-02의 문구가 나온다', async (open) => {
  const d = await us08();
  const page = await open(d.seojun);
  await waitRows(page, d.all);
  await byName(owner(page, '나'), 'checkbox', '나').uncheck();
  await waitRows(page, [d.weekly, d.proposal]);
  const requests = watchList(page);
  await byName(owner(page, '지민'), 'checkbox', '지민').uncheck();
  await text(page, NO_CATEGORY).waitFor();
  assert.equal(await page.locator('tr[data-schedule]').count(), 0);
  await setPeriod(page, '2027-01-01', '2027-01-31');
  assert.equal(await text(page, NO_CATEGORY).isVisible(), true);

  // 뒤이은 조회가 끝나면, 그 사이에 나간 요청은 이것 하나뿐이어야 한다
  await byName(owner(page, '지민'), 'checkbox', '지민').check();
  await waitRows(page, [d.weekly, d.proposal]);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].searchParams.get('categoryIds'), String(d.theirs));
});

scenario('FR-07 진행 상태 필터가 되고, 모두 풀면 요청 없이 W-03의 문구가 나온다', async (open) => {
  const d = await us08();
  const page = await open(d.seojun);
  await waitRows(page, d.all);
  await setPeriod(page, '2027-01-01', '2027-01-31');
  await waitRows(page, d.all);
  assert.equal(await byName(page, 'group', '진행 상태').getByRole('checkbox').count(), 4);
  const requests = watchList(page);

  // US-08 3단계: 지연만
  for (const name of ['진행중', '미시작', '완료']) await statusBox(page, name).uncheck();
  await waitRows(page, [d.proposal, d.estimate]);
  assert.equal(requests.at(-1).searchParams.get('statuses'), 'overdue');

  const before = requests.length;
  await statusBox(page, '지연').uncheck();
  await text(page, NO_STATUS).waitFor();
  assert.equal(await page.locator('tr[data-schedule]').count(), 0);
  // 카테고리까지 모두 풀면 카테고리의 문구가 먼저이다
  await byName(owner(page, '나'), 'checkbox', '나').uncheck();
  await byName(owner(page, '지민'), 'checkbox', '지민').uncheck();
  await text(page, NO_CATEGORY).waitFor();
  assert.equal(await text(page, NO_STATUS).count(), 0);
  await byName(owner(page, '나'), 'checkbox', '나').check();
  await byName(owner(page, '지민'), 'checkbox', '지민').check();
  await statusBox(page, '진행중').check();
  await waitRows(page, [d.talk]);
  assert.equal(requests.length, before + 1);
});

scenario('FR-07 기간을 하나만 넣거나 끝이 빠르거나 범위를 벗어나면 문구가 나오고 조회하지 않는다', async (open) => {
  const d = await us08();
  const page = await open(d.seojun);
  await waitRows(page, d.all);
  const requests = watchList(page);
  const expectError = async (message) => {
    await periodError(page).filter({ hasText: message }).waitFor();
    assert.equal((await periodError(page).textContent()).trim(), message);
  };

  await from(page).fill('2027-01-07');
  await expectError('기간의 시작일과 종료일을 모두 입력하세요.');
  await waitRows(page, d.all); // 앞의 결과가 남는다
  await from(page).fill('');
  await to(page).fill('2027-01-07');
  await expectError('기간의 시작일과 종료일을 모두 입력하세요.');
  assert.equal(await to(page).inputValue(), '2027-01-07');

  // 두 칸이 모두 비면 전체 기간이다
  await to(page).fill('');
  await periodError(page).waitFor({ state: 'detached' });
  requests.length = 0;

  await from(page).fill('1899-12-31');
  await to(page).fill('2027-01-31');
  await expectError('날짜를 1900년부터 2100년 사이로 고르세요.');
  await to(page).fill('2101-01-01');
  await from(page).fill('2027-01-01');
  await expectError('날짜를 1900년부터 2100년 사이로 고르세요.');
  assert.equal(requests.length, 0);

  await to(page).fill('2027-01-05');
  await periodError(page).waitFor({ state: 'detached' });
  await waitRows(page, [d.weekly, d.proposal]);
  await to(page).fill('2026-12-31');
  await expectError('기간의 종료일을 시작일 이후로 고치세요.');
  await waitRows(page, [d.weekly, d.proposal]);
  assert.equal(await from(page).inputValue(), '2027-01-01');
  assert.equal(await to(page).inputValue(), '2026-12-31');

  await to(page).fill('2027-01-31');
  await waitRows(page, d.all);
  assert.deepEqual(requests.map((u) => `${u.searchParams.get('from')}~${u.searchParams.get('to')}`), ['2027-01-01~2027-01-05', '2027-01-01~2027-01-31']);
});

scenario('FR-18 정렬 네 가지가 되고 [초기화]는 정렬을 두고 필터만 처음으로 돌린다', async (open) => {
  const d = await us08();
  const page = await open(d.seojun);
  await waitRows(page, d.all);
  const select = byName(page, 'combobox', '정렬');
  assert.deepEqual((await select.locator('option').allTextContents()).map((s) => s.trim()), ['시작일시', '사용자', '카테고리', '진행 상태']);
  await setPeriod(page, '2027-01-01', '2027-01-31');

  await sortBy(page, '진행 상태');
  await waitRows(page, [d.proposal, d.estimate, d.talk, d.dentist, d.weekly]);
  await sortBy(page, '사용자');
  await waitRows(page, [d.estimate, d.talk, d.dentist, d.weekly, d.proposal]);
  await sortBy(page, '카테고리');
  await waitRows(page, [d.dentist, d.weekly, d.proposal, d.estimate, d.talk]);
  await sortBy(page, '시작일시');
  await waitRows(page, d.all);

  await sortBy(page, '사용자');
  await byName(owner(page, '지민'), 'checkbox', '지민').uncheck();
  await statusBox(page, '지연').uncheck();
  await waitRows(page, [d.talk, d.dentist]);
  const requests = watchList(page);
  await byName(page, 'button', '초기화').click();
  await waitRows(page, [d.estimate, d.talk, d.dentist, d.weekly, d.proposal]);
  assert.equal(await from(page).inputValue(), '');
  assert.equal(await to(page).inputValue(), '');
  assert.equal(await byName(owner(page, '지민'), 'checkbox', '업무').isChecked(), true);
  assert.equal(await statusBox(page, '지연').isChecked(), true);
  assert.equal(await select.locator('option:checked').textContent(), '사용자');
  assert.deepEqual([...requests.at(-1).searchParams.keys()], ['sort']);
});

scenario('FR-07 360px에서 필터를 펼치고, 필터를 바꾸면 (적용 중)이 붙고 [초기화]로 떨어진다', async (open) => {
  const d = await us08();
  const page = await open(d.seojun, { width: 360, height: 800 });
  await waitRows(page, d.all);
  const plain = byName(page, 'button', '필터');
  const applied = byName(page, 'button', '필터 (적용 중)');
  assert.equal(await plain.getAttribute('aria-expanded'), 'false');
  assert.equal(await from(page).isVisible(), false);
  await plain.click();
  assert.equal(await plain.getAttribute('aria-expanded'), 'true');
  await from(page).waitFor();

  // 정렬은 필터가 아니다
  await sortBy(page, '카테고리');
  await waitRows(page, [d.dentist, d.weekly, d.proposal, d.estimate, d.talk]);
  assert.equal(await plain.count(), 1);

  const reset = async () => {
    await byName(page, 'button', '초기화').click();
    await plain.waitFor();
  };
  await from(page).fill('2027-01-01'); // 한 칸만 채워도 '바꾼' 것이다
  await applied.waitFor();
  await reset();
  await statusBox(page, '완료').uncheck();
  await applied.waitFor();
  await reset();
  await byName(owner(page, '나'), 'checkbox', '기본').uncheck();
  await applied.waitFor();
  await applied.click();
  assert.equal(await applied.getAttribute('aria-expanded'), 'false');
  assert.equal(await from(page).isVisible(), false);

  await page.setViewportSize({ width: 1280, height: 800 });
  await from(page).waitFor();
  assert.equal(await applied.isVisible(), false);
});

scenario('FR-05 완료 칸은 반복하지 않는 내 일정에만 있고, 누르면 상태가 바로 바뀐다', async (open) => {
  const d = await us08();
  await add(d.seojun, d.mine, '내 반복', '2027-01-12', '2027-01-12', { recurrence: 'daily' });
  const page = await open(d.seojun);
  await page.locator(`tr[data-schedule="${d.estimate}"]`).waitFor();
  assert.equal(await page.locator('tr[data-schedule]').count(), 6);
  assert.equal(await page.locator('tr[data-schedule] input[type="checkbox"]').count(), 3);
  const box = byName(page, 'checkbox', '견적서 검토 완료');
  const status = page.locator(`tr[data-schedule="${d.estimate}"] .statusText`);
  const completions = async () => (await stack.sql('SELECT occurrence_index FROM completions WHERE schedule_id = $1', [d.estimate])).length;

  // 처리 중에는 모든 완료 칸이 비활성이다
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const sent = [];
  await page.route((url) => url.pathname.includes('/completions/'), async (route) => {
    sent.push(route.request().method());
    await gate;
    await route.continue();
  });
  await box.click();
  await page.waitForFunction(() => [...document.querySelectorAll('tr[data-schedule] input[type="checkbox"]')].every((e) => e.disabled));
  assert.equal(await box.isChecked(), false); // 서버의 값만 보인다
  release();
  await status.and(page.locator('[data-status="done"]')).waitFor();
  assert.equal(await status.textContent(), '완료');
  assert.equal(await box.isChecked(), true);
  assert.equal(await completions(), 1);

  await box.click();
  await status.and(page.locator('[data-status="overdue"]')).waitFor();
  assert.equal(await box.isChecked(), false);
  assert.equal(await completions(), 0);
  assert.deepEqual(sent, ['PUT', 'DELETE']);
});

scenario('FR-05 완료 표시가 실패하면 값은 그대로이고 문구가 나온다', async (open) => {
  const d = await us08();
  const page = await open(d.seojun);
  await waitRows(page, d.all);
  const completionPath = (url) => url.pathname.includes('/completions/');
  await page.route(completionPath, (route) => route.abort());
  const box = byName(page, 'checkbox', '견적서 검토 완료');
  await box.click();
  const error = page.locator('.actionError');
  await error.waitFor();
  assert.equal((await error.textContent()).trim(), FAILED);
  assert.equal(await error.getAttribute('role'), 'alert');
  assert.equal(await box.isChecked(), false);
  assert.equal(await box.isEnabled(), true);
  assert.equal((await readRows(page))[2].status, 'overdue');

  // 다시 누르면 앞의 문구는 지워지고 처리된다
  await page.unroute(completionPath);
  await box.click();
  await page.locator(`tr[data-schedule="${d.estimate}"] [data-status="done"]`).waitFor();
  assert.equal(await error.count(), 0);
});

scenario('FR-07 필터를 빠르게 바꿔 앞 응답이 늦게 와도 마지막에 고른 결과가 보인다', async (open) => {
  const d = await us08();
  const page = await open(d.seojun);
  await waitRows(page, d.all);
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  await page.route(listPath, async (route) => {
    if (new URL(route.request().url()).searchParams.get('sort') === 'owner') await gate;
    await route.continue();
  });
  const held = page.waitForRequest((r) => r.url().includes('sort=owner'));
  await sortBy(page, '사용자');
  await held;
  await sortBy(page, '카테고리');
  const latest = [d.dentist, d.weekly, d.proposal, d.estimate, d.talk];
  await waitRows(page, latest);
  const late = page.waitForResponse((r) => r.url().includes('sort=owner'));
  release();
  await (await late).finished();
  // 늦은 응답이 화면에 반영될 틈을 준 뒤에 본다
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.deepEqual((await readRows(page)).map((r) => r.id), latest);
});

scenario('FR-06 일정이 없을 때와 조건에 맞는 일정이 없을 때의 문구가 다르다', async (open) => {
  const user = await stack.signUp('지민');
  const page = await open(user);
  await text(page, NONE).waitFor();
  assert.equal(await text(page, NO_MATCH).count(), 0);
  await statusBox(page, '완료').uncheck();
  await text(page, NO_MATCH).waitFor();
  assert.equal(await text(page, NONE).count(), 0);
  await byName(page, 'button', '초기화').click();
  await text(page, NONE).waitFor();
  await setPeriod(page, '2027-01-01', '2027-01-31');
  await text(page, NO_MATCH).waitFor();
});

scenario('FR-06 불러오는 중에는 [일정 등록]이 비활성이고, 조회에 실패하면 [다시 시도]로 다시 조회한다', async (open) => {
  const d = await us08();
  const page = await open(d.seojun);
  await waitRows(page, d.all);
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const filtersPath = (url) => url.pathname === '/api/filters';
  await page.route(filtersPath, async (route) => { await gate; await route.continue(); });
  await page.route(listPath, (route) => route.abort());
  await page.reload();
  await text(page, '불러오는 중입니다.').waitFor();
  assert.equal(await byName(page, 'button', '일정 등록').isDisabled(), true);
  release();
  await text(page, LOAD_FAILED).waitFor();
  assert.equal(await page.locator('tr[data-schedule]').count(), 0);
  await page.unroute(listPath);
  await byName(page, 'button', '다시 시도').click();
  await waitRows(page, d.all);
  assert.equal(await byName(page, 'button', '일정 등록').isEnabled(), true);
});

scenario('FR-10 표시 이름이 같은 소유자는 필터와 목록에서 이메일을 함께 적는다', async (open) => {
  const first = await stack.signUp('지민', 'jimin.a@example.com');
  const second = await stack.signUp('지민', 'jimin.b@example.com');
  const viewer = await stack.signUp('서준');
  const ids = [];
  for (const user of [first, second]) {
    const basic = (await categories(user))['기본'];
    await share(user, viewer, [basic]);
    ids.push(await add(user, basic, `일 ${ids.length + 1}`, `2027-01-1${ids.length}`));
  }
  const page = await open(viewer);
  await waitRows(page, ids);
  const names = ['지민 (jimin.a@example.com)', '지민 (jimin.b@example.com)'];
  assert.deepEqual((await readRows(page)).map((r) => r.cells[2]), names);
  await byName(owner(page, names[0]), 'checkbox', names[0]).uncheck();
  await waitRows(page, [ids[1]]);
});
