import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { test } from 'node:test';
import { findNextOccurrence, findOccurrence, listOccurrences, moveFirstOccurrence } from '../src/domain/recurrence.ts';
import type { Recurrence } from '../src/domain/types.ts';

const schedule = (recurrence: Recurrence, startDate: string, endDate = startDate) => ({ startDate, endDate, recurrence });

const occurrence = (occurrenceIndex: number, startDate: string, endDate = startDate) =>
  ({ occurrenceIndex, startDate, endDate });

test('BR-05 1월 31일 매월 일정은 2월을 건너뛰고 3월 31일이 순번 2이다', () => {
  const monthly = schedule('monthly', '2027-01-31');
  assert.deepEqual(listOccurrences(monthly, '2027-02-01', '2027-02-28'), []);
  assert.deepEqual(listOccurrences(monthly, '2027-01-01', '2027-06-30'),
    [occurrence(0, '2027-01-31'), occurrence(2, '2027-03-31'), occurrence(4, '2027-05-31')]);
  assert.deepEqual(findOccurrence(monthly, 1), null);
  assert.deepEqual(findOccurrence(monthly, 2), occurrence(2, '2027-03-31'));
});

test('BR-05 2월 29일 매년 일정은 윤년에만 나온다', () => {
  assert.deepEqual(listOccurrences(schedule('yearly', '2024-02-29'), '2024-01-01', '2036-12-31'),
    [occurrence(0, '2024-02-29'), occurrence(4, '2028-02-29'), occurrence(8, '2032-02-29'), occurrence(12, '2036-02-29')]);
});

test('BR-05 2100년은 윤년이 아니어서 2096년 다음 회차는 2104년이다', () => {
  const yearly = schedule('yearly', '2096-02-29');
  assert.deepEqual(listOccurrences(yearly, '2097-01-01', '2100-12-31'), []);
  assert.deepEqual(findNextOccurrence(yearly, '2096-02-29'), occurrence(8, '2104-02-29'));
  assert.deepEqual(findOccurrence(yearly, 8), null);
});

test('BR-05 매일, 매주, 매월, 매년 회차를 구한다', () => {
  assert.deepEqual(listOccurrences(schedule('daily', '2027-02-27'), '2027-02-28', '2027-03-02'),
    [occurrence(1, '2027-02-28'), occurrence(2, '2027-03-01'), occurrence(3, '2027-03-02')]);
  assert.deepEqual(listOccurrences(schedule('weekly', '2027-01-04'), '2027-01-01', '2027-01-31'),
    [occurrence(0, '2027-01-04'), occurrence(1, '2027-01-11'), occurrence(2, '2027-01-18'), occurrence(3, '2027-01-25')]);
  assert.deepEqual(listOccurrences(schedule('monthly', '2027-11-15'), '2027-12-01', '2028-02-29'),
    [occurrence(1, '2027-12-15'), occurrence(2, '2028-01-15'), occurrence(3, '2028-02-15')]);
  assert.deepEqual(listOccurrences(schedule('yearly', '2027-03-10'), '2028-01-01', '2029-12-31'),
    [occurrence(1, '2028-03-10'), occurrence(2, '2029-03-10')]);
});

test('BR-06 반복 없음은 순번 0 하나이다', () => {
  const single = schedule('none', '2027-01-30', '2027-02-02');
  const first = occurrence(0, '2027-01-30', '2027-02-02');
  assert.deepEqual(findOccurrence(single, 0), first);
  assert.deepEqual(findOccurrence(single, 1), null);
  assert.deepEqual(findNextOccurrence(single, '2027-01-29'), first);
  assert.deepEqual(findNextOccurrence(single, '2027-01-30'), null);
});

test('BR-12 기간과 하루라도 겹치는 회차를 포함한다', () => {
  const single = schedule('none', '2027-01-30', '2027-02-02');
  const first = occurrence(0, '2027-01-30', '2027-02-02');
  assert.deepEqual(listOccurrences(single, '2027-02-01', '2027-02-28'), [first]);
  assert.deepEqual(listOccurrences(single, '2027-02-02', '2027-02-02'), [first]);
  assert.deepEqual(listOccurrences(single, '2027-01-30', '2027-01-30'), [first]);
  assert.deepEqual(listOccurrences(single, '2027-01-29', '2027-01-29'), []);
  assert.deepEqual(listOccurrences(single, '2027-02-03', '2027-02-03'), []);

  const weekly = schedule('weekly', '2027-01-08', '2027-01-11');
  assert.deepEqual(listOccurrences(weekly, '2027-01-18', '2027-01-22'),
    [occurrence(1, '2027-01-15', '2027-01-18'), occurrence(2, '2027-01-22', '2027-01-25')]);
  assert.deepEqual(listOccurrences(weekly, '2027-01-19', '2027-01-21'), []);

  // 회차끼리 겹치는 일정
  assert.deepEqual(listOccurrences(schedule('weekly', '2027-01-01', '2027-01-10'), '2027-01-16', '2027-01-16'),
    [occurrence(1, '2027-01-08', '2027-01-17'), occurrence(2, '2027-01-15', '2027-01-24')]);
});

