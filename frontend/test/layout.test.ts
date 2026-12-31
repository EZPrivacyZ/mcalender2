import assert from 'node:assert/strict';
import { test } from 'node:test';
import { axisHours, countHidden, dayText, layOutDays, layOutTimes, visibleDates } from '../src/calendar/layout.ts';

const ends = (dates: string[]) => [dates.length, dates[0], dates.at(-1)];
const range = (startDate: string, endDate = startDate) => ({ startDate, endDate });
const time = (startTime: string | null, endTime: string | null) => ({ startTime, endTime });
const week = visibleDates('week', '2027-01-06', '2027-01');

test('FR-08 월은 1일이 든 주의 일요일부터 말일이 든 주의 토요일까지이다', () => {
  for (const [month, expected] of [
    ['2027-01', [42, '2026-12-27', '2027-02-06']], // 6주
    ['2027-02', [35, '2027-01-31', '2027-03-06']],
    ['2026-02', [28, '2026-02-01', '2026-02-28']], // 4주
    ['2028-02', [35, '2028-01-30', '2028-03-04']], // 윤년
  ] as const) {
    const dates = visibleDates('month', `${month}-15`, month);
    assert.deepEqual(ends(dates), expected, month);
    assert.equal(new Set(dates).size, dates.length, month);
    assert.deepEqual(dates, [...dates].sort(), month);
  }
});

test('FR-08 월 단위는 고른 날짜가 다른 달이어도 month의 달을 보인다', () => {
  assert.deepEqual(ends(visibleDates('month', '2027-02-01', '2027-01')), [42, '2026-12-27', '2027-02-06']);
});

test('FR-08 1900년 1월과 2100년 12월의 칸은 범위 밖의 날짜도 그린다', () => {
  assert.equal(visibleDates('month', '1900-01-01', '1900-01')[0], '1899-12-31');
  assert.equal(visibleDates('month', '2100-12-31', '2100-12').at(-1), '2101-01-01');
});

test('FR-16 주는 일요일부터 7일이고 일은 하루이다', () => {
  assert.deepEqual(week, ['2027-01-03', '2027-01-04', '2027-01-05', '2027-01-06', '2027-01-07', '2027-01-08', '2027-01-09']);
  assert.deepEqual(visibleDates('week', '2027-01-03', '2027-01'), week);
  assert.deepEqual(visibleDates('week', '2027-01-09', '2027-01'), week);
  assert.deepEqual(visibleDates('day', '2027-01-08', '2027-01'), ['2027-01-08']);
});

const placed = (items: { id: string; startDate: string; endDate: string }[], dates = week) =>
  layOutDays(items, dates)
    .map((s) => [s.item.id, s.row, s.column, s.span, s.continuesBefore, s.continuesAfter])
    .sort();
const item = (id: string, from: string, to = from) => ({ id, ...range(from, to) });

test('FR-08 여러 날 일정은 열과 길이를 갖고 겹치면 아래 줄에 놓인다', () => {
  // US-08의 첫 주. 받은 순서: 주간 보고, 제안서, 견적서, 발표, 치과
  assert.deepEqual(
    placed([item('a', '2027-01-04'), item('b', '2027-01-05', '2027-01-07'), item('c', '2027-01-06', '2027-01-07'), item('d', '2027-01-08', '2027-01-11'), item('e', '2027-01-08')]),
    [
      ['a', 0, 1, 1, false, false],
      ['b', 0, 2, 3, false, false],
      ['c', 1, 3, 2, false, false],
      ['d', 0, 5, 2, false, true],
      ['e', 1, 5, 1, false, false],
    ],
  );
});

test('FR-08 주를 넘는 일정은 앞뒤로 이어짐을 표시하고 dates 안으로 자른다', () => {
  assert.deepEqual(placed([item('a', '2027-01-08', '2027-01-11')], visibleDates('week', '2027-01-10', '2027-01')), [['a', 0, 0, 2, true, false]]);
  assert.deepEqual(placed([item('a', '2026-12-30', '2027-01-20')]), [['a', 0, 0, 7, true, true]]);
  assert.deepEqual(placed([item('a', '2027-01-03', '2027-01-09')]), [['a', 0, 0, 7, false, false]]);
});

test('FR-08 dates와 겹치지 않는 일정은 뺀다', () => {
  assert.deepEqual(placed([item('a', '2027-01-02'), item('b', '2027-01-10'), item('c', '2027-01-09')]), [['c', 0, 6, 1, false, false]]);
});

test('FR-08 받은 순서대로 비어 있는 가장 위의 줄을 채우고 조각은 서로 겹치지 않는다', () => {
  assert.deepEqual(
    placed([item('a', '2027-01-03', '2027-01-05'), item('b', '2027-01-04', '2027-01-08'), item('c', '2027-01-06', '2027-01-09')]),
    [['a', 0, 0, 3, false, false], ['b', 1, 1, 5, false, false], ['c', 0, 3, 4, false, false]],
  );
  // 다시 정렬하지 않는다: 뒤 날짜가 먼저 오면 그것이 윗줄이다
  assert.deepEqual(
    placed([item('late', '2027-01-05'), item('early', '2027-01-04', '2027-01-05')]),
    [['early', 1, 1, 2, false, false], ['late', 0, 2, 1, false, false]],
  );
  const many = Array.from({ length: 30 }, (_, i) => item(String(i), week[(i * 3) % 7], week[Math.min(6, ((i * 3) % 7) + (i % 4))]));
  const used = new Set<string>();
  const segments = layOutDays(many, week);
  assert.equal(segments.length, many.length);
  for (const s of segments) {
    for (let c = s.column; c < s.column + s.span; c++) {
      assert.ok(!used.has(`${s.row},${c}`), `${s.row}줄 ${c}열이 겹친다`);
      used.add(`${s.row},${c}`);
    }
  }
});

