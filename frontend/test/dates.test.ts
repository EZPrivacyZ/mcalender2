import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import {
  MAX_DATE, MIN_DATE, addDays, clampDate, dayOfWeek, daysBetween, formatDate, formatDateRange, formatMonthDay,
  formatPeriod, today,
} from '../src/dates.ts';

const cases = [
  ['2027-01-04T14:59:59.999Z', '2027-01-04'],
  ['2027-01-04T15:00:00.000Z', '2027-01-05'],
  ['2026-12-31T15:00:00.000Z', '2027-01-01'],
  ['2028-02-28T15:00:00.000Z', '2028-02-29'],
] as const;

test('N-07 기기의 시간대와 상관없이 한국 날짜를 준다', (t) => {
  const original = process.env.TZ;
  t.after(() => {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  });
  for (const zone of ['Asia/Seoul', 'UTC', 'America/Los_Angeles', 'Pacific/Kiritimati']) {
    process.env.TZ = zone;
    for (const [now, expected] of cases) assert.equal(today(new Date(now)), expected, `${zone} ${now}`);
  }
});

test('N-07 인자가 없으면 지금 시각의 한국 날짜를 준다', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-01-04T15:00:00Z') });
  assert.equal(today(), '2027-01-05');
});

const sums = [
  ['2027-01-08', 0, '2027-01-08'],
  ['2027-01-31', 1, '2027-02-01'],
  ['2027-03-01', -1, '2027-02-28'],
  ['2028-02-28', 1, '2028-02-29'],
  ['2000-02-28', 1, '2000-02-29'],
  ['2100-02-28', 1, '2100-03-01'],
  ['2026-12-31', 1, '2027-01-01'],
  ['1900-01-01', -1, '1899-12-31'],
  ['2100-12-31', 1, '2101-01-01'],
  ['2027-01-01', 365, '2028-01-01'],
] as const;

test('N-07 addDays와 daysBetween은 달, 해, 윤년, 범위 밖을 지나도 기기의 시간대와 상관없이 맞다', (t) => {
  const original = process.env.TZ;
  t.after(() => {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  });
  // America/Santiago는 서머타임이 자정에 바뀐다
  for (const zone of ['Asia/Seoul', 'America/Santiago', 'Pacific/Kiritimati']) {
    process.env.TZ = zone;
    for (const [from, days, to] of sums) {
      assert.equal(addDays(from, days), to, `${zone} ${from} + ${days}`);
      assert.equal(daysBetween(from, to), days, `${zone} ${from} ~ ${to}`);
    }
  }
});

test('N-07 dayOfWeek는 일요일이 0이다', () => {
  const cases = [['1899-12-31', 0], ['1900-01-01', 1], ['2027-01-03', 0], ['2027-01-08', 5], ['2027-01-09', 6], ['2028-02-29', 2], ['2101-01-01', 6]] as const;
  for (const [date, expected] of cases) assert.equal(dayOfWeek(date), expected, date);
});

test('FR-08 clampDate는 1900-01-01~2100-12-31로 자른다', () => {
  assert.deepEqual([MIN_DATE, MAX_DATE], ['1900-01-01', '2100-12-31']);
  const cases = [
    ['1899-12-31', '1900-01-01'], ['1900-01-01', '1900-01-01'], ['2027-01-08', '2027-01-08'],
    ['2100-12-31', '2100-12-31'], ['2101-01-01', '2100-12-31'],
  ] as const;
  for (const [date, expected] of cases) assert.equal(clampDate(date), expected, date);
});

// 올해를 2027년으로 둔다. UTC로는 아직 2026년이어도 한국은 2027년이다
const inKorea2027 = (t: TestContext) => t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-31T15:00:00Z') });

const period = (startDate: string, endDate: string, startTime: string | null = null, endTime: string | null = null) =>
  ({ startDate, endDate, startTime, endTime });

test('FR-06 formatDate는 올해면 연도를 빼고 요일을 붙인다', (t) => {
  inKorea2027(t);
  assert.equal(formatDate('2027-01-04'), '01-04(월)');
  assert.equal(formatDate('2027-01-03'), '01-03(일)');
  assert.equal(formatDate('2026-12-30'), '2026-12-30(수)');
  assert.equal(formatDate('2028-02-29'), '2028-02-29(화)');
  assert.equal(formatDate('1899-12-31'), '1899-12-31(일)');
  assert.equal(formatDate('2101-01-01'), '2101-01-01(토)');
});

test('FR-06 formatPeriod는 하루, 여러 날, 시간의 유무에 따라 적고 연도는 날짜마다 판단한다', (t) => {
  inKorea2027(t);
  assert.equal(formatPeriod(period('2027-01-08', '2027-01-08')), '01-08(금)');
  assert.equal(formatPeriod(period('2027-01-04', '2027-01-04', '09:00', '10:00')), '01-04(월) 09:00~10:00');
  assert.equal(formatPeriod(period('2027-01-06', '2027-01-07')), '01-06(수) ~ 01-07(목)');
  assert.equal(formatPeriod(period('2027-01-05', '2027-01-07', '10:00', '18:00')), '01-05(화) 10:00 ~ 01-07(목) 18:00');
  assert.equal(formatPeriod(period('2026-12-31', '2027-01-01')), '2026-12-31(목) ~ 01-01(금)');
});

test('FR-08 formatDateRange는 항상 연도로 시작하고 겹치는 부분을 줄인다', (t) => {
  inKorea2027(t);
  assert.equal(formatDateRange('2027-01-08', '2027-01-08'), '2027년 1월 8일(금)');
  assert.equal(formatDateRange('2027-01-03', '2027-01-09'), '2027년 1월 3일(일) ~ 9일(토)');
  assert.equal(formatDateRange('2027-01-31', '2027-02-06'), '2027년 1월 31일(일) ~ 2월 6일(토)');
  assert.equal(formatDateRange('2026-12-27', '2027-01-02'), '2026년 12월 27일(일) ~ 2027년 1월 2일(토)');
});

test('FR-17 formatMonthDay는 올해가 아닐 때만 연도를 붙인다', (t) => {
  inKorea2027(t);
  assert.equal(formatMonthDay('2027-03-03'), '3월 3일');
  assert.equal(formatMonthDay('2028-02-29'), '2028년 2월 29일');
  assert.equal(formatMonthDay('2026-12-31'), '2026년 12월 31일');
});
