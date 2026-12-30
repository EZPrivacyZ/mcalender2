import { DatabaseError } from 'pg';
import { AppError } from '../application/errors.ts';
import type { CategoryRepository } from '../application/ports.ts';
import type { Category, CategoryDeletion } from '../application/types.ts';
import type { Queryable } from './db.ts';

// BR-18: 이름이 '기본'인 행이 기본 카테고리이다. 구분하는 컬럼은 없다.
const columns = `id, name, name = '기본' AS "isDefault"`;

// 조건에 맞는 share_categories 행의 구독자
const partners = (condition: string) => `COALESCE((SELECT json_agg(json_build_object('displayName', u.display_name, 'email', u.email) ORDER BY u.id)
  FROM share_categories s JOIN users u ON u.id = s.subscriber_id WHERE ${condition}), '[]')`;

export function createCategoryRepository(db: Queryable): CategoryRepository {
  return {
    // BR-04
    async create(userId, name) {
      try {
        const { rows } = await db.query<Category>(
          `INSERT INTO categories (user_id, name) VALUES ($1, $2) RETURNING ${columns}`,
          [userId, name],
        );
        return rows[0]!;
      } catch (error) {
        // 먼저 조회하지 않고 고유 제약으로 판정해야 동시에 온 추가도 하나만 성공한다. (C-06, N-12)
        if (error instanceof DatabaseError && error.constraint === 'categories_user_id_name_key') {
          throw new AppError('conflict', { name: '이미 있는 카테고리입니다. 다른 이름을 입력하세요.' });
        }
        throw error;
      }
    },
    // BR-02
    async list(userId) {
      const { rows } = await db.query<Category>(
        `SELECT ${columns} FROM categories WHERE user_id = $1 ORDER BY "isDefault" DESC, id`,
        [userId],
      );
      return rows;
    },
    // 한 시점의 값이 되도록 SQL 한 문장으로 읽는다
    async findDeletion(userId, categoryId) {
      const { rows } = await db.query<CategoryDeletion>(
        `SELECT (SELECT count(*) FROM schedules WHERE category_id = c.id)::integer AS "scheduleCount",
           ${partners('s.category_id = c.id')} AS "sharedWith",
           ${partners(`s.category_id = c.id AND NOT EXISTS (SELECT 1 FROM share_categories o
             WHERE o.owner_id = s.owner_id AND o.subscriber_id = s.subscriber_id AND o.category_id <> c.id)`)} AS "endsShareWith",
           ${partners(`s.category_id = (SELECT id FROM categories WHERE user_id = c.user_id AND name = '기본')`)} AS "defaultSharedWith"
         FROM categories c WHERE c.id = $1 AND c.user_id = $2`,
        [categoryId, userId],
      );
      return rows[0];
    },
    async lock(userId, categoryId) {
      const { rows } = await db.query<{ isDefault: boolean }>(
        `SELECT name = '기본' AS "isDefault" FROM categories WHERE id = $1 AND user_id = $2 FOR UPDATE`,
        [categoryId, userId],
      );
      return rows[0];
    },
    async delete(userId, categoryId) {
      try {
        await db.query('DELETE FROM categories WHERE id = $1 AND user_id = $2', [categoryId, userId]);
      } catch (error) {
        // BR-17: 일정이 남은 카테고리는 외래 키가 막는다. 일정 수를 따로 세지 않는다
        if (error instanceof DatabaseError && error.constraint === 'schedules_category_id_user_id_fkey') {
          throw new AppError('invalidInput', '소속 일정의 처리 방법을 고르세요.');
        }
        throw error;
      }
    },
  };
}
