import { AppError } from './errors.ts';
import { logEvent } from './log.ts';
import type { Repositories, ShareRepository, Transaction } from './ports.ts';
import type { Shares } from './types.ts';

export type ShareUseCases = {
  listShares(userId: number): Promise<Shares>;
  requestShare(userId: number, input: { email: string; reason: string }): Promise<void>;
  approveRequest(userId: number, requestId: number, categoryIds: number[]): Promise<void>;
  rejectRequest(userId: number, requestId: number): Promise<void>;
  stopSharing(userId: number, subscriberId: number): Promise<void>; // 소유자
  unsubscribe(userId: number, ownerId: number): Promise<void>; // 구독자
};

// BR-08: 내가 받은 요청이면 이미 처리한 것이고, 아니면 없는 것과 같다
async function unhandled(shares: ShareRepository, ownerId: number, requestId: number): Promise<AppError> {
  return (await shares.hasReceivedRequest(ownerId, requestId))
    ? new AppError('conflict', '이미 처리한 요청입니다.')
    : new AppError('notFound', '공유 요청을 찾을 수 없습니다.');
}

export function createShareUseCases(deps: { repositories: Repositories; transaction: Transaction }): ShareUseCases {
  const { repositories, transaction } = deps;

  // BR-10: 그 방향의 공유만 끝내고 요청의 상태는 바꾸지 않는다
  const end = async (ownerId: number, subscriberId: number) => {
    if (!(await repositories.shares.end(ownerId, subscriberId))) {
      throw new AppError('notFound', '진행 중인 공유를 찾을 수 없습니다. 이미 끝났을 수 있습니다.');
    }
  };

  return {
    listShares: (userId) => repositories.shares.list(userId),

    // BR-08
    async requestShare(userId, { email, reason }) {
      const owner = await repositories.users.findByEmail(email);
      if (!owner) throw new AppError('invalidInput', { email: '가입하지 않은 이메일입니다. 주소를 확인하세요.' });
      if (owner.id === userId) {
        throw new AppError('invalidInput', { email: '자신에게는 요청할 수 없습니다. 상대의 이메일을 입력하세요.' });
      }
      const requestId = await transaction(async ({ shares }) => {
        const id = await shares.createRequest(owner.id, userId, reason);
        // 넣은 뒤에 확인해야 동시에 온 승인을 놓치지 않는다
        if (await shares.hasShare(owner.id, userId)) {
          throw new AppError('conflict', {
            email: "이미 이 상대의 일정을 공유받고 있습니다. '내가 공유받는 상대'에서 확인하세요.",
          });
        }
        return id;
      });
      logEvent('shareRequested', { userId, requestId, ownerId: owner.id });
    },

    // BR-08, BR-09
    async approveRequest(userId, requestId, categoryIds) {
      const subscriberId = await transaction(async ({ shares }) => {
        const id = await shares.handleRequest(userId, requestId, 'approved');
        if (id === undefined) throw await unhandled(shares, userId, requestId);
        await shares.addCategories(userId, id, categoryIds);
        return id;
      });
      logEvent('shareApproved', { userId, requestId, subscriberId, categoryCount: categoryIds.length });
    },

    async rejectRequest(userId, requestId) {
      const subscriberId = await repositories.shares.handleRequest(userId, requestId, 'rejected');
      if (subscriberId === undefined) throw await unhandled(repositories.shares, userId, requestId);
      logEvent('shareRejected', { userId, requestId, subscriberId });
    },

    async stopSharing(userId, subscriberId) {
      await end(userId, subscriberId);
      logEvent('sharingStopped', { userId, subscriberId });
    },

    async unsubscribe(userId, ownerId) {
      await end(ownerId, userId);
      logEvent('unsubscribed', { userId, ownerId });
    },
  };
}
