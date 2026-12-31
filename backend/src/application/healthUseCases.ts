import { logError } from './log.ts';
import type { ConnectionCheck } from './ports.ts';
import type { Health } from './types.ts';

export type HealthUseCases = { getHealth(): Promise<Health> };

// O-22: 외부 API나 다른 백엔드를 연동하면 checks에 추가한다
export function createHealthUseCases({ checkDatabase }: { checkDatabase: ConnectionCheck }): HealthUseCases {
  return {
    async getHealth() {
      try {
        await checkDatabase();
        return { status: 'ok', checks: { database: 'ok' } };
      } catch (error) {
        logError(error);
        return { status: 'error', checks: { database: 'error' } };
      }
    },
  };
}
