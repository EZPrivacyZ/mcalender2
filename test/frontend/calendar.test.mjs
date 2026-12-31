// FE-07, FE-08: 월·주·일 캘린더. 찾는 방법은 data-view, data-date, data-occurrence를 쓴다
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
const add = async (user, title, startDate, { endDate = startDate, startTime = null, endTime = null, category = '기본', recurrence = 'none' } = {}) => {
  const categoryId = await categoryOf(user, category);
  return (await stack.call(user.token, 'POST', '/api/schedules', { title, startDate, endDate, startTime, endTime, categoryId, recurrence })).id;
};
const share = async (subscriber, owner, category) => {
  await stack.call(subscriber.token, 'POST', '/api/share-requests', { email: owner.email, reason: '회의 날짜를 맞추고 싶습니다' });
  const { receivedRequests } = await stack.call(owner.token, 'GET', '/api/shares');
  const request = receivedRequests.find((r) => r.subscriber.email === subscriber.email);
  await stack.call(owner.token, 'POST', `/api/share-requests/${request.id}/approve`, { categoryIds: [await categoryOf(owner, category)] });
};
// US-08의 다섯 일정. 서준이 지민의 '업무'를 공유받는다
async function us08() {
  const jimin = await stack.signUp('지민');
  const seojun = await stack.signUp('서준');
  const ids = {
    weekly: await add(jimin, '주간 보고', '2027-01-04', { startTime: '09:00', endTime: '10:00', category: '업무', recurrence: 'weekly' }),
    proposal: await add(jimin, '제안서 작성', '2027-01-05', { endDate: '2027-01-07', startTime: '10:00', endTime: '18:00', category: '업무' }),
    estimate: await add(seojun, '견적서 검토', '2027-01-06', { endDate: '2027-01-07', category: '업무' }),
    talk: await add(seojun, '발표 준비', '2027-01-08', { endDate: '2027-01-11', category: '업무' }),
    dentist: await add(seojun, '치과 예약', '2027-01-08', { startTime: '15:00', endTime: '16:00' }),
  };
  await stack.call(jimin.token, 'PUT', `/api/schedules/${ids.weekly}/completions/0`);
  await share(seojun, jimin, '업무');
  return { jimin, seojun, ids };
}
// --- /seed

async function open(user, options) {
  const page = await stack.openPage(options);
  page.setDefaultTimeout(10_000);
  await stack.logIn(page, user);
  await page.locator('[data-view]').waitFor();
  return page;
}
const noProblems = (page) => assert.deepEqual(page.problems, []);
const button = (page, name) => page.getByRole('button', { name, exact: true });
const title = (page, name) => page.getByRole('heading', { name, exact: true }).waitFor();
const cell = (page, date) => page.locator(`[data-view] [data-date="${date}"]`);
const bar = (page, id, index = 0) => page.locator(`[data-view] [data-occurrence="${id}-${index}"]`);
const gone = (locator) => locator.first().waitFor({ state: 'detached' });
const clickEmpty = async (page, date) => {
  const { width } = await cell(page, date).boundingBox();
  await cell(page, date).click({ position: { x: width - 8, y: 8 } });
};
const bars = (page, scope = '[data-view]') =>
  page.locator(`${scope} [data-occurrence]`).evaluateAll((elements) =>
    elements.map((e) => ({ key: e.dataset.occurrence, from: e.dataset.from, to: e.dataset.to, status: e.dataset.status, mine: e.dataset.mine, text: e.textContent })),
  );
