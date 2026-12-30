import { AppError, loginRequired } from './errors.ts';
import type { Repositories } from './ports.ts';
import type { Stats } from './types.ts';

export type AdminUseCases = { getStats(userId: number): Promise<Stats> };

const userCountTarget = 1000;
const averageScheduleCountTarget = 10;

export function createAdminUseCases({ repositories }: { repositories: Repositories }): AdminUseCases {
  return {
    async getStats(userId) {
      const account = await repositories.users.findAccount(userId);
      if (!account) throw loginRequired();
      // BR-24
      if (!account.isAdmin) throw new AppError('forbidden', '관리자만 볼 수 있는 화면입니다.');
      const { userCount, scheduleCount } = await repositories.stats.count();
      return {
        userCount,
        userCountTarget,
        averageScheduleCount: Math.round((scheduleCount * 100) / userCount) / 100,
        averageScheduleCountTarget,
      };
    },
  };
}
