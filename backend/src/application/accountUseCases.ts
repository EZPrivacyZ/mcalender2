import { findPasswordProblem } from '../domain/passwordPolicy.ts';
import { AppError, loginRequired } from './errors.ts';
import type { FieldErrors } from './errors.ts';
import { logEvent } from './log.ts';
import type { CurrentLogin, PasswordHasher, Repositories, Transaction } from './ports.ts';
import type { Account } from './types.ts';

export type AccountUseCases = {
  getAccount(userId: number): Promise<Account>;
  resetPassword(login: CurrentLogin, input: { currentPassword: string; newPassword: string }): Promise<void>;
};

type Dependencies = { repositories: Repositories; transaction: Transaction; passwordHasher: PasswordHasher };

const wrongCurrentPassword = '현재 비밀번호가 맞지 않습니다. 다시 입력하세요.';

export function createAccountUseCases({ repositories, transaction, passwordHasher }: Dependencies): AccountUseCases {
  return {
    async getAccount(userId) {
      const account = await repositories.users.findAccount(userId);
      if (!account) throw loginRequired();
      return account;
    },

    async resetPassword({ userId, loginId }, { currentPassword, newPassword }) {
      const currentHash = await repositories.users.findPasswordHash(userId);
      if (currentHash === undefined) throw loginRequired();
      const fieldErrors: FieldErrors = {};
      if (!(await passwordHasher.verify(currentPassword, currentHash))) {
        fieldErrors.currentPassword = wrongCurrentPassword;
      }
      const problem = findPasswordProblem(newPassword);
      if (problem !== undefined) fieldErrors.newPassword = problem;
      if (Object.keys(fieldErrors).length > 0) throw new AppError('invalidInput', fieldErrors);
      // 해시는 오래 걸리므로 트랜잭션 밖에서 계산한다.
      const newHash = await passwordHasher.hash(newPassword);
      await transaction(async ({ users, logins }) => {
        // 확인한 뒤 다른 요청이 먼저 바꿨으면 입력한 현재 비밀번호는 이제 틀린 값이다.
        if (!(await users.changePasswordHash(userId, currentHash, newHash))) {
          throw new AppError('invalidInput', { currentPassword: wrongCurrentPassword });
        }
        // D-12, O-18: 사용자 행을 먼저 잠가야 동시에 등록된 로그인도 지운다.
        await logins.deleteOthers(userId, loginId);
      });
      logEvent('passwordReset', { userId, loginId });
    },
  };
}