const byPlace = (a, b) => `${a.from} ${a.key}`.localeCompare(`${b.from} ${b.key}`);
// 막대가 [키, 첫날, 끝날, 글자의 시작, 상태, 내 것]과 정확히 같은지 확인한다
async function assertBars(page, expected) {
  const actual = (await bars(page)).sort(byPlace);
  const wanted = expected.map(([key, from, to, text, status, mine]) => ({ key, from: `2027-${from}`, to: `2027-${to}`, status, mine: String(mine), text })).sort(byPlace);
  assert.deepEqual(actual.map((a, i) => ({ ...a, text: a.text.startsWith(wanted[i]?.text) ? wanted[i].text : a.text })), wanted);
}
const us08Month = ({ weekly, proposal, estimate, talk, dentist }) => [
  [`${weekly}-0`, '01-04', '01-04', 'v지민 주간 보고', 'done', false],
  [`${proposal}-0`, '01-05', '01-07', '!지민 제안서 작성', 'overdue', false],
  [`${estimate}-0`, '01-06', '01-07', '!(업) 견적서 검토', 'overdue', true],
  [`${talk}-0`, '01-08', '01-09', '(업) 발표 준비', 'inProgress', true],
  [`${dentist}-0`, '01-08', '01-08', '(기) 치과 예약', 'notStarted', true],
  [`${talk}-0`, '01-10', '01-11', '(업) 발표 준비', 'inProgress', true],
  [`${weekly}-1`, '01-11', '01-11', '지민 주간 보고', 'notStarted', false],
  [`${weekly}-2`, '01-18', '01-18', '지민 주간 보고', 'notStarted', false],
  [`${weekly}-3`, '01-25', '01-25', '지민 주간 보고', 'notStarted', false],
  [`${weekly}-4`, '02-01', '02-01', '지민 주간 보고', 'notStarted', false],
];
// 막대는 data-from 칸에서 data-to 칸까지 놓이고, 어느 두 막대도 겹치지 않는다
// isSplit: 겹친 시간 일정이 날짜의 폭을 나눠 쓰는 화면. 하루짜리 막대는 칸 안에 있는지만 본다
async function assertLayout(page, { isSplit = false } = {}) {
  const boxes = [];
  for (const element of await page.locator('[data-view] [data-occurrence]').all()) {
    if (!(await element.isVisible())) continue;
    const [from, to] = [await element.getAttribute('data-from'), await element.getAttribute('data-to')];
    const [box, first, last] = [await element.boundingBox(), await cell(page, from).boundingBox(), await cell(page, to).boundingBox()];
    const name = `${from}~${to} ${await element.textContent()}`;
    const isPart = isSplit && from === to;
    assert.ok(box.x >= first.x - 1 && (isPart || box.x < first.x + first.width / 2), `${name}: 첫날 칸에서 시작하지 않는다`);
    assert.ok(box.x + box.width <= last.x + last.width + 1 && (isPart || box.x + box.width > last.x + last.width / 2), `${name}: 끝날 칸에서 끝나지 않는다`);
    assert.ok(box.y >= first.y - 1 && box.y + box.height <= first.y + first.height + 1, `${name}: 날짜의 줄을 벗어난다`);
    boxes.push({ ...box, name });
  }
  for (const [i, a] of boxes.entries()) {
    for (const b of boxes.slice(i + 1)) {
      const overlaps = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > 0.5 && Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > 0.5;
      assert.ok(!overlaps, `겹친다: ${a.name} / ${b.name}`);
    }
  }
}
const dates = (page) => page.locator('[data-view] [data-date]').evaluateAll((e) => e.map((x) => x.dataset.date));

test('FR-08 US-08의 1월은 1280px에서 W-02의 그림과 같은 날짜에 나오고 막대가 겹치지 않는다', async () => {
  const { seojun, ids } = await us08();
  const page = await open(seojun);
  await title(page, '2027년 1월');
  await bar(page, ids.weekly, 4).waitFor();

  const all = await dates(page);
  assert.equal(all.length, 42);
  assert.deepEqual([all[0], all[6], all[7], all.at(-1)], ['2026-12-27', '2027-01-02', '2027-01-03', '2027-02-06']);
  const sunday = await cell(page, '2027-01-03').boundingBox();
  const saturday = await cell(page, '2027-01-09').boundingBox();
  assert.ok(sunday.x < saturday.x && Math.abs(sunday.y - saturday.y) < 1, '한 주는 일요일부터 토요일까지 한 줄이다');
  assert.equal(await cell(page, '2027-01-08').getAttribute('aria-current'), 'date');
  assert.equal(await page.locator('[data-view] [aria-current="date"]').count(), 1);
  assert.equal(await button(page, '월').getAttribute('aria-pressed'), 'true');

  await assertBars(page, us08Month(ids));
  await assertLayout(page);
  assert.equal(await page.locator('[data-more]').count(), 0);
  noProblems(page);
});

