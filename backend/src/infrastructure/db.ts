import { setTimeout } from 'node:timers/promises';
import { Pool, types } from 'pg';
import type { PoolClient } from 'pg';

// N-06: 기본 설정은 date를 Date로 바꿔 서버 시간대에 따라 날짜가 밀린다.
types.setTypeParser(types.builtins.DATE, (value) => value);
// 시계의 currentAt과 같은 모양(UTC, 밀리초)의 문자열로 받아 그대로 비교한다. (N-05)
types.setTypeParser(types.builtins.TIMESTAMPTZ, (value) =>
  Temporal.Instant.from(value).toString({ smallestUnit: 'millisecond' }),
);

export type Queryable = Pool | PoolClient;

export function createPool(databaseUrl: string): Pool {
  return new Pool({ connectionString: databaseUrl });
}

export async function readServerVersion(pool: Pool): Promise<number> {
  const { rows } = await pool.query<{ serverVersion: number }>(
    `SELECT current_setting('server_version_num')::integer AS "serverVersion"`,
  );
  return rows[0]!.serverVersion;
}

// O-22: 데이터베이스가 응답하지 않아도 3초 안에 끝난다
export async function checkConnection(pool: Pool): Promise<void> {
  const timeout = setTimeout(3_000, undefined, { ref: false }).then(() => {
    throw new Error('데이터베이스가 3초 안에 응답하지 않았습니다.');
  });
  await Promise.race([pool.query('SELECT 1'), timeout]);
}

// L-11
export async function runTransaction<T>(pool: Pool, work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  // 빌린 연결이 끊길 때 error를 듣는 곳이 없으면 서버가 꺼진다. 끊긴 사실은 다음 쿼리의 오류로 안다.
  const ignore = () => {};
  client.on('error', ignore);
  let isBroken = false;
  try {
    await client.query('BEGIN');
    const result = await work(client);
    const { command } = await client.query('COMMIT');
    // work가 SQL 오류를 잡아 삼키면 PostgreSQL은 COMMIT을 오류 없이 ROLLBACK으로 처리한다.
    if (command !== 'COMMIT') throw new Error('트랜잭션이 커밋되지 않고 되돌려졌습니다.');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      isBroken = true;
    }
    throw error;
  } finally {
    // 풀이 자기 처리기를 다시 건 다음에 떼어야 빈틈이 없다.
    client.release(isBroken);
    client.off('error', ignore);
  }
}
