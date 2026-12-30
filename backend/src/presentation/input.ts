import { z } from 'zod';
import type { ZodType } from 'zod';
import { AppError } from '../application/errors.ts';
import type { FieldErrors } from '../application/errors.ts';

export const malformedRequest = '요청 형식이 올바르지 않습니다.';

// 화면에서 나지 않는 형식 오류는 칸 이름 없이 답한다 (swagger의 InvalidRequest)
export function parseRequest<T>(schema: ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) throw new AppError('invalidInput', malformedRequest);
  return result.data;
}

// O-05: 칸마다 첫 문구만 담는다. 본문이 객체가 아니면 칸 이름이 없다.
export function parseInput<T>(schema: ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const fieldErrors: FieldErrors = {};
  for (const { path: [field], message } of result.error.issues) {
    if (field === undefined) throw new AppError('invalidInput', malformedRequest);
    fieldErrors[String(field)] ??= message;
  }
  throw new AppError('invalidInput', fieldErrors);
}

export const pathInteger = (min: number, max: number) =>
  z.string().regex(/^(0|[1-9]\d*)$/).transform(Number).pipe(z.int().min(min).max(max));
export const idInput = pathInteger(1, 2_147_483_647);

// D-11, O-06
const emailProblem = '이메일 주소 형식으로 입력하세요.';
export const emailInput = z.string(emailProblem).trim().toLowerCase()
  .pipe(z.email(emailProblem).max(254, emailProblem));

// 규칙과 문구는 domain/에 있으므로 문자열이 아니면 빈 문자열로 본다
export const passwordInput = z.string().catch('');
// D-11, O-06: 표시 이름과 카테고리 이름
export const nameInput = (problem: string, maxLength = 20) =>
  z.string(problem).trim().refine((name) => name !== '' && [...name].length <= maxLength, problem);

const dateMissing = '시작일과 종료일을 고르세요.';
export const dateRange = '날짜를 1900년부터 2100년 사이로 고르세요.';
const timeMissing = '시작 시간과 종료 시간을 모두 입력하거나 모두 비우세요.';
const endBeforeStart = '종료가 시작보다 빠릅니다. 종료 날짜나 시간을 고치세요.';
const recurrenceTooLong = '반복 일정의 기간은 2년까지입니다. 종료일을 앞당기세요.';

const dateInput = z.iso.date().catch(''); // 없거나 실제로 없는 날짜는 고르지 않은 것으로 본다
const timeInput = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullish()
  .transform((time) => time ?? null).catch(''); // null은 비움, ''은 형식이 틀림

// BR-03, D-13, Q54. recurrence의 형식은 일정 입력이 검사한다
export const periodInput = z
  .object({ startDate: dateInput, endDate: dateInput, startTime: timeInput, endTime: timeInput, recurrence: z.unknown().optional() })
  .superRefine(({ startDate, endDate, startTime, endTime, recurrence }, context) => {
    const report = (field: string, message: string) => context.addIssue({ code: 'custom', path: [field], message });
    if (!startDate || !endDate) report(startDate ? 'endDate' : 'startDate', dateMissing);
    for (const [field, date] of Object.entries({ startDate, endDate })) {
      if (date && (date < '1900-01-01' || date > '2100-12-31')) report(field, dateRange);
    }
    if ((startTime !== null || endTime !== null) && !(startTime && endTime)) {
      report(startTime ? 'endTime' : 'startTime', timeMissing);
    }
    if (context.issues.length > 0) return;
    if (endDate + (endTime ?? '') < startDate + (startTime ?? '')) report('endDate', endBeforeStart);
    // 이동해도 변하지 않는 일수로 판정한다. 731일은 윤년이 낀 2년이다
    const days = (Date.parse(endDate) - Date.parse(startDate)) / 86_400_000;
    if (recurrence !== 'none' && days > 731) report('endDate', recurrenceTooLong);
  });