test('BR-14 내 일정과 공유받은 일정은 색이 다르다', async () => {
  const { seojun, ids } = await us08();
  const page = await open(seojun);
  await bar(page, ids.dentist).waitFor();
  const color = (locator) => locator.first().evaluate((e) => getComputedStyle(e).backgroundColor);
  const mine = await color(bar(page, ids.dentist));
  const shared = await color(bar(page, ids.proposal));
  assert.notEqual(mine, shared);
  assert.equal(await color(bar(page, ids.talk)), mine);
  assert.equal(await color(bar(page, ids.weekly, 1)), shared);
  noProblems(page);
});

test('FR-08 360px의 월은 첫 글자나 소유자만 보이고 고른 날짜의 일정을 아래에 보인다', async () => {
  const { seojun, ids } = await us08();
  const page = await open(seojun, { width: 360 });
  await bar(page, ids.weekly, 4).waitFor();
  assert.equal((await dates(page)).length, 42);
  const repeat = { [`${ids.proposal}-0`]: ['!지민', 3], [`${ids.estimate}-0`]: ['!(업)', 2] };
  const narrow = us08Month(ids).map(([key, from, to, text, status, mine]) => [key, from, to, text.replace(/ (주간 보고|제안서 작성|견적서 검토|발표 준비|치과 예약)$/, ''), status, mine]);
  await assertBars(page, narrow);
  for (const { key, text } of await bars(page)) {
    assert.doesNotMatch(text, /보고|제안서|견적서|발표|치과/);
    if (repeat[key]) assert.equal(text.split(repeat[key][0]).length - 1, repeat[key][1], text);
  }
  await assertLayout(page);

  const list = (date) => page.locator(`[data-day-list="${date}"]`);
  assert.equal(await cell(page, '2027-01-08').getAttribute('data-selected'), 'true');
  const today = await list('2027-01-08').textContent();
  for (const part of ['01-08(금)', '(업) 발표 준비', '진행중', '01-08(금) ~ 01-11(월)', '(기) 치과 예약', '미시작', '15:00~16:00']) assert.ok(today.includes(part), `${part} 없음: ${today}`);
  assert.deepEqual((await bars(page, '[data-day-list]')).map((b) => b.key), [`${ids.talk}-0`, `${ids.dentist}-0`]);

  // 막대를 눌러도 날짜를 고를 뿐이다. 대화상자가 열렸다면 다음 누르기가 막힌다
  await bar(page, ids.proposal).click({ position: { x: 5, y: 3 } });
  await list('2027-01-05').waitFor();
  assert.equal(await page.getByRole('dialog').count(), 0);
  await clickEmpty(page, '2027-01-12');
  await list('2027-01-12').getByText('일정 없음').waitFor();
  assert.equal(await cell(page, '2027-01-12').getAttribute('data-selected'), 'true');
  assert.equal(await page.getByRole('dialog').count(), 0);
  // 앞 달의 날짜를 눌러도 달이 넘어가지 않는다
  await clickEmpty(page, '2026-12-28');
  await list('2026-12-28').waitFor();
  await title(page, '2027년 1월');

  await button(page, '일정 등록').click();
  const dialog = page.getByRole('dialog', { name: '일정 등록', exact: true });
  assert.equal(await dialog.getByLabel('시작일', { exact: true }).inputValue(), '2026-12-28');
  assert.equal(await dialog.getByLabel('종료일', { exact: true }).inputValue(), '2026-12-28');
  await dialog.getByRole('button', { name: '닫기', exact: true }).click();

  await clickEmpty(page, '2027-01-08');
  await list('2027-01-08').locator(`[data-occurrence="${ids.dentist}-0"]`).click();
  await page.getByRole('dialog', { name: '일정 수정', exact: true }).waitFor();
  noProblems(page);
});

