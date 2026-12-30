import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildScheduleList, type ListConditions } from '../src/domain/scheduleList.ts';
import { getOccurrenceStatus, type Now } from '../src/domain/status.ts';
import type { ListedSchedule, OccurrenceStatus, ScheduleListItem } from '../src/domain/types.ts';

const seojun = { displayName: '서준', email: 'seojun@example.com' };
const jimin = { displayName: '지민', email: 'jimin@example.com' };
const january = { from: '2027-01-01', to: '2027-01-31' };
const february = { from: '2027-02-01', to: '2027-02-28' };

const at = (currentDate: string, currentTime = '00:00'): Now => ({ currentDate, currentTime });

// 기본값은 '나'의 '업무'에 있는 종일 일정이다
const item = (
  id: number,
  title: string,
  startDate: string,
  rest: Partial<ListedSchedule> = {},
): ListedSchedule => ({
  id, title, startDate, endDate: startDate, startTime: null, endTime: null, recurrence: 'none',
  categoryName: '업무', owner: seojun, isMine: true, completedIndexes: [], ...rest,
});

const list = (schedules: ListedSchedule[], conditions: Partial<ListConditions>, now = at('2027-01-12', '09:00')) =>
  buildScheduleList(schedules, { sort: 'start', ...conditions }, now);

const ids = (result: ScheduleListItem[]) => result.map(({ id }) => id);
const summary = (result: ScheduleListItem[]) =>
  result.map(({ startDate, endDate, status }) => ({ startDate, endDate, status }));
const row = (status: ScheduleListItem['status'], startDate: string, endDate = startDate) =>
  ({ startDate, endDate, status });

// US-04
const weeklyReport = (completedIndexes: number[]) => item(1, '주간 보고', '2027-01-04', {
  startTime: '09:00', endTime: '10:00', recurrence: 'weekly', owner: jimin, isMine: false, completedIndexes,
});

// US-08. 입력 순서에 기대지 않도록 거꾸로 넣는다
const us08 = () => [
  item(5, '치과 예약', '2027-01-08', { startTime: '15:00', endTime: '16:00', categoryName: '기본' }),
  item(4, '발표 준비', '2027-01-08', { endDate: '2027-01-11' }),
  item(3, '견적서 검토', '2027-01-06', { endDate: '2027-01-07' }),
  item(2, '제안서 작성', '2027-01-05',
    { endDate: '2027-01-07', startTime: '10:00', endTime: '18:00', owner: jimin, isMine: false }),
  weeklyReport([0]),
];
const us08Now = at('2027-01-08', '09:00');

test('FR-05 종료일 당일은 지연이 아니고 다음 날부터 지연이다', () => {
  const dates = { startDate: '2027-01-05', endDate: '2027-01-07' };
  assert.equal(getOccurrenceStatus(dates, '10:00', false, at('2027-01-07', '23:59')), 'inProgress');
  assert.equal(getOccurrenceStatus(dates, '10:00', false, at('2027-01-08')), 'overdue');
});

test('FR-05 종일 일정은 시작일 0시부터 진행중이다', () => {
  const dates = { startDate: '2027-01-08', endDate: '2027-01-11' };
  const status = (date: string, time?: string) => getOccurrenceStatus(dates, null, false, at(date, time));
  assert.equal(status('2027-01-07', '23:59'), 'notStarted');
  assert.equal(status('2027-01-08'), 'inProgress');
  assert.equal(status('2027-01-11', '23:59'), 'inProgress');
  assert.equal(status('2027-01-12'), 'overdue');
});

test('FR-05 시작 시각이 되면 진행중이다', () => {
  const dates = { startDate: '2027-01-08', endDate: '2027-01-08' };
  assert.equal(getOccurrenceStatus(dates, '15:00', false, at('2027-01-08', '14:59')), 'notStarted');
  assert.equal(getOccurrenceStatus(dates, '15:00', false, at('2027-01-08', '15:00')), 'inProgress');
});

