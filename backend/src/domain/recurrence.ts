import { addDays, addMonths, daysBetween, monthsBetween } from './dates.ts';
import type { Occurrence, Schedule } from './types.ts';

type Recurring = Pick<Schedule, 'startDate' | 'endDate' | 'recurrence'>;

// BR-15, Q35: 순번 n은 건너뛴 회차도 세며, 항상 첫 회차에 n주기를 더해 구한다
function startDateOf({ startDate, recurrence }: Recurring, index: number): string | null {
  switch (recurrence) {
    case 'none':
      return index === 0 ? startDate : null;
    case 'daily':
      return addDays(startDate, index);
    case 'weekly':
      return addDays(startDate, 7 * index);
    // BR-05, Q26: 같은 날짜가 없는 달과 해는 건너뛴다
    case 'monthly':
      return addMonths(startDate, index);
    case 'yearly':
      return addMonths(startDate, 12 * index);
  }
}

function createOccurrence(schedule: Recurring, index: number): Occurrence | null {
  const startDate = startDateOf(schedule, index);
  if (startDate === null) return null;
  // BR-05, Q52: 여러 날 회차는 첫 회차와 일수가 같다
  const endDate = addDays(startDate, daysBetween(schedule.startDate, schedule.endDate));
  return { occurrenceIndex: index, startDate, endDate };
}

// 시작일이 date 이하일 수 있는 마지막 순번. 건너뛴 회차의 순번일 수도 있다
export function lastIndexOn({ startDate, recurrence }: Recurring, date: string): number {
  if (date < startDate) return -1;
  switch (recurrence) {
    case 'none':
      return 0;
    case 'daily':
      return daysBetween(startDate, date);
    case 'weekly':
      return Math.floor(daysBetween(startDate, date) / 7);
    case 'monthly':
      return monthsBetween(startDate, date);
    case 'yearly':
      return Math.floor(monthsBetween(startDate, date) / 12);
  }
}

// BR-12, Q20: 기간이 [from, to]와 하루라도 겹치는 회차
export function listOccurrences(schedule: Recurring, from: string, to: string): Occurrence[] {
  const length = daysBetween(schedule.startDate, schedule.endDate);
  const first = lastIndexOn(schedule, addDays(from, -length - 1)) + 1;
  const last = lastIndexOn(schedule, to);
  const occurrences: Occurrence[] = [];
  for (let index = first; index <= last; index++) {
    const occurrence = createOccurrence(schedule, index);
    if (occurrence) occurrences.push(occurrence);
  }
  return occurrences;
}

export function findOccurrence(schedule: Recurring, occurrenceIndex: number): Occurrence | null {
  // Q53: 큰 순번은 연도가 여섯 자리가 되어 문자열 비교가 틀리므로 순번으로 비교한다
  if (occurrenceIndex > lastIndexOn(schedule, '2100-12-31')) return null;
  return createOccurrence(schedule, occurrenceIndex);
}

// BR-05: 시작일이 date보다 뒤인 첫 회차. 2100년 뒤도 구한다
export function findNextOccurrence(schedule: Recurring, date: string): Occurrence | null {
  let index = lastIndexOn(schedule, date) + 1;
  // '반복 없음'은 순번 0뿐이다. 여기서 끝내지 않으면 아래 반복이 끝나지 않는다
  if (schedule.recurrence === 'none' && index > 0) return null;
  let occurrence = createOccurrence(schedule, index);
  while (!occurrence) occurrence = createOccurrence(schedule, ++index);
  return occurrence;
}

// BR-15, Q35: 첫 회차만 옮긴다. 순번이 그대로여서 완료 기록이 같은 회차를 따라간다 (Q41)
export function moveFirstOccurrence(
  schedule: Pick<Schedule, 'startDate' | 'endDate'>,
  days: number,
): Pick<Schedule, 'startDate' | 'endDate'> {
  return { startDate: addDays(schedule.startDate, days), endDate: addDays(schedule.endDate, days) };
}
