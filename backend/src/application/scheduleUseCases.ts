import { addDays, daysBetween } from '../domain/dates.ts';
import { findNextOccurrence, findOccurrence, listOccurrences, moveFirstOccurrence } from '../domain/recurrence.ts';
import { buildScheduleList, compareOwners, compareStarts, type ListConditions } from '../domain/scheduleList.ts';
import { getOccurrenceStatus } from '../domain/status.ts';
import { AppError } from './errors.ts';
import { logEvent } from './log.ts';
import type { Clock, Repositories, ScheduleInput, ScheduleRepository, Transaction } from './ports.ts';
import type {
  CalendarOccurrence,
  MovedSchedule,
  OwnerCategories,
  Schedule,
  ScheduleDetail,
  ScheduleListItem,
} from './types.ts';

export type ScheduleUseCases = {
  createSchedule(userId: number, input: ScheduleInput): Promise<Schedule>;
  updateSchedule(userId: number, scheduleId: number, input: ScheduleInput, confirmRecurrenceChange: boolean): Promise<Schedule>;
  deleteSchedule(userId: number, scheduleId: number): Promise<void>;
  completeOccurrence(userId: number, scheduleId: number, occurrenceIndex: number): Promise<void>;
  uncompleteOccurrence(userId: number, scheduleId: number, occurrenceIndex: number): Promise<void>;
  moveSchedule(userId: number, scheduleId: number, input: { days: number; occurrenceIndex: number }): Promise<MovedSchedule>;
  listSchedules(userId: number, conditions: ListConditions & { categoryIds?: number[] }): Promise<ScheduleListItem[]>;
  getCalendar(userId: number, input: { from: string; to: string; categoryIds?: number[] }): Promise<CalendarOccurrence[]>;
  getSchedule(userId: number, scheduleId: number, occurrenceIndex?: number): Promise<ScheduleDetail>;
  listOwnerCategories(userId: number): Promise<OwnerCategories[]>;
};

// BR-02: 남의 일정, 없는 일정, 없는 회차는 같은 404이다
const scheduleNotFound = () => new AppError('notFound', '일정을 찾을 수 없습니다. 삭제되었거나 공유가 끝났습니다.');

async function lockSchedule(schedules: ScheduleRepository, userId: number, scheduleId: number) {
  const schedule = await schedules.lock(userId, scheduleId);
  if (!schedule) throw scheduleNotFound();
  return schedule;
}