test('FR-08 rowLimit 아래로 숨은 조각을 날짜마다 센다', () => {
  const segments = layOutDays(
    [item('a', '2027-01-04', '2027-01-06'), item('b', '2027-01-04'), item('c', '2027-01-04'), item('d', '2027-01-04', '2027-01-05'), item('e', '2027-01-04')],
    week,
  );
  assert.deepEqual(countHidden(segments, 7, 3), [0, 2, 1, 0, 0, 0, 0]);
  assert.deepEqual(countHidden(segments, 7, 2), [0, 3, 1, 0, 0, 0, 0]);
  assert.deepEqual(countHidden(segments, 7, 5), [0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(countHidden([], 7, 2), [0, 0, 0, 0, 0, 0, 0]);
});

const slots = (times: [string, string][]) =>
  layOutTimes(times.map(([from, to]) => time(from, to))).map((s) => ({ from: s.item.startTime, start: s.start, end: s.end, column: s.column, of: s.columnCount })).sort((a, b) => a.start - b.start);
const columns = (times: [string, string][]) => slots(times).map((s) => [s.column, s.of]);

test('FR-16 시간이 겹치는 일정은 나란히, 이어서 겹치는 무리는 같은 열 수를 갖는다', () => {
  assert.deepEqual(slots([['09:00', '10:00'], ['09:30', '10:30'], ['10:00', '11:00']]), [
    { from: '09:00', start: 540, end: 600, column: 0, of: 2 },
    { from: '09:30', start: 570, end: 630, column: 1, of: 2 },
    { from: '10:00', start: 600, end: 660, column: 0, of: 2 },
  ]);
  assert.deepEqual(columns([['09:00', '12:00'], ['09:30', '10:00'], ['09:45', '10:15']]), [[0, 3], [1, 3], [2, 3]]);
});

test('FR-16 겹치지 않거나 끝과 시작이 같은 일정은 같은 열에 놓고 무리마다 따로 센다', () => {
  assert.deepEqual(columns([['09:00', '10:00'], ['10:00', '11:00'], ['13:00', '14:00']]), [[0, 1], [0, 1], [0, 1]]);
  assert.deepEqual(columns([['09:00', '10:00'], ['09:00', '10:00'], ['10:00', '11:00']]), [[0, 2], [1, 2], [0, 1]]);
});

test('FR-16 25분보다 짧은 일정은 25분으로 보고 자정을 넘기지 않는다', () => {
  assert.deepEqual(slots([['09:00', '09:00'], ['09:20', '10:00']]).map((s) => [s.start, s.end, s.column, s.of]), [[540, 565, 0, 2], [560, 600, 1, 2]]);
  assert.deepEqual(slots([['09:00', '09:10'], ['09:25', '10:00']]).map((s) => [s.end, s.column, s.of]), [[565, 0, 1], [600, 0, 1]]);
  assert.deepEqual(slots([['23:50', '23:55']]).map((s) => [s.start, s.end]), [[1430, 1440]]);
  assert.deepEqual(layOutTimes([]), []);
});

test('FR-16 시간 축은 09~18시이고 일정이 벗어나면 늘어난다', () => {
  const hours = (times: [string, string][]) => axisHours(layOutTimes(times.map(([from, to]) => time(from, to))));
  assert.deepEqual(hours([]), { from: 9, to: 18 });
  assert.deepEqual(hours([['10:00', '11:00']]), { from: 9, to: 18 });
  assert.deepEqual(hours([['07:30', '08:00']]), { from: 7, to: 18 });
  assert.deepEqual(hours([['18:00', '18:30']]), { from: 9, to: 19 });
  assert.deepEqual(hours([['17:00', '18:00']]), { from: 9, to: 18 });
  assert.deepEqual(hours([['00:00', '00:30'], ['23:00', '23:59']]), { from: 0, to: 24 });
});

test('FR-16 좁은 주의 날짜별 글자는 첫날, 가운데, 마지막 날이 다르다', () => {
  const text = (from: string, to: string, start: string | null, end: string | null, date: string) => dayText({ ...range(from, to), ...time(start, end) }, date);
  assert.equal(text('2027-01-04', '2027-01-04', '09:00', '10:00', '2027-01-04'), '09:00~10:00');
  assert.equal(text('2027-01-04', '2027-01-04', null, null, '2027-01-04'), '종일');
  const timed = (date: string) => text('2027-01-05', '2027-01-07', '10:00', '18:00', date);
  assert.deepEqual(['2027-01-05', '2027-01-06', '2027-01-07'].map(timed), ['10:00부터', '계속', '18:00까지']);
  const allDay = (date: string) => text('2027-01-06', '2027-01-08', null, null, date);
  assert.deepEqual(['2027-01-06', '2027-01-07', '2027-01-08'].map(allDay), ['종일', '계속', '계속']);
});
