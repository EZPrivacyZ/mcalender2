import { addDays, daysBetween } from './dates.ts';
import { findNextOccurrence, findOccurrence, lastIndexOn } from './recurrence.ts';
import { getOccurrenceStatus, type Now } from './status.ts';
import type {
  ListedSchedule,
  Occurrence,
  OccurrenceStatus,
  ScheduleListItem,
  ScheduleStatus,
} from './types.ts';

type ListSort = 'start' | 'owner' | 'category' | 'status';

export type ListConditions = {
  period?: { from: string; to: string }; // 없으면 전체 기간
  statuses?: OccurrenceStatus[]; // 없으면 전체 상태
  sort: ListSort;
};

// 조회 대상 회차 중 가장 이른 회차와, 대상 회차에 있는 상태 전부. 대상이 없으면 null이다
function judge(
  schedule: ListedSchedule,
  period: ListConditions['period'],
  now: Now,
): { earliest: Occurrence; found: Set<OccurrenceStatus> } | null {
  // BR-05, Q53: 기간이 없어도 2100년 뒤에 시작하는 회차는 없다
  const { from, to } = period ?? { from: '1900-01-01', to: '2100-12-31' };
  const length = daysBetween(schedule.startDate, schedule.endDate);
  // BR-12, Q20: 하루라도 겹치는 회차
  const earliest = findNextOccurrence(schedule, addDays(from, -length - 1));
  if (!earliest || earliest.startDate > to) return null;

  const first = earliest.occurrenceIndex;
  const last = lastIndexOn(schedule, to);
  const completed = new Set(schedule.completedIndexes);
  const found = new Set<OccurrenceStatus>();

  // BR-15, Q41: 건너뛴 순번의 완료 기록은 쓰지 않는다
  const hasDone = schedule.completedIndexes.some(
    (index) => index >= first && index <= last && findOccurrence(schedule, index) !== null,
  );
  if (hasDone) found.add('done');

  // 완료하지 않은 회차는 순번이 커질수록 지연, 진행중, 미시작 순으로만 바뀐다.
  // 그래서 상태가 바뀔 수 있는 지점마다 완료하지 않은 첫 회차 하나만 판정하면 모든 상태를 찾는다.
  const turningPoints = [
    first,
    lastIndexOn(schedule, addDays(now.currentDate, -length - 1)) + 1, // 지연이 아닌 첫 순번
    lastIndexOn(schedule, addDays(now.currentDate, -1)) + 1, // 오늘 이후에 시작
    lastIndexOn(schedule, now.currentDate) + 1, // 내일 이후에 시작
  ];
  for (const point of turningPoints) {
    for (let index = Math.max(point, first); index <= last; index++) {
      if (completed.has(index)) continue;
      const occurrence = findOccurrence(schedule, index);
      if (!occurrence) continue;
      found.add(getOccurrenceStatus(occurrence, schedule.startTime, false, now));
      break;
    }
  }

  // BR-22: 기간이 없으면 반복 일정에는 앞으로의 회차가 항상 있다
  if (!period && schedule.recurrence !== 'none') found.add('notStarted');
  return { earliest, found };
}

const { compare } = new Intl.Collator('ko');

// Q36
const statusOrder: ScheduleStatus[] = ['overdue', 'inProgress', 'notStarted', 'incomplete', 'done'];

// Q31: 종일 일정은 0시이다
const startKey = (item: Pick<ScheduleListItem, 'startDate' | 'startTime'>) => `${item.startDate}T${item.startTime ?? '00:00'}`;

// D-14: '나'가 맨 앞, 나머지는 표시 이름 순
export const compareOwners = (
  a: Pick<ScheduleListItem, 'isMine' | 'owner'>,
  b: Pick<ScheduleListItem, 'isMine' | 'owner'>,
) => Number(b.isMine) - Number(a.isMine) || compare(a.owner.displayName, b.owner.displayName);

// BR-12, Q49: 시작일시, 제목 순. 종일은 0시
export const compareStarts = (
  a: Pick<ScheduleListItem, 'startDate' | 'startTime' | 'title'>,
  b: Pick<ScheduleListItem, 'startDate' | 'startTime' | 'title'>,
) => compare(startKey(a), startKey(b)) || compare(a.title, b.title);

const compareBy: Record<ListSort, (a: ScheduleListItem, b: ScheduleListItem) => number> = {
  start: () => 0,
  owner: compareOwners,
  category: (a, b) => compare(a.categoryName, b.categoryName),
  status: (a, b) => statusOrder.indexOf(a.status) - statusOrder.indexOf(b.status),
};

export function buildScheduleList(
  schedules: ListedSchedule[],
  { period, statuses, sort }: ListConditions,
  now: Now,
): ScheduleListItem[] {
  const items: ScheduleListItem[] = [];
  for (const schedule of schedules) {
    const judged = judge(schedule, period, now);
    if (!judged) continue;
    const { earliest, found } = judged;
    // BR-22, Q45: 상태 필터는 결과에 넣을지만 정하고 날짜와 표시는 바꾸지 않는다
    if (statuses && !statuses.some((status) => found.has(status))) continue;

    const { completedIndexes, ...item } = schedule;
    // Q18, BR-22: 반복 일정은 '미완료' 또는 '완료'로 표시한다
    const [only] = found;
    const status =
      schedule.recurrence === 'none' ? only : found.size === 1 && only === 'done' ? 'done' : 'incomplete';
    items.push({ ...item, startDate: earliest.startDate, endDate: earliest.endDate, status });
  }
  // BR-12, Q49: 모두 오름차순이고, 값이 같으면 시작일시, 제목, id 순이다
  return items.sort((a, b) => compareBy[sort](a, b) || compareStarts(a, b) || a.id - b.id);
}
