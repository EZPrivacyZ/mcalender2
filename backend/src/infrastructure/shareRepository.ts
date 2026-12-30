import { DatabaseError } from 'pg';
import { AppError, categoryNotFound } from '../application/errors.ts';
import type { ShareRepository } from '../application/ports.ts';
import type { Shares } from '../application/types.ts';
import type { Queryable } from './db.ts';

export function createShareRepository(db: Queryable): ShareRepository {
  return {
    // 나눠 읽으면 그 사이에 승인한 것이 어느 목록에도 없을 수 있어 SQL 한 문장으로 읽는다
    async list(userId) {
      const { rows } = await db.query<Shares>(
        `SELECT
           COALESCE((SELECT json_agg(json_build_object('id', r.id,
               'subscriber', json_build_object('displayName', u.display_name, 'email', u.email), 'reason', r.reason) ORDER BY r.id DESC)
             FROM share_requests r JOIN users u ON u.id = r.subscriber_id
             WHERE r.owner_id = $1 AND r.status = 'pending'), '[]') AS "receivedRequests",
           COALESCE((SELECT json_agg(json_build_object('id', r.id,
               'owner', json_build_object('displayName', u.display_name, 'email', u.email), 'reason', r.reason, 'status', r.status) ORDER BY r.id DESC)
             FROM share_requests r JOIN users u ON u.id = r.owner_id
             WHERE r.subscriber_id = $1), '[]') AS "sentRequests",
           COALESCE((SELECT json_agg(p ORDER BY p."userId") FROM (
             SELECT u.id AS "userId", u.display_name AS "displayName", u.email,
                    json_agg(c.name ORDER BY c.name = '기본' DESC, c.id) AS "categoryNames"
             FROM share_categories s JOIN users u ON u.id = s.subscriber_id JOIN categories c ON c.id = s.category_id
             WHERE s.owner_id = $1 GROUP BY u.id) p), '[]') AS subscribers,
           COALESCE((SELECT json_agg(p ORDER BY p."userId") FROM (
             SELECT u.id AS "userId", u.display_name AS "displayName", u.email,
                    json_agg(c.name ORDER BY c.name = '기본' DESC, c.id) AS "categoryNames"
             FROM share_categories s JOIN users u ON u.id = s.owner_id JOIN categories c ON c.id = s.category_id
             WHERE s.subscriber_id = $1 GROUP BY u.id) p), '[]') AS owners`,
        [userId],
      );
      return rows[0]!;
    },

    async createRequest(ownerId, subscriberId, reason) {
      try {
        const { rows } = await db.query<{ id: number }>(
          'INSERT INTO share_requests (owner_id, subscriber_id, reason) VALUES ($1, $2, $3) RETURNING id',
          [ownerId, subscriberId, reason],
        );
        return rows[0]!.id;
      } catch (error) {
        // 먼저 조회하지 않고 고유 인덱스로 판정해야 동시에 온 요청도 하나만 성공한다. (C-06, Q27)
        if (error instanceof DatabaseError && error.constraint === 'share_requests_pending_key') {
          throw new AppError('conflict', { email: '이 상대에게 보낸 요청이 대기 중입니다. 승인이나 거절을 기다리세요.' });
        }
        throw error;
      }
    },

    async hasShare(ownerId, subscriberId) {
      const { rowCount } = await db.query(
        'SELECT 1 FROM share_categories WHERE owner_id = $1 AND subscriber_id = $2 LIMIT 1',
        [ownerId, subscriberId],
      );
      return rowCount === 1;
    },

    async handleRequest(ownerId, requestId, status) {
      const { rows } = await db.query<{ subscriberId: number }>(
        `UPDATE share_requests SET status = $3 WHERE id = $1 AND owner_id = $2 AND status = 'pending' RETURNING subscriber_id AS "subscriberId"`,
        [requestId, ownerId, status],
      );
      return rows[0]?.subscriberId;
    },

    async hasReceivedRequest(ownerId, requestId) {
      const { rowCount } = await db.query('SELECT 1 FROM share_requests WHERE id = $1 AND owner_id = $2', [
        requestId,
        ownerId,
      ]);
      return rowCount === 1;
    },

    async addCategories(ownerId, subscriberId, categoryIds) {
      try {
        await db.query(
          'INSERT INTO share_categories (category_id, subscriber_id, owner_id) SELECT unnest($1::integer[]), $2, $3',
          [categoryIds, subscriberId, ownerId],
        );
      } catch (error) {
        // BR-09: 없는 카테고리, 남의 카테고리, 방금 삭제된 카테고리가 모두 외래 키에 걸린다
        if (error instanceof DatabaseError && error.constraint === 'share_categories_category_id_owner_id_fkey') {
          throw categoryNotFound();
        }
        throw error;
      }
    },

    async end(ownerId, subscriberId) {
      const { rowCount } = await db.query('DELETE FROM share_categories WHERE owner_id = $1 AND subscriber_id = $2', [
        ownerId,
        subscriberId,
      ]);
      return (rowCount ?? 0) > 0;
    },
  };
}
