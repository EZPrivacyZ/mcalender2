import { Router } from 'express';
import { z } from 'zod';
import type { ZodType } from 'zod';
import type { CurrentLogin } from '../../application/ports.ts';
import type { ScheduleUseCases } from '../../application/scheduleUseCases.ts';
import type {
  CalendarOccurrence,
  MovedSchedule,
  OwnerCategories,
  Schedule,
  ScheduleDetail,
  ScheduleListItem,
} from '../../application/types.ts';
import {
  dateRange,
  idInput,
  malformedRequest,
  nameInput,
  parseInput,
  parseRequest,
  pathInteger,
  periodInput,
} from '../input.ts';

const scheduleParams = z.object({ id: idInput });
const occurrenceParams = z.object({ id: idInput, occurrenceIndex: pathInteger(0, 73_413) });
const moveInput = z.object({
  days: z.int().min(-73_413).max(73_413),
  occurrenceIndex: z.int().min(0).max(73_413),
});

// 두 쪽을 따로 검사해 제목이 틀려도 기간 오류를 함께 알린다. extend로 합치면 그렇게 되지 않는다
const scheduleInput = z.object({
  title: nameInput('제목을 1~100자로 입력하세요.', 100),
  categoryId: z.int32(malformedRequest).min(1, malformedRequest).optional(),
  recurrence: z.enum(['none', 'daily', 'weekly', 'monthly', 'yearly'], malformedRequest),
}).and(periodInput);
const updateScheduleInput = scheduleInput.and(z.object({ confirmRecurrenceChange: z.boolean().catch(false) }));

// 쉼표로 이은 쿼리 값
const separated = <T>(item: ZodType<T, string>) =>
  z.string().transform((value) => value.split(',')).pipe(z.array(item));
const categoryIds = separated(idInput).optional();
const listQuery = z.object({
  categoryIds,
  statuses: separated(z.enum(['overdue', 'inProgress', 'notStarted', 'done'])).optional(),
  sort: z.enum(['start', 'owner', 'category', 'status']).default('start'),
});
const calendarQuery = z.object({ categoryIds });
const scheduleQuery = z.object({ occurrenceIndex: pathInteger(0, 73_413).optional() });

const periodMissing = '기간의 시작일과 종료일을 모두 입력하세요.';
const queryDate = z.iso.date().catch('');
const periodQuery = z.object({ from: queryDate, to: queryDate }).superRefine(({ from, to }, context) => {
  const report = (field: string, message: string) => context.addIssue({ code: 'custom', path: [field], message });
  if (!from || !to) report(from ? 'to' : 'from', periodMissing);
  for (const [field, date] of Object.entries({ from, to })) {
    if (date && (date < '1900-01-01' || date > '2100-12-31')) report(field, dateRange);
  }
  if (context.issues.length === 0 && to < from) report('to', '기간의 종료일을 시작일 이후로 고치세요.');
});

export function createCalendarRouter(useCases: ScheduleUseCases): Router {
  const router = Router();

  router.get('/calendar', async (req, res) => {
    const { categoryIds } = parseRequest(calendarQuery, req.query);
    const period = parseInput(periodQuery, req.query);
    const { userId }: CurrentLogin = res.locals.login;
    res.json((await useCases.getCalendar(userId, { ...period, categoryIds })) satisfies CalendarOccurrence[]);
  });

  router.get('/filters', async (_req, res) => {
    const { userId }: CurrentLogin = res.locals.login;
    res.json((await useCases.listOwnerCategories(userId)) satisfies OwnerCategories[]);
  });

  return router;
}

export function createScheduleRouter(useCases: ScheduleUseCases): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    const conditions = parseRequest(listQuery, req.query);
    const { from, to } = req.query;
    // 둘 다 없을 때만 전체 기간이다
    const period = from === undefined && to === undefined ? undefined : parseInput(periodQuery, req.query);
    const { userId }: CurrentLogin = res.locals.login;
    res.json((await useCases.listSchedules(userId, { ...conditions, period })) satisfies ScheduleListItem[]);
  });

  router.get('/:id', async (req, res) => {
    const { id } = parseRequest(scheduleParams, req.params);
    const { occurrenceIndex } = parseRequest(scheduleQuery, req.query);
    const { userId }: CurrentLogin = res.locals.login;
    res.json((await useCases.getSchedule(userId, id, occurrenceIndex)) satisfies ScheduleDetail);
  });

  router.post('/', async (req, res) => {
    const input = parseInput(scheduleInput, req.body);
    const { userId }: CurrentLogin = res.locals.login;
    res.status(201).json((await useCases.createSchedule(userId, input)) satisfies Schedule);
  });

  router.put('/:id', async (req, res) => {
    const { id } = parseRequest(scheduleParams, req.params);
    const { confirmRecurrenceChange, ...input } = parseInput(updateScheduleInput, req.body);
    const { userId }: CurrentLogin = res.locals.login;
    res.json((await useCases.updateSchedule(userId, id, input, confirmRecurrenceChange)) satisfies Schedule);
  });

  router.delete('/:id', async (req, res) => {
    const { id } = parseRequest(scheduleParams, req.params);
    const { userId }: CurrentLogin = res.locals.login;
    await useCases.deleteSchedule(userId, id);
    res.status(204).end();
  });

  router.put('/:id/completions/:occurrenceIndex', async (req, res) => {
    const { id, occurrenceIndex } = parseRequest(occurrenceParams, req.params);
    const { userId }: CurrentLogin = res.locals.login;
    await useCases.completeOccurrence(userId, id, occurrenceIndex);
    res.status(204).end();
  });

  router.delete('/:id/completions/:occurrenceIndex', async (req, res) => {
    const { id, occurrenceIndex } = parseRequest(occurrenceParams, req.params);
    const { userId }: CurrentLogin = res.locals.login;
    await useCases.uncompleteOccurrence(userId, id, occurrenceIndex);
    res.status(204).end();
  });

  router.post('/:id/move', async (req, res) => {
    const { id } = parseRequest(scheduleParams, req.params);
    const input = parseRequest(moveInput, req.body);
    const { userId }: CurrentLogin = res.locals.login;
    res.json((await useCases.moveSchedule(userId, id, input)) satisfies MovedSchedule);
  });

  return router;
}
