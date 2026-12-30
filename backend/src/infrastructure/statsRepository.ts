import type { StatsRepository } from '../application/ports.ts';
import type { Queryable } from './db.ts';

export function createStatsRepository(db: Queryable): StatsRepository {
  return {
    // 한 문장에서 세어 같은 시점의 값이 되게 한다
    async count() {
      const { rows } = await db.query<{ userCount: number; scheduleCount: number }>(
        `SELECT (SELECT count(*) FROM users)::integer AS "userCount",
                (SELECT count(*) FROM schedules)::integer AS "scheduleCount"`,
      );
      return rows[0]!;
    },
  };
}
