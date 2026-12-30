import type { Occurrence, OccurrenceStatus } from './types.ts';

export type Now = { currentDate: string; currentTime: string }; // '2027-01-08', '09:00' (한국)

// 도메인 5.1, Q2, Q31: 위에서부터 먼저 맞는 상태 하나. 종일 일정은 시작일 0시에 시작한다
export function getOccurrenceStatus(
  occurrence: Pick<Occurrence, 'startDate' | 'endDate'>,
  startTime: string | null,
  isCompleted: boolean,
  now: Now,
): OccurrenceStatus {
  if (isCompleted) return 'done';
  if (occurrence.endDate < now.currentDate) return 'overdue';
  const notStarted =
    `${occurrence.startDate}T${startTime ?? '00:00'}` > `${now.currentDate}T${now.currentTime}`;
  return notStarted ? 'notStarted' : 'inProgress';
}