test('BR-11 표시 이름이 같은 소유자는 1280px에서 이메일을 함께 적는다', async () => {
  const me = await stack.signUp('서준');
  const owners = [await stack.signUp('지민'), await stack.signUp('지민')];
  const ids = [];
  for (const [i, owner] of owners.entries()) {
    ids.push(await add(owner, `회의${i}`, `2027-01-1${i + 2}`));
    await share(me, owner, '기본');
  }
  const page = await open(me);
  for (const [i, owner] of owners.entries()) {
    await bar(page, ids[i]).waitFor();
    assert.ok((await bar(page, ids[i]).textContent()).startsWith(`지민 (${owner.email}) 회의${i}`));
    await page.getByRole('group', { name: `지민 (${owner.email})`, exact: true }).waitFor();
  }
  noProblems(page);
});

test('FR-08 하루의 일정은 1280px에서 3건까지 보이고 +N건을 누르면 그 날짜의 일 단위로 간다', async () => {
  const user = await stack.signUp('서준');
  const ids = [];
  for (let i = 1; i <= 5; i++) ids.push(await add(user, `일${i}`, '2027-01-14'));
  await add(user, '일6', '2027-01-15');
  const page = await open(user);
  const more = page.locator('[data-more="2027-01-14"]');
  await more.waitFor();
  assert.equal(await more.textContent(), '+2건');
  assert.equal(await page.locator('[data-more]').count(), 1);
  assert.equal(await page.locator('[data-view] [data-from="2027-01-14"]:visible').count(), 3);
  await assertLayout(page);

  await more.click();
  await page.locator('[data-view="day"]').waitFor();
  await title(page, '2027년 1월 14일(목)');
  await bar(page, ids[4]).waitFor();
  assert.equal(await page.locator('[data-view] [data-occurrence]:visible').count(), 5);
  assert.equal(await button(page, '일').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.getByRole('dialog').count(), 0);
  noProblems(page);
});

test('FR-08 360px에서는 2건까지 보이고 +N건을 누르면 아래 목록에 모두 나온다', async () => {
  const user = await stack.signUp('서준');
  for (let i = 1; i <= 5; i++) await add(user, `일${i}`, '2027-01-14');
  const page = await open(user, { width: 360 });
  const more = page.locator('[data-more="2027-01-14"]');
  await more.waitFor();
  assert.equal(await more.textContent(), '+3건');
  assert.equal(await page.locator('[data-view] [data-from="2027-01-14"]:visible').count(), 2);
  await more.click();
  const list = page.locator('[data-day-list="2027-01-14"]');
  await list.waitFor();
  assert.equal(await list.locator('[data-occurrence]').count(), 5);
  assert.equal(await page.locator('[data-view="month"]').count(), 1);
  assert.equal(await page.getByRole('dialog').count(), 0);
  noProblems(page);
});

test('FR-04 1280px에서 빈 곳을 누르면 그 날짜로 등록하고, 일정 등록은 보던 날짜를 채운다', async () => {
  const user = await stack.signUp('서준');
  const id = await add(user, '치과 예약', '2027-01-08');
  const page = await open(user);
  await bar(page, id).waitFor();
  const dialog = page.getByRole('dialog', { name: '일정 등록', exact: true });
  const filled = async (date) => {
    await dialog.getByLabel('시작일', { exact: true }).waitFor();
    assert.equal(await dialog.getByLabel('시작일', { exact: true }).inputValue(), date);
    assert.equal(await dialog.getByLabel('종료일', { exact: true }).inputValue(), date);
    await dialog.getByRole('button', { name: '닫기', exact: true }).click();
    await gone(dialog);
  };
  await clickEmpty(page, '2027-01-20');
  await filled('2027-01-20');
  await bar(page, id).click();
  const edit = page.getByRole('dialog', { name: '일정 수정', exact: true });
  await edit.locator('[data-completion]').getByText('상태').first().waitFor();
  assert.equal(await edit.getByLabel('제목', { exact: true }).inputValue(), '치과 예약');
  await edit.getByRole('button', { name: '닫기', exact: true }).click();
  await gone(edit);

  // 일정 등록: 오늘, 오늘이 없는 기간에서는 첫날
  await page.reload();
  await bar(page, id).waitFor();
  await button(page, '일정 등록').click();
  await filled('2027-01-08');
  await button(page, '다음').click();
  await title(page, '2027년 2월');
  await button(page, '일정 등록').click();
  await filled('2027-02-01');
  await button(page, '주').click();
  await clickEmpty(page, '2027-02-03');
  await filled('2027-02-03');
  await button(page, '일').click();
  await page.locator('[data-view="day"]').waitFor();
  const day = (await dates(page))[0];
  await clickEmpty(page, day);
  await filled(day);
  noProblems(page);
});

