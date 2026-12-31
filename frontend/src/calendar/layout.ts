import { addDays, dayOfWeek, daysBetween } from '../dates.ts';
import { t } from '../settings.ts';

export type Unit = 'month' | 'week' | 'day';
export type Segment<T> = {
  item: T; row: number; column: number; span: number; // row와 column은 0부터
  continuesBefore: boolean; continuesAfter: boolean; // dates 밖으로 이어지는지
};
export type TimeSlot<T> = { item: T; start: number; end: number; column: number; columnCount: number }; // 0시부터의 분

const MIN_MINUTES = 25; // 최소 높이 20px이 25분이다

// month는 'YYYY-MM'이고 월 단위에서만 쓴다
export function visibleDates(unit: Unit, date: string, month: string): string[] {
  if (unit === 'day') return [date];
  let from = unit === 'week' ? date : `${month}-01`;
  let to = date;
  // 1일에서 31일 뒤는 늘 다음 달이다
  if (unit === 'month') to = addDays(`${addDays(from, 31).slice(0, 7)}-01`, -1);
  from = addDays(from, -dayOfWeek(from));
  to = addDays(to, 6 - dayOfWeek(to));
  return Array.from({ length: daysBetween(from, to) + 1 }, (_, i) => addDays(from, i));
}

// 받은 순서대로, 차지할 열이 모두 빈 가장 위의 줄에 놓는다
export function layOutDays<T extends { startDate: string; endDate: string }>(items: T[], dates: string[]): Segment<T>[] {
  const first = dates[0];
  const last = dates[dates.length - 1];
  const rows: boolean[][] = [];
  return items
    .filter((item) => item.startDate <= last && item.endDate >= first)
    .map((item) => {
      const column = Math.max(0, daysBetween(first, item.startDate));
      const span = Math.min(dates.length - 1, daysBetween(first, item.endDate)) - column + 1;
      const columns = Array.from({ length: span }, (_, i) => column + i);
      let row = rows.findIndex((used) => columns.every((c) => !used[c]));
      if (row < 0) row = rows.push([]) - 1;
      for (const c of columns) rows[row][c] = true;
      return { item, row, column, span, continuesBefore: item.startDate < first, continuesAfter: item.endDate > last };
    });
}

// rowLimit 아래로 숨는 조각의 날짜별 개수
export function countHidden(segments: Segment<unknown>[], columnCount: number, rowLimit: number): number[] {
  const counts = new Array<number>(columnCount).fill(0);
  for (const { row, column, span } of segments) {
    if (row >= rowLimit) for (let c = column; c < column + span; c++) counts[c]++;
  }
  return counts;
}

const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

export function layOutTimes<T extends { startTime: string | null; endTime: string | null }>(items: T[]): TimeSlot<T>[] {
  const slots = items
    .map((item) => {
      const start = minutes(item.startTime!);
      const end = Math.min(1440, Math.max(minutes(item.endTime!), start + MIN_MINUTES));
      return { item, start, end, column: 0, columnCount: 1 };
    })
    .sort((a, b) => a.start - b.start);
  // 이어서 겹치는 무리는 같은 열 수를 갖는다
  let group: TimeSlot<T>[] = [];
  let ends: number[] = []; // 무리의 열마다 마지막 일정이 끝나는 분
  const closeGroup = () => {
    for (const slot of group) slot.columnCount = ends.length;
    group = [];
    ends = [];
  };
  for (const slot of slots) {
    if (slot.start >= Math.max(...ends)) closeGroup();
    const free = ends.findIndex((end) => end <= slot.start);
    slot.column = free < 0 ? ends.length : free;
    ends[slot.column] = slot.end;
    group.push(slot);
  }
  closeGroup();
  return slots;
}

export function axisHours(slots: TimeSlot<unknown>[]): { from: number; to: number } {
  return {
    from: Math.min(9, ...slots.map((slot) => Math.floor(slot.start / 60))),
    to: Math.max(18, ...slots.map((slot) => Math.ceil(slot.end / 60))),
  };
}

// 좁은 주의 날짜별 시각 글자
export function dayText(
  { startDate, endDate, startTime, endTime }: { startDate: string; endDate: string; startTime: string | null; endTime: string | null },
  date: string,
): string {
  if (startDate === endDate) return startTime === null ? t.date.allDay : t.date.times(startTime, endTime!);
  if (date === startDate) return startTime === null ? t.date.allDay : t.date.from(startTime);
  return date === endDate && endTime !== null ? t.date.until(endTime) : t.date.continues;
}
