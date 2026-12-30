import type { Clock } from '../application/ports.ts';

export function createClock(readInstant: () => Temporal.Instant = Temporal.Now.instant): Clock {
  return {
    now() {
      const instant = readInstant();
      // N-07: 서버의 시간대 설정에 의존하지 않는다.
      const korean = instant.toZonedDateTimeISO('Asia/Seoul');
      return {
        currentDate: korean.toPlainDate().toString(),
        currentTime: korean.toPlainTime().toString({ smallestUnit: 'minute' }),
        currentAt: instant.toString({ smallestUnit: 'millisecond' }),
      };
    },
  };
}