test('FR-05 캘린더에서 연 일정은 경우마다 W-04의 내용이 다르다', async () => {
  const { seojun, ids } = await us08();
  const own = await add(seojun, '아침 운동', '2027-01-12', { startTime: '07:00', endTime: '08:00', recurrence: 'weekly' });
  const page = await open(seojun);
  await bar(page, ids.weekly, 4).waitFor();
  const dialog = page.getByRole('dialog');

  await bar(page, own, 1).click();
  const completion = dialog.locator('[data-completion]');
  await completion.getByText('이 회차').first().waitFor();
  assert.match(await completion.textContent(), /01-19\(화\) 07:00~08:00/);
  assert.equal(await dialog.getByLabel('시작일', { exact: true }).inputValue(), '2027-01-12');
  await completion.getByRole('button', { name: '완료로 표시', exact: true }).waitFor();
  await dialog.getByRole('button', { name: '닫기', exact: true }).click();
  await gone(dialog);

  for (const [id, index, expected] of [
    [ids.proposal, 0, ['지민', '01-05(화) 10:00 ~ 01-07(목) 18:00', '업무', '반복 없음', '지연']],
    [ids.weekly, 1, ['지민', '01-11(월) 09:00~10:00', '업무', '매주', '미시작']],
  ]) {
    await bar(page, id, index).click();
    await page.getByRole('dialog', { name: '일정 보기', exact: true }).locator('dd').first().waitFor();
    assert.deepEqual((await dialog.locator('dd').allTextContents()).map((t) => t.trim()), expected);
    for (const name of ['저장', '삭제', '완료로 표시', '완료 취소']) assert.equal(await dialog.getByRole('button', { name, exact: true }).count(), 0, name);
    await dialog.getByRole('button', { name: '닫기', exact: true }).click();
    await gone(dialog);
  }
  noProblems(page);
});

test('FR-14 회차를 열어 완료하면 그 회차만 바뀐다', async () => {
  const user = await stack.signUp('지민');
  const id = await add(user, '주간 보고', '2027-01-04', { startTime: '09:00', endTime: '10:00', recurrence: 'weekly' });
  const page = await open(user);
  await bar(page, id, 1).click();
  const dialog = page.getByRole('dialog', { name: '일정 수정', exact: true });
  await dialog.getByRole('button', { name: '완료로 표시', exact: true }).click();
  await dialog.getByRole('button', { name: '완료 취소', exact: true }).waitFor();
  await dialog.getByRole('button', { name: '닫기', exact: true }).click();
  await page.locator(`[data-occurrence="${id}-1"][data-status="done"]`).waitFor();
  assert.ok((await bar(page, id, 1).textContent()).startsWith('v'));
  const statuses = Object.fromEntries((await bars(page)).map((b) => [b.from, b.status]));
  assert.deepEqual(statuses, { '2027-01-04': 'overdue', '2027-01-11': 'done', '2027-01-18': 'notStarted', '2027-01-25': 'notStarted', '2027-02-01': 'notStarted' });
  assert.deepEqual(await stack.sql('SELECT occurrence_index FROM completions WHERE schedule_id = $1', [id]), [{ occurrence_index: 1 }]);
  noProblems(page);
});

