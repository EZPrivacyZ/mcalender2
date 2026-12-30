export function addDays(date: string, days: number): string {
  return Temporal.PlainDate.from(date).add({ days }).toString();
}

export function daysBetween(from: string, to: string): number {
  return Temporal.PlainDate.from(from).until(to, { largestUnit: 'days' }).days;
}

// BR-05: 결과 달에 같은 '일'이 없으면 마지막 날로 당기지 않고 null이다
export function addMonths(date: string, months: number): string | null {
  const start = Temporal.PlainDate.from(date);
  const result = start.add({ months });
  return result.day === start.day ? result.toString() : null;
}

// from <= to일 때의 꽉 찬 개월 수
export function monthsBetween(from: string, to: string): number {
  const start = Temporal.PlainDate.from(from);
  const end = Temporal.PlainDate.from(to);
  const months = (end.year - start.year) * 12 + end.month - start.month;
  return end.day < start.day ? months - 1 : months;
}
