// 계획 7절의 공통 조건: 360x640과 1280x800에서 가로 넘침이 없고 공통 상태(W 2.2, 2.3)가 같다.
// E2E_SHOTS=폴더 를 주면 화면마다 스크린샷을 저장한다.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { PASSWORD, startStack, WEB } from './kit.mjs';

const SIZES = [{ width: 360, height: 640 }, { width: 1280, height: 800 }];
const LOADING = '불러오는 중입니다.';
const LOAD_ERROR = '불러오지 못했습니다. 연결을 확인하고 다시 시도하세요.';
const TITLE = '긴'.repeat(100);
let stack;
let me;
let ids;

const long = (head) => (head + '가'.repeat(20)).slice(0, 20);
const email = () => `${'a'.repeat(50)}${randomBytes(5).toString('hex')}@example.com`;
async function person(name = long('이름')) {
  const user = await stack.signUp(name, email());
  [{ id: user.base }] = await stack.call(user.token, 'GET', '/api/categories');
  return user;
}
const add = (user, title, extra = {}) =>
  stack.call(user.token, 'POST', '/api/schedules', { title, startDate: '2027-01-08', endDate: '2027-01-08', recurrence: 'none', categoryId: user.base, ...extra });
const ask = (from, to, reason) => stack.call(from.token, 'POST', '/api/share-requests', { email: to.email, reason });
async function approve(owner, from) {
  const request = (await stack.call(owner.token, 'GET', '/api/shares')).receivedRequests.find((r) => r.subscriber.email === from.email);
  await stack.call(owner.token, 'POST', `/api/share-requests/${request.id}/approve`, { categoryIds: [owner.base] });
}

before(async () => {
  stack = await startStack();
  me = await person();
  const [owner, waiting, target] = [await person(), await person(), await person()];
  await stack.sql('UPDATE users SET is_admin = true WHERE email = $1', [me.email]);
  const category = await stack.call(me.token, 'POST', '/api/categories', { name: long('분류') });
  const single = await add(me, TITLE, { categoryId: category.id });
  const weekly = await add(me, `반${TITLE.slice(1)}`, { startTime: '09:00', endTime: '10:00', recurrence: 'weekly' });
  for (let i = 0; i < 3; i += 1) await add(me, `겹침 ${i} ${TITLE.slice(10)}`, { startTime: '09:00', endTime: '10:00' });
  const shared = await add(owner, `공${TITLE.slice(1)}`);
  await ask(me, owner, '가'.repeat(200));
  await approve(owner, me);
  await ask(owner, me, '나'.repeat(200));
  await approve(me, owner);
  await ask(waiting, me, '다'.repeat(200));
  await ask(me, target, '라'.repeat(200));
  ids = { single: single.id, weekly: weekly.id, shared: shared.id };
});
after(() => stack?.close());

async function open(size, path, user = me) {
  const page = await stack.openPage(size);
  page.setDefaultTimeout(10_000);
  if (user) await stack.logIn(page, user, path);
  else await page.goto(WEB + path);
  return page;
}
const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const field = (scope, name) => scope.getByLabel(name, { exact: true });
const region = (page, name) => page.getByRole('region', { name, exact: true });
const see = (scope, value) => scope.getByText(value, { exact: true }).first().waitFor();
const dialog = (page, name) => page.getByRole('dialog', { name, exact: typeof name === 'string' });
const listButton = (page, id) => page.locator(`tr[data-schedule="${id}"]`).getByRole('button');

async function noOverflow(page, name) {
  const bad = await page.evaluate(() => {
    const root = document.documentElement;
    const found = root.scrollWidth > root.clientWidth ? [`페이지 ${root.scrollWidth} > ${root.clientWidth}`] : [];
    for (const box of document.querySelectorAll('dialog[open]')) if (box.scrollWidth > box.clientWidth) found.push(`대화상자 ${box.scrollWidth} > ${box.clientWidth}`);
    for (const el of document.querySelectorAll('button, input, select, textarea, a')) {
      const r = el.getBoundingClientRect();
      if (r.width && (r.left < -0.5 || r.right > root.clientWidth + 0.5)) found.push(`${el.tagName} '${el.textContent.slice(0, 20)}' ${r.left}..${r.right}`);
    }
    return found;
  });
  const file = `${name}-${page.viewportSize().width}`;
  if (process.env.E2E_SHOTS) {
    mkdirSync(process.env.E2E_SHOTS, { recursive: true });
    await page.screenshot({ path: join(process.env.E2E_SHOTS, `${file}.png`), fullPage: true });
  }
  assert.deepEqual(bad, [], file);
}