test('BR-05 1월 31일 매월 일정은 2월에 없고 3월 31일에 나온다', async () => {
  const user = await stack.signUp('지민');
  const id = await add(user, '월말 정산', '2027-01-31', { recurrence: 'monthly' });
  const page = await open(user);
  await bar(page, id, 0).waitFor();
  await button(page, '다음').click();
  await title(page, '2027년 2월');
  await bar(page, id, 0).waitFor(); // 2월 첫 주의 1월 31일
  assert.deepEqual((await bars(page)).map((b) => b.from), ['2027-01-31']);
  await button(page, '다음').click();
  await title(page, '2027년 3월');
  await bar(page, id, 2).waitFor();
  assert.deepEqual((await bars(page)).map((b) => b.from), ['2027-03-31']);
  noProblems(page);
});

for (const [name, today, month, firstCell, lastCell, from, to, disabled, enabled, outside, inside] of [
  ['1900년 1월', '1900-01-01', '1900년 1월', '1899-12-31', '1900-02-03', '1900-01-01', '1900-02-03', '이전', '다음', '1899-12-31', '1900-01-02'],
  ['2100년 12월', '2100-12-31', '2100년 12월', '2100-11-28', '2101-01-01', '2100-11-28', '2100-12-31', '다음', '이전', '2101-01-01', '2100-12-30'],
]) {
  test(`BR-03 ${name}을 열어도 오류가 없고 범위 밖의 날짜는 조회하지 않는다`, async () => {
    const user = await stack.signUp('지민');
    const id = await add(user, '끝 날', today);
    const page = await open(user);
    await page.clock.setFixedTime(new Date(`${today}T03:00:00Z`)); // 화면의 오늘만 옮긴다
    const queried = page.waitForResponse((r) => r.url().includes('/api/calendar?'));
    await page.reload();
    const response = await queried;
    const query = new URL(response.url()).searchParams;
    assert.deepEqual([response.status(), query.get('from'), query.get('to')], [200, from, to]);
    await title(page, month);
    await bar(page, id).waitFor();
    const all = await dates(page);
    assert.deepEqual([all[0], all.at(-1)], [firstCell, lastCell]);
    assert.equal(await button(page, disabled).isDisabled(), true);
    assert.equal(await button(page, enabled).isDisabled(), false);

    await clickEmpty(page, outside);
    await clickEmpty(page, inside); // 범위 밖을 눌러 무엇이 열렸다면 이 누르기가 막힌다
    const dialog = page.getByRole('dialog', { name: '일정 등록', exact: true });
    await dialog.getByLabel('시작일', { exact: true }).waitFor();
    assert.equal(await dialog.getByLabel('시작일', { exact: true }).inputValue(), inside);
    await dialog.getByRole('button', { name: '닫기', exact: true }).click();

    for (const unit of ['주', '일']) {
      await button(page, unit).click();
      await page.locator(`[data-view="${unit === '주' ? 'week' : 'day'}"]`).waitFor();
      await bar(page, id).waitFor();
      assert.equal(await button(page, disabled).isDisabled(), true, unit);
      assert.equal(await button(page, enabled).isDisabled(), false, unit);
    }
    assert.equal(await page.getByText('불러오지 못했습니다.', { exact: false }).count(), 0);
    noProblems(page);
  });
}

test('FR-16 1월 3일~9일의 주는 W-02의 그림과 같고 종일·여러 날 일정은 시간 일정 위에 있다', async () => {
  const { seojun, ids } = await us08();
  const page = await open(seojun);
  await button(page, '주').click();
  await title(page, '2027년 1월 3일(일) ~ 9일(토)');
  await page.locator('[data-view="week"]').waitFor();
  await bar(page, ids.dentist).waitFor();
  assert.deepEqual(await dates(page), ['03', '04', '05', '06', '07', '08', '09'].map((d) => `2027-01-${d}`));
  await assertBars(page, us08Month(ids).slice(0, 5));
  await assertLayout(page);
  assert.match(await bar(page, ids.weekly).textContent(), /09:00~10:00/);
  assert.match(await bar(page, ids.dentist).textContent(), /15:00~16:00/);

  const box = async (id) => bar(page, id).boundingBox();
  const [weekly, dentist] = [await box(ids.weekly), await box(ids.dentist)];
  for (const id of [ids.proposal, ids.estimate, ids.talk]) {
    const top = await box(id);
    assert.ok(top.y + top.height <= weekly.y + 1, '위쪽 영역의 일정은 시간 축보다 위에 있다');
  }
  assert.ok(dentist.y >= weekly.y + weekly.height, '15시는 9~10시보다 아래에 있다');
  assert.ok(Math.abs(dentist.height - weekly.height) < 2, '한 시간짜리 두 일정의 높이가 같다');
  noProblems(page);
});

