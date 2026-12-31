import type { DateParts } from './ko.ts';
import { t } from './settings.ts';

// N-07: 브라우저의 시간대와 관계없이 한국 날짜를 쓴다. sv-SE의 날짜 형식이 YYYY-MM-DD이다
const koreaDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' });

export function today(now: Date = new Date()): string {
  return koreaDate.format(now);
}

export const MIN_DATE = '1900-01-01';
export const MAX_DATE = '2100-12-31';

const DAY = 86_400_000;

// 'YYYY-MM-DD'는 UTC 자정으로 읽히므로 날짜 계산에 기기의 시간대가 섞이지 않는다 (N-06)
export function addDays(date: string, days: number): string {
  return new Date(Date.parse(date) + days * DAY).toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return (Date.parse(to) - Date.parse(from)) / DAY;
}

// 0 = 일요일
export function dayOfWeek(date: string): number {
  return new Date(date).getUTCDay();
}

export function clampDate(date: string): string {
  return date < MIN_DATE ? MIN_DATE : date > MAX_DATE ? MAX_DATE : date;
}

function isThisYear(date: string): boolean {
  return date.slice(0, 4) === today().slice(0, 4);
}

function partsOf(date: string): DateParts {
  const [year, month, day] = date.split('-').map(Number);
  return { year, month, day, weekday: dayOfWeek(date) };
}

// 올해가 아닌 날짜에만 연도를 적는다
const yearOf = (date: string) => (isThisYear(date) ? null : Number(date.slice(0, 4)));

export function formatDate(date: string): string {
  return t.date.short(yearOf(date), partsOf(date));
}

export function formatPeriod({ startDate, endDate, startTime, endTime }: {
  startDate: string; endDate: string; startTime: string | null; endTime: string | null;
}): string {
  const start = formatDate(startDate) + (startTime === null ? '' : ` ${startTime}`);
  if (startDate !== endDate) return t.date.range(start, formatDate(endDate) + (endTime === null ? '' : ` ${endTime}`));
  return startTime === null || endTime === null ? start : `${formatDate(startDate)} ${t.date.times(startTime, endTime)}`;
}

export function formatMonthDay(date: string): string {
  return t.date.monthDay(yearOf(date), partsOf(date));
}

// 캘린더의 제목
export function formatMonth(month: string): string {
  const [year, number] = month.split('-').map(Number);
  return t.date.month(year, number);
}

export function formatDateRange(from: string, to: string): string {
  return from === to ? t.date.full(partsOf(from)) : t.date.week(partsOf(from), partsOf(to));
}

export function formatColumn(date: string): string {
  return t.date.column(partsOf(date));
}