// pathname과 method가 같은 요청을 붙잡는다
async function hold(page, pathname, method = 'GET') {
  const held = [];
  let arrived;
  const first = new Promise((resolve) => { arrived = resolve; });
  const matches = (url) => url.pathname === pathname;
  await page.route(matches, (route) => {
    if (route.request().method() !== method) return route.fallback();
    held.push(route);
    arrived();
  });
  const wait = () => Promise.race([first, new Promise((_, reject) => setTimeout(() => reject(new Error(`${method} ${pathname} 요청이 나가지 않았다`)), 10_000).unref())]);
  return {
    held,
    wait,
    async release() {
      for (const route of held) await route.continue();
      await page.unroute(matches);
    },
  };
}

const listed = (page) => page.locator('tr[data-schedule]').first().waitFor();
const SCREENS = [
  ['FR-08', 'calendar', '/', '/api/calendar', (page) => page.locator('[data-view="month"] [data-occurrence]').first().waitFor()],
  ['FR-06', 'list', '/list', '/api/schedules', listed],
  ['FR-07', 'list-filters', '/list', '/api/filters', listed],
  ['FR-12', 'share', '/share', '/api/shares', (page) => region(page, '받은 요청').getByRole('listitem').first().waitFor()],
  ['FR-02', 'my', '/my', '/api/categories', (page) => region(page, '카테고리').getByRole('listitem').first().waitFor()],
  ['FR-19', 'admin', '/admin', '/api/admin/stats', (page) => page.getByRole('table').waitFor()],
];

for (const [fr, name, path, api, ready] of SCREENS) {
  test(`${fr} ${name}: 긴 제목과 이름에도 두 폭에서 가로로 넘치지 않는다`, async () => {
    for (const size of SIZES) {
      const page = await open(size, path);
      await ready(page);
      await noOverflow(page, name);
      const nameShown = page.locator('header').getByText(me.displayName, { exact: true });
      assert.equal(await nameShown.isVisible(), size.width >= 1024, `${size.width}px의 머리띠 표시 이름`);
      assert.deepEqual(page.problems, []);
    }
  });

  test(`${fr} ${name}: 불러오는 중, 조회 오류와 다시 시도`, async () => {
    for (const size of SIZES) {
      const page = await open(size, path);
      await ready(page);
      const slow = await hold(page, api);
      await page.reload();
      await slow.wait();
      await see(page, LOADING);
      await page.getByRole('navigation').getByRole('link', { name: '마이페이지', exact: true }).waitFor();
      await noOverflow(page, `${name}-loading`);
      await slow.release();
      await ready(page);
      const matches = (url) => url.pathname === api;
      await page.route(matches, (route) => route.abort());
      await page.reload();
      await see(page, LOAD_ERROR);
      await noOverflow(page, `${name}-error`);
      await page.unroute(matches);
      await button(page, '다시 시도').click();
      await ready(page);
      assert.equal(await page.getByText(LOAD_ERROR, { exact: true }).count(), 0);
      assert.deepEqual(page.problems, []);
    }
  });
}

test('FR-01 로그인과 회원가입이 두 폭에서 넘치지 않는다', async () => {
  for (const size of SIZES) {
    const page = await open(size, '/', null);
    await button(page, '로그인').waitFor();
    await field(page, '이메일').fill(me.email);
    await noOverflow(page, 'login');
    await button(page, '회원가입').click();
    await button(page, '가입').waitFor();
    await noOverflow(page, 'signup');
    assert.deepEqual(page.problems, []);
  }
});

test('FR-16 주·일 캘린더와 좁은 화면의 날짜 목록이 넘치지 않고, 필터는 좁은 화면에서 펼친다', async () => {
  for (const size of SIZES) {
    const narrow = size.width < 1024;
    const page = await open(size, '/');
    await page.locator('[data-view="month"] [data-occurrence]').first().waitFor();
    const toggle = page.getByRole('button', { name: /^필터( \(적용 중\))?$/ });
    const manage = page.getByRole('link', { name: '카테고리 관리', exact: true });
    if (narrow) {
      assert.equal(await manage.isVisible(), false);
      await toggle.click();
      assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
      await manage.waitFor();
      await noOverflow(page, 'calendar-filter');
      await toggle.click();
      await manage.waitFor({ state: 'hidden' });
      await page.locator('[data-day-list="2027-01-08"] [data-occurrence]').first().waitFor();
    } else {
      assert.equal(await toggle.isVisible(), false);
      await manage.waitFor();
    }
    for (const [unit, view] of [['주', 'week'], ['일', 'day']]) {
      await button(page, unit).click();
      await page.locator(`[data-view="${view}"] [data-occurrence]`).first().waitFor();
      await noOverflow(page, view);
    }
    assert.deepEqual(page.problems, []);
  }
});