test('FR-05 완료하면 지연이나 시작 전이어도 완료이다', () => {
  const dates = { startDate: '2027-01-05', endDate: '2027-01-07' };
  assert.equal(getOccurrenceStatus(dates, '10:00', true, at('2027-01-01')), 'done');
  assert.equal(getOccurrenceStatus(dates, '10:00', true, at('2027-01-08')), 'done');
});

test('FR-15 기간 안의 회차를 모두 완료해야 완료이다', () => {
  const inJanuary = (done: number[]) => summary(list([weeklyReport(done)], { period: january }));
  assert.deepEqual(inJanuary([0, 1, 2]), [row('incomplete', '2027-01-04')]);
  assert.deepEqual(inJanuary([0, 1, 2, 3]), [row('done', '2027-01-04')]);
});

test('FR-15 기간이 없으면 항상 미완료이다', () => {
  for (const done of [[], [0, 1, 2, 3]]) {
    assert.deepEqual(summary(list([weeklyReport(done)], {})), [row('incomplete', '2027-01-04')]);
  }
});

test('BR-22 상태로 필터링해도 날짜와 표시는 바뀌지 않는다', () => {
  for (const statuses of [['overdue'], ['notStarted'], ['done'], undefined] as (OccurrenceStatus[] | undefined)[]) {
    assert.deepEqual(summary(list([weeklyReport([0])], { period: january, statuses })),
      [row('incomplete', '2027-01-04')], String(statuses));
  }
});

test('BR-22 고른 상태의 회차가 없으면 나오지 않는다', () => {
  const count = (statuses: OccurrenceStatus[]) => list([weeklyReport([0, 1])], { period: january, statuses }).length;
  assert.equal(count(['overdue']), 0);
  assert.equal(count(['inProgress']), 0);
  assert.equal(count(['overdue', 'done']), 1);
});

test('BR-22 기간이 없으면 앞으로의 회차가 항상 미시작이다', () => {
  const count = (statuses: OccurrenceStatus[]) => list([weeklyReport([0, 1, 2, 3])], { statuses }).length;
  assert.equal(count(['notStarted']), 1);
  assert.equal(count(['overdue']), 0);
});

test('BR-22 겹치는 회차를 시작 시각으로 나눠 판정한다', () => {
  const weekly = item(1, '점검', '2027-01-01', { endDate: '2027-01-10', startTime: '09:00', recurrence: 'weekly' });
  const period = { from: '2027-01-16', to: '2027-01-16' };
  const cases: [Now, OccurrenceStatus[]][] = [
    [at('2027-01-15', '08:59'), ['inProgress', 'notStarted']],
    [at('2027-01-15', '09:00'), ['inProgress']],
    [at('2027-01-18'), ['overdue', 'inProgress']],
  ];
  for (const [now, expected] of cases) {
    for (const status of ['overdue', 'inProgress', 'notStarted', 'done'] as const) {
      assert.deepEqual(summary(list([weekly], { period, statuses: [status] }, now)),
        expected.includes(status) ? [row('incomplete', '2027-01-08', '2027-01-17')] : [],
        `${now.currentDate} ${now.currentTime} ${status}`);
    }
  }
});

const monthly = (completedIndexes: number[], startDate = '2027-01-31') =>
  item(1, '정산', startDate, { recurrence: 'monthly', completedIndexes });

test('BR-15 건너뛴 회차의 완료 기록은 판정에 쓰지 않는다', () => {
  const quarter = (done: number[]) => summary(list([monthly(done)], { period: { from: '2027-01-01', to: '2027-03-31' } }));
  assert.deepEqual(quarter([0, 1]), [row('incomplete', '2027-01-31')]);
  assert.deepEqual(quarter([0, 2]), [row('done', '2027-01-31')]);
});

test('BR-15 건너뛴 회차의 기록만 있으면 완료로 찾지 않는다', () => {
  for (const period of [undefined, { from: '2027-01-01', to: '2027-03-31' }]) {
    assert.deepEqual(list([monthly([1])], { period, statuses: ['done'] }), []);
  }
});