export function createScheduleUseCases(deps: {
  repositories: Repositories;
  transaction: Transaction;
  clock: Clock;
}): ScheduleUseCases {
  const { repositories, transaction, clock } = deps;

  // BR-16. 이동과 주기 변경이 확인과 저장 사이에 끼지 않도록 일정을 잠근다. (Q41)
  const changeCompletion = (
    userId: number,
    scheduleId: number,
    occurrenceIndex: number,
    change: 'addCompletion' | 'deleteCompletion',
  ) =>
    transaction(async ({ schedules }) => {
      const schedule = await lockSchedule(schedules, userId, scheduleId);
      if (!findOccurrence(schedule, occurrenceIndex)) throw scheduleNotFound();
      return schedules[change](scheduleId, occurrenceIndex);
    });

  return {
    // BR-12, BR-13, BR-22
    async listSchedules(userId, { categoryIds, ...conditions }) {
      const schedules = await repositories.schedules.listVisible(userId, categoryIds);
      return buildScheduleList(schedules, conditions, clock.now());
    },

    // BR-05, BR-06, BR-12
    async getCalendar(userId, { from, to, categoryIds }) {
      if (daysBetween(from, to) > 41) {
        throw new AppError('invalidInput', '캘린더는 한 번에 42일까지 조회할 수 있습니다.');
      }
      const schedules = await repositories.schedules.listVisible(userId, categoryIds);
      const now = clock.now();
      const occurrences = schedules.flatMap(({ id, completedIndexes, startDate, endDate, ...schedule }) => {
        const completed = new Set(completedIndexes);
        return listOccurrences({ startDate, endDate, recurrence: schedule.recurrence }, from, to).map((occurrence) => ({
          ...schedule,
          ...occurrence,
          scheduleId: id,
          status: getOccurrenceStatus(occurrence, schedule.startTime, completed.has(occurrence.occurrenceIndex), now),
        }));
      });
      return occurrences.sort((a, b) => compareStarts(a, b) || a.scheduleId - b.scheduleId);
    },

    // BR-02, BR-06
    async getSchedule(userId, scheduleId, occurrenceIndex) {
      const found = await repositories.schedules.findVisible(userId, scheduleId);
      if (!found) throw scheduleNotFound();
      const { completedIndexes, ...schedule } = found;
      const index = occurrenceIndex ?? (schedule.recurrence === 'none' ? 0 : undefined);
      if (index === undefined) return { ...schedule, occurrence: null };
      const occurrence = findOccurrence(schedule, index);
      if (!occurrence) throw scheduleNotFound();
      const status = getOccurrenceStatus(occurrence, schedule.startTime, completedIndexes.includes(index), clock.now());
      return { ...schedule, occurrence: { ...occurrence, status } };
    },

    // D-14
    async listOwnerCategories(userId) {
      return (await repositories.schedules.listVisibleCategories(userId)).sort(compareOwners);
    },

    async createSchedule(userId, input) {
      // SQL 하나라 쿼리가 끝나면 이미 커밋된 것이다.
      const schedule = await repositories.schedules.create(userId, input);
      logEvent('scheduleCreated', { userId, scheduleId: schedule.id });
      return schedule;
    },

    async updateSchedule(userId, scheduleId, input, confirmRecurrenceChange) {
      const result = await transaction(async ({ schedules }) => {
        const saved = await lockSchedule(schedules, userId, scheduleId);
        // BR-07: 주기를 바꾸면 완료 기록을 지우므로 확인을 받는다
        const recurrenceChanged = saved.recurrence !== input.recurrence;
        if (recurrenceChanged && !confirmRecurrenceChange) {
          throw new AppError('conflict', '저장된 반복 주기와 다릅니다. 일정을 다시 열어 확인하세요.');
        }
        const schedule = await schedules.update(userId, scheduleId, input);
        if (recurrenceChanged) await schedules.deleteCompletions(scheduleId);
        return { schedule, recurrenceChanged };
      });
      logEvent('scheduleUpdated', { userId, scheduleId, recurrenceChanged: result.recurrenceChanged });
      return result.schedule;
    },

    async deleteSchedule(userId, scheduleId) {
      if (!(await repositories.schedules.delete(userId, scheduleId))) throw scheduleNotFound();
      logEvent('scheduleDeleted', { userId, scheduleId });
    },

    async completeOccurrence(userId, scheduleId, occurrenceIndex) {
      if (await changeCompletion(userId, scheduleId, occurrenceIndex, 'addCompletion')) {
        logEvent('occurrenceCompleted', { userId, scheduleId, occurrenceIndex });
      }
    },

    async uncompleteOccurrence(userId, scheduleId, occurrenceIndex) {
      if (await changeCompletion(userId, scheduleId, occurrenceIndex, 'deleteCompletion')) {
        logEvent('occurrenceUncompleted', { userId, scheduleId, occurrenceIndex });
      }
    },

    // BR-15
    async moveSchedule(userId, scheduleId, { days, occurrenceIndex }) {
      const moved = await transaction(async ({ schedules }) => {
        const schedule = await lockSchedule(schedules, userId, scheduleId);
        const dragged = findOccurrence(schedule, occurrenceIndex);
        if (!dragged) throw scheduleNotFound();
        const droppedDate = addDays(dragged.startDate, days);
        const dates = moveFirstOccurrence(schedule, days);
        // D-13
        if (dates.startDate < '1900-01-01' || dates.endDate > '2100-12-31' || droppedDate > '2100-12-31') {
          throw new AppError('invalidInput', '날짜를 1900년부터 2100년 사이로 고르세요.');
        }
        await schedules.move(userId, scheduleId, dates);
        const movedSchedule = { ...schedule, ...dates };
        const next = findNextOccurrence(movedSchedule, droppedDate);
        return {
          startDate: dates.startDate,
          droppedDate,
          hasOccurrence: findNextOccurrence(movedSchedule, addDays(droppedDate, -1))?.startDate === droppedDate,
          // Q53: findNextOccurrence는 2100년 뒤도 구한다
          nextOccurrenceDate: next && next.startDate <= '2100-12-31' ? next.startDate : null,
        };
      });
      logEvent('scheduleMoved', { userId, scheduleId, days });
      return moved;
    },
  };
}