test('FR-04 일정 대화상자 세 모양과 삭제 확인이 두 폭에서 넘치지 않는다', async () => {
  for (const size of SIZES) {
    const page = await open(size, '/list');
    const shape = async (name, file) => {
      const box = dialog(page, name);
      await box.getByRole('button', { name: '닫기', exact: true }).waitFor();
      await noOverflow(page, file);
      const rect = await box.boundingBox();
      if (size.width < 1024) assert.deepEqual([rect.x, rect.y, rect.width, rect.height].map(Math.round), [0, 0, size.width, size.height], `${name}은 화면 전체`);
      else assert.ok(Math.abs(rect.x + rect.width / 2 - size.width / 2) <= 10 && rect.width < size.width, `${name}은 가운데`);
      return box;
    };
    const close = async (box) => {
      await button(box, '닫기').click();
      await box.waitFor({ state: 'hidden' });
    };
    await button(page, '일정 등록').click();
    await field(dialog(page, '일정 등록'), '제목').waitFor();
    await close(await shape('일정 등록', 'dialog-new'));
    await listButton(page, ids.shared).click();
    await see(dialog(page, '일정 보기'), '공유받은 일정은 보기만 할 수 있습니다.');
    await close(await shape('일정 보기', 'dialog-shared'));
    await listButton(page, ids.weekly).click();
    await field(dialog(page, '일정 수정'), '제목').waitFor();
    const edit = await shape('일정 수정', 'dialog-edit');
    await button(edit, '삭제').click();
    const confirm = dialog(page, /삭제할까요\?$/);
    await confirm.waitFor();
    await noOverflow(page, 'confirm-schedule');
    await button(confirm, '취소').click();
    await confirm.waitFor({ state: 'hidden' });
    assert.deepEqual(page.problems, []);
  }
});

test('FR-03 카테고리 삭제 확인이 두 폭에서 넘치지 않는다', async () => {
  for (const size of SIZES) {
    const page = await open(size, '/my');
    await button(region(page, '카테고리').getByRole('listitem').filter({ hasText: long('분류') }), '삭제').click();
    const confirm = dialog(page, `'${long('분류')}' 카테고리를 삭제할까요?`);
    await confirm.getByRole('radio').first().waitFor();
    await noOverflow(page, 'confirm-category');
    await button(confirm, '취소').click();
    await confirm.waitFor({ state: 'hidden' });
    assert.deepEqual(page.problems, []);
  }
});

test('FR-13 일정 대화상자의 조회 중, 조회 오류와 다시 시도', async () => {
  const page = await open(SIZES[0], '/list');
  const api = `/api/schedules/${ids.single}`;
  await listed(page);
  const slow = await hold(page, api);
  await listButton(page, ids.single).click();
  const box = dialog(page, '일정 수정');
  await slow.wait();
  await see(box, LOADING);
  await slow.release();
  await field(box, '제목').waitFor();
  await button(box, '닫기').click();
  const matches = (url) => url.pathname === api;
  await page.route(matches, (route) => route.abort());
  await listButton(page, ids.single).click();
  await see(box, LOAD_ERROR);
  await button(box, '닫기').waitFor();
  await page.unroute(matches);
  await button(box, '다시 시도').click();
  await field(box, '제목').waitFor();
  assert.deepEqual(page.problems, []);
});

test('FR-06 FR-08 일정이 없으면 비어 있음을 알린다', async () => {
  const empty = await person('빈손');
  for (const size of SIZES) {
    const page = await open(size, '/list', empty);
    await see(page, '일정이 없습니다. [일정 등록]을 눌러 추가하세요.');
    await noOverflow(page, 'list-empty');
    await page.getByRole('navigation').getByRole('link', { name: '캘린더', exact: true }).click();
    await page.locator('[data-view="month"]').waitFor();
    if (size.width < 1024) await see(page.locator('[data-day-list="2027-01-08"]'), '일정 없음');
    await noOverflow(page, 'calendar-empty');
    assert.deepEqual(page.problems, []);
  }
});

// 처리 중에는 누른 버튼이 비활성이고 요청은 하나만 나간다
async function busy(page, method, pathname, control) {
  const slow = await hold(page, pathname, method);
  const handle = await control.elementHandle({ timeout: 10_000 });
  await control.click();
  await slow.wait();
  await page.waitForFunction((el) => el.disabled, handle, { timeout: 10_000 });
  await handle.evaluate((el) => el.click());
  const answered = page.waitForResponse((r) => r.request().method() === method && new URL(r.url()).pathname === pathname);
  await slow.release();
  await answered;
  assert.equal(slow.held.length, 1, `${method} ${pathname}`);
}