test('FR-16 시간이 겹치는 일정은 나란히 놓이고 이른 시각과 늦은 시각까지 축이 늘어난다', async () => {
  const user = await stack.signUp('지민');
  const at = async (startTime, endTime) => add(user, `${startTime} 일정`, '2027-01-06', { startTime, endTime });
  const [early, a, b, c, late] = [await at('07:00', '08:00'), await at('09:00', '10:00'), await at('09:30', '10:30'), await at('10:00', '11:00'), await at('22:00', '23:30')];
  const page = await open(user);
  await button(page, '주').click();
  await page.locator('[data-view="week"]').waitFor();
  await bar(page, late).waitFor();
  await assertLayout(page, { isSplit: true });
  const [E, A, B, C, L] = await Promise.all([early, a, b, c, late].map((id) => bar(page, id).boundingBox()));
  assert.ok(Math.abs(A.x - C.x) < 1, '끝나고 시작하는 일정은 같은 열이다');
  assert.ok(B.x >= A.x + A.width - 1, '겹치는 일정은 옆 열이다');
  assert.ok(Math.abs(A.width - B.width) < 2 && Math.abs(A.width - C.width) < 2);
  assert.ok(E.y < A.y && A.y < B.y && B.y < C.y && C.y < L.y);
  assert.ok(Math.abs(L.height - 1.5 * A.height) < 2, '길이에 비례한다');
  // 키보드로도 연다
  await bar(page, late).focus();
  await page.keyboard.press('Enter');
  await page.getByRole('dialog', { name: '일정 수정', exact: true }).waitFor();
  noProblems(page);
});

test('FR-16 월·주·일을 바꿔도 날짜와 필터가 유지되고 이전·다음은 단위만큼 옮긴다', async () => {
  const { seojun, ids } = await us08();
  const page = await open(seojun);
  await bar(page, ids.dentist).waitFor();
  const jimin = page.getByRole('group', { name: '지민', exact: true }).getByRole('checkbox', { name: '지민', exact: true });
  await jimin.uncheck();
  await gone(bar(page, ids.proposal));
  const go = async (name, expected) => {
    await button(page, name).click();
    await title(page, expected);
  };
  await go('다음', '2027년 2월');
  await go('일', '2027년 2월 1일(월)');
  await go('이전', '2027년 1월 31일(일)');
  await go('월', '2027년 1월');
  await go('이전', '2026년 12월');
  await go('다음', '2027년 1월');
  await go('주', '2027년 1월 3일(일) ~ 9일(토)'); // 오늘이 든 달로 옮기면 오늘
  await go('다음', '2027년 1월 10일(일) ~ 16일(토)');
  await go('일', '2027년 1월 10일(일)');
  await go('이전', '2027년 1월 9일(토)');
  await go('이전', '2027년 1월 8일(금)');
  await bar(page, ids.dentist).waitFor();
  assert.equal(await jimin.isChecked(), false);
  assert.equal(await bar(page, ids.proposal).count(), 0);
  await go('다음', '2027년 1월 9일(토)');
  await go('주', '2027년 1월 3일(일) ~ 9일(토)');
  await go('다음', '2027년 1월 10일(일) ~ 16일(토)');

  await page.getByRole('navigation').getByRole('link', { name: '캘린더', exact: true }).click();
  await title(page, '2027년 1월');
  await bar(page, ids.proposal).waitFor();
  assert.equal(await button(page, '월').getAttribute('aria-pressed'), 'true');
  assert.equal(await jimin.isChecked(), true);
  await button(page, '일정 등록').click();
  assert.equal(await page.getByRole('dialog').getByLabel('시작일', { exact: true }).inputValue(), '2027-01-08');
  noProblems(page);
});

