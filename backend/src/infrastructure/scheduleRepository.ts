import { DatabaseError } from 'pg';
import { categoryNotFound } from '../application/errors.ts';
import type { ScheduleRepository } from '../application/ports.ts';
import type { OwnerCategories, Schedule } from '../application/types.ts';
import type { ListedSchedule } from '../domain/types.ts';
import type { Queryable } from './db.ts';

// L-06: 볼 수 있는 카테고리. $1은 항상 현재 사용자이다
const visibleCategories = `WITH visible_categories AS (
  SELECT id, user_id, name FROM categories WHERE user_id = $1
  UNION ALL
  SELECT c.id, c.user_id, c.name
  FROM share_categories s JOIN categories c ON c.id = s.category_id WHERE s.subscriber_id = $1
)`;
const listedColumns = `s.id, s.title, s.start_date AS "startDate", s.end_date AS "endDate",
  to_char(s.start_time, 'HH24:MI') AS "startTime", to_char(s.end_time, 'HH24:MI') AS "endTime",
  c.name AS "categoryName", s.recurrence,
  json_build_object('displayName', u.display_name, 'email', u.email) AS owner,
  s.user_id = $1 AS "isMine",
  ARRAY(SELECT occurrence_index FROM completions WHERE schedule_id = s.id) AS "completedIndexes"`;
const listedTables = `visible_categories c JOIN schedules s ON s.category_id = c.id JOIN users u ON u.id = s.user_id`;

export function createScheduleRepository(db: Queryable): ScheduleRepository {
  // 저장한 행을 카테고리 이름과 함께 돌려준다
  async function save(statement: string, values: unknown[]): Promise<Schedule> {
    try {
      const { rows } = await db.query<Schedule>(
        `WITH saved AS (${statement})
         SELECT s.id, s.title, s.start_date AS "startDate", s.end_date AS "endDate",
                to_char(s.start_time, 'HH24:MI') AS "startTime", to_char(s.end_time, 'HH24:MI') AS "endTime",
                s.category_id AS "categoryId", c.name AS "categoryName", s.recurrence
         FROM saved s JOIN categories c ON c.id = s.category_id`,
        values,
      );
      return rows[0]!;
    } catch (error) {
      // BR-02: 없는 카테고리, 남의 카테고리, 동시에 삭제된 카테고리가 모두 외래 키에 걸린다
      if (error instanceof DatabaseError && error.constraint === 'schedules_category_id_user_id_fkey') {
        throw categoryNotFound();
      }
      throw error;
    }
  }

  return {
    create: (userId, { categoryId, title, startDate, endDate, startTime, endTime, recurrence }) =>
      save(
        `INSERT INTO schedules (user_id, category_id, title, start_date, end_date, start_time, end_time, recurrence)
         VALUES ($1, COALESCE($2, (SELECT id FROM categories WHERE user_id = $1 AND name = '기본')), $3, $4, $5, $6, $7, $8)
         RETURNING *`,
        [userId, categoryId ?? null, title, startDate, endDate, startTime, endTime, recurrence],
      ),

    async lock(userId, scheduleId) {
      const { rows } = await db.query<Pick<Schedule, 'startDate' | 'endDate' | 'recurrence'>>(
        `SELECT start_date AS "startDate", end_date AS "endDate", recurrence
         FROM schedules WHERE id = $1 AND user_id = $2 FOR UPDATE`,
        [scheduleId, userId],
      );
      return rows[0];
    },

    update: (userId, scheduleId, { categoryId, title, startDate, endDate, startTime, endTime, recurrence }) =>
      save(
        `UPDATE schedules SET category_id = COALESCE($3, (SELECT id FROM categories WHERE user_id = $1 AND name = '기본')),
           title = $4, start_date = $5, end_date = $6, start_time = $7, end_time = $8, recurrence = $9
         WHERE id = $2 AND user_id = $1 RETURNING *`,
        [userId, scheduleId, categoryId ?? null, title, startDate, endDate, startTime, endTime, recurrence],
      ),

    async move(userId, scheduleId, { startDate, endDate }) {
      await db.query('UPDATE schedules SET start_date = $3, end_date = $4 WHERE id = $1 AND user_id = $2', [
        scheduleId,
        userId,
        startDate,
        endDate,
      ]);
    },

    async delete(userId, scheduleId) {
      const { rowCount } = await db.query('DELETE FROM schedules WHERE id = $1 AND user_id = $2', [scheduleId, userId]);
      return rowCount === 1;
    },

    // BR-16
    async addCompletion(scheduleId, occurrenceIndex) {
      const { rowCount } = await db.query(
        'INSERT INTO completions (schedule_id, occurrence_index) VALUES ($1, $2) ON CONFLICT DO NOTHING',
        [scheduleId, occurrenceIndex],
      );
      return rowCount === 1;
    },

    async deleteCompletion(scheduleId, occurrenceIndex) {
      const { rowCount } = await db.query('DELETE FROM completions WHERE schedule_id = $1 AND occurrence_index = $2', [
        scheduleId,
        occurrenceIndex,
      ]);
      return rowCount === 1;
    },

    // BR-07
    async deleteCompletions(scheduleId) {
      await db.query('DELETE FROM completions WHERE schedule_id = $1', [scheduleId]);
    },

    // BR-02, BR-13
    async listVisible(userId, categoryIds) {
      const { rows } = await db.query<ListedSchedule>(
        `${visibleCategories}
         SELECT ${listedColumns} FROM ${listedTables}
         WHERE $2::integer[] IS NULL OR c.id = ANY($2)`,
        [userId, categoryIds ?? null],
      );
      return rows;
    },

    async findVisible(userId, scheduleId) {
      const { rows } = await db.query<ListedSchedule & { categoryId: number }>(
        `${visibleCategories}
         SELECT ${listedColumns}, s.category_id AS "categoryId" FROM ${listedTables}
         WHERE s.id = $2`,
        [userId, scheduleId],
      );
      return rows[0];
    },

    async listVisibleCategories(userId) {
      const { rows } = await db.query<OwnerCategories>(
        `${visibleCategories}
         SELECT json_build_object('displayName', u.display_name, 'email', u.email) AS owner, u.id = $1 AS "isMine",
                json_agg(json_build_object('id', c.id, 'name', c.name) ORDER BY c.name = '기본' DESC, c.id) AS categories
         FROM visible_categories c JOIN users u ON u.id = c.user_id GROUP BY u.id ORDER BY u.id`,
        [userId],
      );
      return rows;
    },

    // BR-17
    async moveToDefault(userId, categoryId) {
      const { rowCount } = await db.query(
        `UPDATE schedules SET category_id = (SELECT id FROM categories WHERE user_id = $1 AND name = '기본') WHERE user_id = $1 AND category_id = $2`,
        [userId, categoryId],
      );
      return rowCount ?? 0;
    },

    async deleteByCategory(userId, categoryId) {
      const { rowCount } = await db.query('DELETE FROM schedules WHERE user_id = $1 AND category_id = $2', [
        userId,
        categoryId,
      ]);
      return rowCount ?? 0;
    },
  };
}