test('BR-15 다시 옮겨 회차가 생기면 기록을 쓴다', () => {
  assert.deepEqual(summary(list([monthly([1], '2027-01-28')], { period: february })), [row('done', '2027-02-28')]);
});

test('BR-05 기간에 회차가 없으면 나오지 않는다', () => {
  assert.deepEqual(list([monthly([1])], { period: february }), []);
});

test('BR-05 2100년 뒤에 시작하는 회차의 기록은 쓰지 않는다', () => {
  const done = (completedIndexes: number[]) =>
    list([item(1, '마지막', '2100-12-31', { recurrence: 'daily', completedIndexes })], { statuses: ['done'] });
  assert.deepEqual(done([1]), []);
  assert.deepEqual(summary(done([0])), [row('incomplete', '2100-12-31')]);
});

test('FR-07 기간과 하루라도 겹치면 나온다', () => {
  const single = item(1, '출장', '2027-01-30', { endDate: '2027-02-02' });
  const within = (from: string, to: string) => list([single], { period: { from, to } })
    .map(({ startDate, endDate }) => [startDate, endDate]);
  const whole = [['2027-01-30', '2027-02-02']];
  assert.deepEqual(within('2027-02-01', '2027-02-28'), whole);
  assert.deepEqual(within('2027-02-02', '2027-02-02'), whole);
  assert.deepEqual(within('2027-02-03', '2027-02-28'), []);
  assert.deepEqual(within('2027-01-01', '2027-01-29'), []);
});

test('FR-06 US-08의 목록이 시작일시 순으로 나온다', () => {
  // swagger.yaml의 january 예시
  const jiminWork = { categoryName: '업무', owner: jimin, isMine: false };
  const seojunWork = { categoryName: '업무', owner: seojun, isMine: true };
  assert.deepEqual(list(us08(), { period: january }, us08Now), [
    { id: 1, title: '주간 보고', startDate: '2027-01-04', endDate: '2027-01-04', startTime: '09:00', endTime: '10:00',
      recurrence: 'weekly', status: 'incomplete', ...jiminWork },
    { id: 2, title: '제안서 작성', startDate: '2027-01-05', endDate: '2027-01-07', startTime: '10:00', endTime: '18:00',
      recurrence: 'none', status: 'overdue', ...jiminWork },
    { id: 3, title: '견적서 검토', startDate: '2027-01-06', endDate: '2027-01-07', startTime: null, endTime: null,
      recurrence: 'none', status: 'overdue', ...seojunWork },
    { id: 4, title: '발표 준비', startDate: '2027-01-08', endDate: '2027-01-11', startTime: null, endTime: null,
      recurrence: 'none', status: 'inProgress', ...seojunWork },
    { id: 5, title: '치과 예약', startDate: '2027-01-08', endDate: '2027-01-08', startTime: '15:00', endTime: '16:00',
      recurrence: 'none', status: 'notStarted', ...seojunWork, categoryName: '기본' },
  ]);
});

test('FR-18 진행 상태 순으로 정렬한다', () => {
  assert.deepEqual(ids(list(us08(), { period: january, sort: 'status' }, us08Now)), [2, 3, 4, 5, 1]);
});

test('FR-18 완료는 미완료 뒤에 온다', () => {
  const schedules = [item(6, '회의', '2027-01-02', { completedIndexes: [0] }), ...us08()];
  assert.deepEqual(ids(list(schedules, { period: january, sort: 'status' }, us08Now)), [2, 3, 4, 5, 1, 6]);
});

test('FR-07 지연만 고르면 두 건이다', () => {
  assert.deepEqual(ids(list(us08(), { period: january, statuses: ['overdue'] }, us08Now)), [2, 3]);
});

test('BR-12 반복 일정은 기간 안의 가장 이른 회차로 정렬한다', () => {
  const result = list(us08(), { period: { from: '2027-01-07', to: '2027-01-31' } }, us08Now);
  assert.deepEqual(ids(result), [2, 3, 4, 5, 1]);
  assert.deepEqual(summary(result.slice(-1)), [row('incomplete', '2027-01-11')]);
});