test('FR-16 360px의 주는 날짜별로 쌓고 여러 날 일정은 첫날, 가운데, 마지막 날을 다르게 적는다', async () => {
  const { seojun, ids } = await us08();
  const page = await open(seojun, { width: 360 });
  await button(page, '주').click();
  await page.locator('[data-view="week"]').waitFor();
  await bar(page, ids.dentist).waitFor();
  const boxes = await Promise.all((await dates(page)).map((d) => cell(page, d).boundingBox()));
  assert.equal(boxes.length, 7);
  for (let i = 1; i < 7; i++) assert.ok(boxes[i].y >= boxes[i - 1].y + boxes[i - 1].height - 1, '세로로 쌓는다');

  const { weekly, proposal, estimate, talk, dentist } = ids;
  const expected = {
    '03': [],
    '04': [[weekly, 'v지민 주간 보고', '09:00~10:00']],
    '05': [[proposal, '!지민 제안서 작성', '10:00부터']],
    '06': [[proposal, '!지민 제안서 작성', '계속'], [estimate, '!(업) 견적서 검토', '종일']],
    '07': [[proposal, '!지민 제안서 작성', '18:00까지'], [estimate, '!(업) 견적서 검토', '계속']],
    '08': [[talk, '(업) 발표 준비', '종일'], [dentist, '(기) 치과 예약', '15:00~16:00']],
    '09': [[talk, '(업) 발표 준비', '계속']],
  };
  for (const [day, items] of Object.entries(expected)) {
    const found = await bars(page, `[data-view] [data-date="2027-01-${day}"]`);
    assert.deepEqual(found.map((b) => b.key).sort(), items.map(([id]) => `${id}-0`).sort(), day);
    for (const [id, label, time] of items) {
      const { text } = found.find((b) => b.key === `${id}-0`);
      assert.ok(text.startsWith(label) && text.includes(time), `${day}일 '${text}'에 ${label}, ${time}`);
    }
  }
  assert.match(await cell(page, '2027-01-03').textContent(), /일정 없음/);

  // 빈 곳은 아무 일도 없다. 무엇이 열렸다면 아래의 누르기가 막힌다
  await cell(page, '2027-01-03').click();
  await cell(page, '2027-01-08').locator(`[data-occurrence="${dentist}-0"]`).click();
  await page.getByRole('dialog', { name: '일정 수정', exact: true }).waitFor();
  assert.equal(await page.getByRole('dialog').count(), 1);
  noProblems(page);
});

test('BR-13 필터를 바꾸면 바로 반영하고 모두 풀면 요청 없이 문구를 보인다', async () => {
  const { seojun, ids } = await us08();
  const page = await open(seojun);
  await bar(page, ids.dentist).waitFor();
  let requests = 0;
  page.on('request', (r) => r.method() === 'GET' && r.url().includes('/api/calendar?') && requests++);
  const group = (name) => page.getByRole('group', { name, exact: true });
  const box = (owner, name) => group(owner).getByRole('checkbox', { name, exact: true });

  await box('나', '업무').uncheck();
  await gone(bar(page, ids.talk));
  assert.equal(await bar(page, ids.estimate).count(), 0);
  await bar(page, ids.dentist).waitFor();
  await bar(page, ids.proposal).waitFor(); // 지민의 '업무'는 남는다
  assert.equal(await box('나', '나').evaluate((e) => e.indeterminate), true);

  await box('지민', '지민').uncheck();
  await gone(bar(page, ids.proposal));
  const before = requests;
  await box('나', '기본').uncheck();
  await page.getByText('선택한 카테고리가 없습니다. 볼 카테고리를 고르세요.', { exact: true }).waitFor();
  assert.equal(await page.locator('[data-occurrence]').count(), 0);
  await box('지민', '업무').check();
  await bar(page, ids.proposal).waitFor();
  assert.equal(requests, before + 1, '모두 푼 동안에는 조회하지 않는다');
  assert.equal(await bar(page, ids.dentist).count(), 0);
  noProblems(page);
});