// 종료일 규칙은 확정 전 가정이다
test('BR-05 여러 날에 걸친 매월, 매년 회차는 첫 회차와 일수가 같다', () => {
  const monthly = schedule('monthly', '2027-01-28', '2027-02-01');
  const second = occurrence(1, '2027-02-28', '2027-03-04');
  assert.deepEqual(findOccurrence(monthly, 1), second);
  assert.deepEqual(listOccurrences(monthly, '2027-03-04', '2027-03-04'), [second]);
  assert.deepEqual(listOccurrences(monthly, '2027-03-05', '2027-03-05'), []);
  assert.deepEqual(findOccurrence(schedule('yearly', '2028-02-28', '2028-03-01'), 1),
    occurrence(1, '2029-02-28', '2029-03-02'));
});

test('BR-05 1900년에 시작한 매일 일정의 2100년 12월 회차는 31개이다', () => {
  const expected = Array.from({ length: 31 }, (_, i) => occurrence(73383 + i, `2100-12-${String(i + 1).padStart(2, '0')}`));
  assert.deepEqual(listOccurrences(schedule('daily', '1900-01-01'), '2100-12-01', '2100-12-31'), expected);
});

test('BR-05 2100년 뒤에 시작하는 회차는 순번으로 찾지 않는다', () => {
  const daily = schedule('daily', '1900-01-01');
  assert.deepEqual(findOccurrence(daily, 73413), occurrence(73413, '2100-12-31'));
  assert.deepEqual(findOccurrence(daily, 73414), null);
  const yearly = schedule('yearly', '1900-01-01');
  assert.deepEqual(findOccurrence(yearly, 200), occurrence(200, '2100-01-01'));
  assert.deepEqual(findOccurrence(yearly, 201), null);
  assert.deepEqual(findOccurrence(yearly, 73413), null);
});

test('BR-15 1월 28일 매월 일정을 3일 옮기면 2월 회차가 없고 되돌리면 같은 순번으로 돌아온다', () => {
  const original = schedule('monthly', '2027-01-28');
  const february = occurrence(1, '2027-02-28');
  assert.deepEqual(findNextOccurrence(original, '2027-01-27'), occurrence(0, '2027-01-28'));
  assert.deepEqual(findNextOccurrence(original, '2027-01-28'), february);
  assert.deepEqual(findOccurrence(original, 1), february);

  const dates = moveFirstOccurrence(original, 3);
  assert.deepEqual(dates, { startDate: '2027-01-31', endDate: '2027-01-31' });
  const moved = { ...original, ...dates };
  assert.deepEqual(findOccurrence(moved, 1), null);
  assert.deepEqual(listOccurrences(moved, '2027-02-01', '2027-02-28'), []);
  assert.deepEqual(listOccurrences(moved, '2027-03-03', '2027-03-03'), []);
  assert.deepEqual(findNextOccurrence(moved, '2027-03-03'), occurrence(2, '2027-03-31'));

  const restored = { ...moved, ...moveFirstOccurrence(moved, -3) };
  assert.deepEqual(findOccurrence(restored, 1), february);
});

test('BR-15 옮겨도 길이를 유지하고 범위를 벗어난 날짜도 그대로 돌려준다', () => {
  const move = (startDate: string, endDate: string, days: number) => moveFirstOccurrence({ startDate, endDate }, days);
  assert.deepEqual(move('2027-01-08', '2027-01-11', 1), { startDate: '2027-01-09', endDate: '2027-01-12' });
  assert.deepEqual(move('1900-01-01', '1900-01-02', -1), { startDate: '1899-12-31', endDate: '1900-01-01' });
  assert.deepEqual(move('2100-12-30', '2100-12-31', 1), { startDate: '2100-12-31', endDate: '2101-01-01' });
});

test('L-03 domain은 domain 밖을 import하지 않는다', () => {
  const domain = resolve(import.meta.dirname, '../src/domain');
  const files = readdirSync(domain, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.ts'));
  const imports = files.flatMap((name) => {
    const file = join(domain, name);
    const found = readFileSync(file, 'utf8').matchAll(/\b(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g);
    return Array.from(found, (match) => ({ file, path: match[1] }));
  });
  const outside = imports.filter(({ file, path }) => {
    const target = relative(domain, resolve(dirname(file), path));
    return !path.startsWith('.') || target.startsWith('..') || isAbsolute(target);
  });
  // 아무것도 읽지 못하고 통과하지 않게 한다
  assert.ok(files.length > 0 && imports.length > 0);
  assert.deepEqual(outside, []);
});