test('FR-18 사용자 정렬은 나를 맨 앞에 둔다', () => {
  assert.deepEqual(ids(list(us08(), { period: january, sort: 'owner' }, us08Now)), [3, 4, 5, 1, 2]);
});

test('FR-18 나머지 사용자는 표시 이름 순이다', () => {
  const other = (id: number, displayName: string) =>
    item(id, '회의', '2027-01-08', { owner: { displayName, email: `user${id}@example.com` }, isMine: false });
  const schedules = [other(1, '하늘'), other(2, 'Alex'), other(3, '가람'), item(4, '회의', '2027-01-08')];
  assert.deepEqual(list(schedules, { sort: 'owner' }).map(({ owner }) => owner.displayName),
    ['서준', '가람', '하늘', 'Alex']);
});

test('FR-18 카테고리 정렬은 이름 순이다', () => {
  assert.deepEqual(ids(list(us08(), { period: january, sort: 'category' }, us08Now)), [5, 1, 2, 3, 4]);
});

test('BR-12 값이 같으면 시작일시, 제목 순이고 종일은 0시이다', () => {
  const schedules = [
    item(1, '나', '2027-01-08', { startTime: '00:00', endTime: '01:00' }),
    item(2, '다', '2027-01-08'),
    item(3, '가', '2027-01-08', { startTime: '09:00', endTime: '10:00' }),
    item(4, '가', '2027-01-08'),
  ];
  for (const sort of ['start', 'owner', 'category', 'status'] as const) {
    assert.deepEqual(ids(list(schedules, { sort }, at('2027-01-07'))), [4, 1, 2, 3], sort);
  }
});

test('FR-06 입력을 바꾸지 않는다', () => {
  const schedules = us08();
  const copy = structuredClone(schedules);
  list(schedules, { period: january }, us08Now);
  assert.deepEqual(schedules, copy);
});

test('FR-15 1900~2100년 매일 일정 50건을 5초 안에 판정한다', () => {
  const period = { from: '1900-01-01', to: '2100-12-31' };
  const all = Array.from({ length: 73414 }, (_, i) => i);
  for (const [completedIndexes, expected] of [[[], 'incomplete'], [all, 'done']] as const) {
    const schedules = Array.from({ length: 50 }, (_, i) =>
      item(i + 1, '매일', '1900-01-01', { recurrence: 'daily', completedIndexes: [...completedIndexes] }));
    const started = performance.now();
    const result = list(schedules, { period, sort: 'status' });
    const elapsed = performance.now() - started;
    assert.deepEqual(result.map(({ status }) => status), Array(50).fill(expected));
    assert.ok(elapsed < 5000, `${expected}: ${Math.round(elapsed)}ms`);
  }
});

test('BR-22 기간 밖의 완료 기록으로는 찾지 않는다', () => {
  const count = (done: number[], from: string) =>
    list([weeklyReport(done)], { period: { from, to: '2027-01-31' }, statuses: ['done'] }).length;
  assert.equal(count([5], '2027-01-01'), 0);
  assert.equal(count([0], '2027-01-11'), 0);
  assert.equal(count([1], '2027-01-11'), 1);
});

test('BR-22 오늘 회차가 이미 시작했어도 내일 회차를 미시작으로 찾는다', () => {
  const daily = item(1, '점검', '2027-01-12', { startTime: '09:00', endTime: '10:00', recurrence: 'daily' });
  const period = { from: '2027-01-12', to: '2027-01-13' };
  assert.equal(list([daily], { period, statuses: ['notStarted'] }, at('2027-01-12', '10:00')).length, 1);
});

test('BR-12 시작일시와 제목까지 같으면 먼저 등록한 일정이 앞이다', () => {
  assert.deepEqual(ids(list([item(2, '회의', '2027-01-08'), item(1, '회의', '2027-01-08')], {})), [1, 2]);
});