test('FR-01 로그인, 가입, 로그아웃의 처리 중 비활성', async () => {
  const page = await open(SIZES[1], '/', null);
  await button(page, '회원가입').click();
  await field(page, '이메일').fill(email());
  await page.getByLabel(/^표시 이름/).fill('새 사람');
  await field(page, '비밀번호').fill(PASSWORD);
  await field(page, '비밀번호 확인').fill(PASSWORD);
  await busy(page, 'POST', '/api/auth/signup', button(page, '가입'));
  await page.locator('.notice').waitFor();
  await field(page, '비밀번호').fill(PASSWORD);
  await busy(page, 'POST', '/api/auth/login', button(page, '로그인'));
  await busy(page, 'POST', '/api/auth/logout', button(page, '로그아웃'));
  assert.deepEqual(page.problems, []);
});

test('FR-02 FR-20 카테고리 추가, 삭제, 비밀번호 재설정의 처리 중 비활성', async () => {
  const user = await person('처리');
  const page = await open(SIZES[0], '/my', user);
  await field(page, '새 카테고리 이름 (20자까지)').fill('업무');
  await busy(page, 'POST', '/api/categories', button(region(page, '카테고리'), '추가'));
  const added = region(page, '카테고리').getByRole('listitem').filter({ hasText: '업무' });
  await added.waitFor();
  const { id } = (await stack.call(user.token, 'GET', '/api/categories'))[1];
  await button(added, '삭제').click();
  await busy(page, 'DELETE', `/api/categories/${id}`, button(dialog(page, "'업무' 카테고리를 삭제할까요?"), '삭제'));
  const form = region(page, '비밀번호 재설정');
  await field(form, '현재 비밀번호').fill(PASSWORD);
  await field(form, '새 비밀번호').fill('mcalendar2027');
  await field(form, '새 비밀번호 확인').fill('mcalendar2027');
  await busy(page, 'POST', '/api/account/password', button(form, '비밀번호 재설정'));
  assert.deepEqual(page.problems, []);
});

test('FR-09 FR-10 FR-12 공유 요청, 승인, 거절, 중지의 처리 중 비활성', async () => {
  const [owner, one, two, target] = [await person('주인'), await person('하나'), await person('둘'), await person('대상')];
  await ask(one, owner, '승인용');
  await ask(two, owner, '거절용');
  const [first, second] = ['승인용', '거절용'].map((reason) => (list) => list.find((r) => r.reason === reason).id);
  const { receivedRequests } = await stack.call(owner.token, 'GET', '/api/shares');
  const page = await open(SIZES[0], '/share', owner);
  const form = region(page, '공유 요청');
  await field(form, '상대 이메일').fill(target.email);
  await field(form, '이유').fill('이유');
  await busy(page, 'POST', '/api/share-requests', button(form, '요청 보내기'));
  const received = region(page, '받은 요청').getByRole('listitem');
  const approved = received.filter({ hasText: '승인용' });
  await approved.getByRole('checkbox', { name: '기본', exact: true }).check();
  await busy(page, 'POST', `/api/share-requests/${first(receivedRequests)}/approve`, button(approved, '승인'));
  await busy(page, 'POST', `/api/share-requests/${second(receivedRequests)}/reject`, button(received.filter({ hasText: '거절용' }), '거절'));
  const partner = region(page, '내가 공유 중인 상대').getByRole('listitem').filter({ hasText: one.email });
  await button(partner, '공유 중지').click();
  const { userId } = (await stack.call(owner.token, 'GET', '/api/shares')).subscribers[0];
  await busy(page, 'DELETE', `/api/shares/subscribers/${userId}`, button(dialog(page, '하나와의 공유를 중지할까요?'), '공유 중지'));
  assert.deepEqual(page.problems, []);
});

test('FR-04 FR-05 저장, 완료, 삭제의 처리 중 비활성', async () => {
  const user = await person('일정');
  const { id } = await add(user, '할 일');
  const page = await open(SIZES[1], '/list', user);
  const done = page.getByRole('checkbox', { name: '할 일 완료', exact: true });
  await busy(page, 'PUT', `/api/schedules/${id}/completions/0`, done);
  await listButton(page, id).click();
  const box = dialog(page, '일정 수정');
  await busy(page, 'DELETE', `/api/schedules/${id}/completions/0`, button(box, '완료 취소'));
  await button(box, '완료로 표시').waitFor();
  await busy(page, 'PUT', `/api/schedules/${id}`, button(box, '저장'));
  await box.waitFor({ state: 'hidden' });
  await button(page, '일정 등록').click();
  await field(dialog(page, '일정 등록'), '제목').fill('새 일');
  await busy(page, 'POST', '/api/schedules', button(dialog(page, '일정 등록'), '저장'));
  await dialog(page, '일정 등록').waitFor({ state: 'hidden' });
  await listButton(page, id).click();
  await button(box, '삭제').click();
  await busy(page, 'DELETE', `/api/schedules/${id}`, button(dialog(page, "'할 일'을 삭제할까요?"), '삭제'));
  assert.deepEqual(page.problems, []);
});
