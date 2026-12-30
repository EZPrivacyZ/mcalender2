import { DatabaseError } from 'pg';
import { AppError } from '../application/errors.ts';
import type { UserRepository } from '../application/ports.ts';
import type { Account } from '../application/types.ts';
import type { Queryable } from './db.ts';

export function createUserRepository(db: Queryable): UserRepository {
  return {
    async create({ email, displayName, passwordHash }) {
      try {
        const { rows } = await db.query<{ id: number }>(
          'INSERT INTO users (email, display_name, password_hash) VALUES ($1, $2, $3) RETURNING id',
          [email, displayName, passwordHash],
        );
        return rows[0]!.id;
      } catch (error) {
        // 먼저 조회하지 않고 고유 제약으로 판정해야 동시에 온 가입도 하나만 성공한다. (C-06, N-12)
        if (error instanceof DatabaseError && error.constraint === 'users_email_key') {
          throw new AppError('conflict', { email: '이미 가입된 이메일입니다. 로그인하거나 다른 이메일을 입력하세요.' });
        }
        throw error;
      }
    },
    async findByEmail(email) {
      const { rows } = await db.query<{ id: number; passwordHash: string }>(
        'SELECT id, password_hash AS "passwordHash" FROM users WHERE email = $1',
        [email],
      );
      return rows[0];
    },
    async findAccount(userId) {
      const { rows } = await db.query<Account>(
        'SELECT email, display_name AS "displayName", is_admin AS "isAdmin" FROM users WHERE id = $1',
        [userId],
      );
      return rows[0];
    },
    async findPasswordHash(userId) {
      const { rows } = await db.query<{ passwordHash: string }>(
        'SELECT password_hash AS "passwordHash" FROM users WHERE id = $1',
        [userId],
      );
      return rows[0]?.passwordHash;
    },
    async changePasswordHash(userId, currentHash, newHash) {
      const { rowCount } = await db.query('UPDATE users SET password_hash = $3 WHERE id = $1 AND password_hash = $2', [
        userId,
        currentHash,
        newHash,
      ]);
      return rowCount === 1;
    },
    async lockIfPasswordHash(userId, passwordHash) {
      const { rowCount } = await db.query('SELECT id FROM users WHERE id = $1 AND password_hash = $2 FOR SHARE', [
        userId,
        passwordHash,
      ]);
      return rowCount === 1;
    },
  };
}
