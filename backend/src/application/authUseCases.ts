import { findPasswordProblem } from '../domain/passwordPolicy.ts';
import { AppError, loginRequired } from './errors.ts';
import { logEvent } from './log.ts';
import type { Clock, CurrentLogin, PasswordHasher, Repositories, TokenService, Transaction } from './ports.ts';
import type { AccessToken } from './types.ts';

export type AuthUseCases = {
  signUp(input: { email: string; displayName: string; password: string }): Promise<void>;
  logIn(input: { email: string; password: string }): Promise<AccessToken & { refreshToken: string }>;
  refresh(refreshToken: string | undefined): Promise<AccessToken & { refreshToken?: string }>;
  logOut(refreshToken: string | undefined): Promise<void>;
  authenticate(accessToken: string | undefined): Promise<CurrentLogin>;
};

type Dependencies = {
  repositories: Repositories;
  transaction: Transaction;
  passwordHasher: PasswordHasher;
  tokenService: TokenService;
  clock: Clock;
  refreshTokenDays: number;
};

export function createAuthUseCases(dependencies: Dependencies): AuthUseCases {
  const { repositories, transaction, passwordHasher, tokenService, clock, refreshTokenDays } = dependencies;

  // Instant는 days를 더할 수 없다.
  const calculateExpiresAt = (currentAt: string) =>
    Temporal.Instant.from(currentAt)
      .add({ hours: refreshTokenDays * 24 })
      .toString({ smallestUnit: 'millisecond' });

  const rejectLogin = (userId?: number) => {
    logEvent('loginFailed', userId === undefined ? {} : { userId });
    return new AppError('invalidInput', '이메일 또는 비밀번호가 맞지 않습니다. 확인하고 다시 입력하세요.');
  };

  return {
    async signUp({ email, displayName, password }) {
      const problem = findPasswordProblem(password);
      if (problem !== undefined) throw new AppError('invalidInput', { password: problem });
      // 해시는 오래 걸리므로 트랜잭션 밖에서 계산한다.
      const passwordHash = await passwordHasher.hash(password);
      const userId = await transaction(async ({ users, categories }) => {
        const id = await users.create({ email, displayName, passwordHash });
        await categories.create(id, '기본');
        return id;
      });
      logEvent('signedUp', { userId });
    },

    async logIn({ email, password }) {
      const { currentAt } = clock.now();
      const user = await repositories.users.findByEmail(email);
      // 없는 이메일도 해시를 계산해 응답 시간 차이를 줄인다.
      const isCorrect = await passwordHasher.verify(password, user?.passwordHash);
      if (!user || !isCorrect) throw rejectLogin(user?.id);
      const { id: userId, passwordHash } = user;
      const refreshToken = tokenService.createRefreshToken();
      const loginId = await transaction(async ({ users, logins }) => {
        // 확인한 뒤 비밀번호가 바뀌었으면 옛 비밀번호의 로그인을 남기지 않는다. (O-18)
        if (!(await users.lockIfPasswordHash(userId, passwordHash))) return undefined;
        await logins.deleteExpired(userId, currentAt);
        return logins.create({
          userId,
          refreshTokenHash: tokenService.hashRefreshToken(refreshToken),
          expiresAt: calculateExpiresAt(currentAt),
        });
      });
      if (loginId === undefined) throw rejectLogin(userId);
      logEvent('loggedIn', { userId, loginId });
      return { accessToken: await tokenService.issueAccessToken({ userId, loginId }, currentAt), refreshToken };
    },

    async refresh(refreshToken) {
      if (refreshToken === undefined) throw loginRequired();
      const { currentAt } = clock.now();
      // 안에서 던지면 삭제가 되돌려지므로 판정 결과를 돌려주고, 401은 커밋한 뒤에 던진다. (L-11)
      const result = await transaction(async ({ logins }) => {
        const login = await logins.lockByRefreshTokenHash(tokenService.hashRefreshToken(refreshToken));
        if (!login || login.expiresAt <= currentAt) return undefined;
        const currentLogin: CurrentLogin = { userId: login.userId, loginId: login.id };
        if (login.isCurrentToken) {
          const nextToken = tokenService.createRefreshToken();
          await logins.rotate(login.id, {
            refreshTokenHash: tokenService.hashRefreshToken(nextToken),
            rotatedAt: currentAt,
            expiresAt: calculateExpiresAt(currentAt),
          });
          return { currentLogin, refreshToken: nextToken };
        }
        // O-17: 바로 앞의 토큰은 교체하고 30초까지는 받고, 그 뒤에는 유출로 본다.
        const graceEndsAt = Temporal.Instant.from(login.rotatedAt!).add({ seconds: 30 });
        if (Temporal.Instant.compare(currentAt, graceEndsAt) <= 0) return { currentLogin };
        await logins.delete(login.id);
        return { currentLogin, isReused: true };
      });
      if (!result) throw loginRequired();
      if (result.isReused) {
        logEvent('refreshTokenReused', result.currentLogin);
        throw loginRequired();
      }
      const accessToken = await tokenService.issueAccessToken(result.currentLogin, currentAt);
      return { accessToken, refreshToken: result.refreshToken };
    },

    // O-18: 지금 기기의 로그인만 지운다.
    async logOut(refreshToken) {
      if (refreshToken === undefined) return;
      const login = await repositories.logins.deleteByRefreshTokenHash(tokenService.hashRefreshToken(refreshToken));
      if (login) logEvent('loggedOut', login);
    },

    // BR-01: 로그인한 사용자만 앱을 사용할 수 있다.
    async authenticate(accessToken) {
      const login =
        accessToken === undefined
          ? undefined
          : await tokenService.verifyAccessToken(accessToken, clock.now().currentAt);
      if (!login) throw loginRequired();
      return login;
    },
  };
}
