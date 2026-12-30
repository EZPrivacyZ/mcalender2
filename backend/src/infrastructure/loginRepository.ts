import type { CurrentLogin, LockedLogin, LoginRepository } from '../application/ports.ts';
import type { Queryable } from './db.ts';

export function createLoginRepository(db: Queryable): LoginRepository {
  return {
    async create({ userId, refreshTokenHash, expiresAt }) {
      const { rows } = await db.query<{ id: number }>(
        'INSERT INTO logins (user_id, refresh_token_hash, expires_at) VALUES ($1, $2, $3) RETURNING id',
        [userId, refreshTokenHash, expiresAt],
      );
      return rows[0]!.id;
    },
    async lockByRefreshTokenHash(refreshTokenHash) {
      const { rows } = await db.query<LockedLogin>(
        `SELECT id, user_id AS "userId", refresh_token_hash = $1 AS "isCurrentToken",
                rotated_at AS "rotatedAt", expires_at AS "expiresAt"
         FROM logins
         WHERE refresh_token_hash = $1 OR previous_refresh_token_hash = $1
         FOR UPDATE`,
        [refreshTokenHash],
      );
      return rows[0];
    },
    async rotate(loginId, { refreshTokenHash, rotatedAt, expiresAt }) {
      await db.query(
        `UPDATE logins SET previous_refresh_token_hash = refresh_token_hash,
                refresh_token_hash = $2, rotated_at = $3, expires_at = $4
         WHERE id = $1`,
        [loginId, refreshTokenHash, rotatedAt, expiresAt],
      );
    },
    async delete(loginId) {
      await db.query('DELETE FROM logins WHERE id = $1', [loginId]);
    },
    async deleteByRefreshTokenHash(refreshTokenHash) {
      const { rows } = await db.query<CurrentLogin>(
        `DELETE FROM logins WHERE refresh_token_hash = $1 OR previous_refresh_token_hash = $1
         RETURNING user_id AS "userId", id AS "loginId"`,
        [refreshTokenHash],
      );
      return rows[0];
    },
    async deleteExpired(userId, currentAt) {
      await db.query('DELETE FROM logins WHERE user_id = $1 AND expires_at <= $2', [userId, currentAt]);
    },
    async deleteOthers(userId, loginId) {
      await db.query('DELETE FROM logins WHERE user_id = $1 AND id <> $2', [userId, loginId]);
    },
  };
}
