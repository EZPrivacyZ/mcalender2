export type Recurrence = 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly';

// 도메인 5.1: 회차 하나의 진행 상태
export type OccurrenceStatus = 'overdue' | 'inProgress' | 'notStarted' | 'done';

// BR-22: 목록 한 건의 상태. 'incomplete'는 반복 일정에만 쓴다
export type ScheduleStatus = OccurrenceStatus | 'incomplete';

// BR-06: 반복 일정도 한 건이며, 날짜는 첫 회차의 기간이다
export type Schedule = {
  id: number;
  title: string;
  startDate: string;
  endDate: string;
  startTime: string | null;
  endTime: string | null;
  categoryId: number;
  categoryName: string;
  recurrence: Recurrence;
};

export type Occurrence = {
  occurrenceIndex: number;
  startDate: string;
  endDate: string;
};

// swagger의 ScheduleListItem과 같은 모양
export type ScheduleListItem = Omit<Schedule, 'categoryId'> & {
  status: ScheduleStatus;
  owner: { displayName: string; email: string };
  isMine: boolean;
};

// 목록 판정의 입력. 날짜는 첫 회차의 기간, completedIndexes는 완료 기록의 순번 전부
export type ListedSchedule = Omit<ScheduleListItem, 'status'> & { completedIndexes: number[] };
