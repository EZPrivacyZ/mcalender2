import express from 'express';
import type { Express } from 'express';
import type { Pool } from 'pg';
import { createAccountUseCases } from './application/accountUseCases.ts';
import { createAdminUseCases } from './application/adminUseCases.ts';
import { createAuthUseCases } from './application/authUseCases.ts';
import { createCategoryUseCases } from './application/categoryUseCases.ts';
import { AppError } from './application/errors.ts';
import { createHealthUseCases } from './application/healthUseCases.ts';
import { logError } from './application/log.ts';
import type { Clock, Repositories, Transaction } from './application/ports.ts';
import { createScheduleUseCases } from './application/scheduleUseCases.ts';
import { createShareUseCases } from './application/shareUseCases.ts';
import type { Config } from './config.ts';
import { createCategoryRepository } from './infrastructure/categoryRepository.ts';
import { checkConnection, createPool, runTransaction } from './infrastructure/db.ts';
import type { Queryable } from './infrastructure/db.ts';
import { createLoginRepository } from './infrastructure/loginRepository.ts';
import { createPasswordHasher } from './infrastructure/passwordHasher.ts';
import { createScheduleRepository } from './infrastructure/scheduleRepository.ts';
import { createShareRepository } from './infrastructure/shareRepository.ts';
import { createStatsRepository } from './infrastructure/statsRepository.ts';
import { createTokenService } from './infrastructure/tokenService.ts';
import { createUserRepository } from './infrastructure/userRepository.ts';
import { createApiDocsRouter } from './presentation/apiDocs.ts';
import { cors } from './presentation/cors.ts';
import { errorHandler } from './presentation/errorHandler.ts';
import { requestLog } from './presentation/requestLog.ts';
import { requireLogin } from './presentation/requireLogin.ts';
import { createAccountRouter } from './presentation/routes/account.ts';
import { createAdminRouter } from './presentation/routes/admin.ts';
import { createAuthRouter } from './presentation/routes/auth.ts';
import { createCategoryRouter } from './presentation/routes/categories.ts';
import { createHealthRouter } from './presentation/routes/health.ts';
import { createCalendarRouter, createScheduleRouter } from './presentation/routes/schedules.ts';
import { createShareRouter } from './presentation/routes/shares.ts';

const createRepositories = (db: Queryable): Repositories => ({
  users: createUserRepository(db),
  logins: createLoginRepository(db),
  categories: createCategoryRepository(db),
  schedules: createScheduleRepository(db),
  stats: createStatsRepository(db),
  shares: createShareRepository(db),
});

export function createApp(config: Config, clock: Clock): { app: Express; pool: Pool } {
  const pool = createPool(config.databaseUrl);
  // 쉬는 연결이 끊길 때 error를 듣는 곳이 없으면 서버가 꺼진다.
  pool.on('error', logError);

  const repositories = createRepositories(pool);
  const transaction: Transaction = (work) => runTransaction(pool, (client) => work(createRepositories(client)));
  const passwordHasher = createPasswordHasher();
  const authUseCases = createAuthUseCases({
    repositories,
    transaction,
    passwordHasher,
    tokenService: createTokenService(config.jwtPrivateKey, config.accessTokenMinutes),
    clock,
    refreshTokenDays: config.refreshTokenDays,
  });

  const app = express();
  app.use(requestLog);
  app.use(cors(config.frontendOrigin));
  app.use(express.json({ reviver: rejectNul }));
  // O-20: API 문서 화면을 열 때만 그 화면의 주소에서도 로그인할 수 있다
  const allowedOrigins = [config.frontendOrigin, ...(config.swaggerUi ? [`http://localhost:${config.port}`] : [])];
  app.use('/api/auth', createAuthRouter(authUseCases, { ...config, allowedOrigins }));
  app.use('/api/health', createHealthRouter(createHealthUseCases({ checkDatabase: () => checkConnection(pool) })));
  if (config.swaggerUi) app.use('/api-docs', createApiDocsRouter());
  // L-04: 아래에 등록하는 라우터는 모두 로그인해야 쓸 수 있다.
  app.use(requireLogin(authUseCases.authenticate));
  app.use('/api/account', createAccountRouter(createAccountUseCases({ repositories, transaction, passwordHasher })));
  app.use('/api/categories', createCategoryRouter(createCategoryUseCases({ repositories, transaction })));
  const scheduleUseCases = createScheduleUseCases({ repositories, transaction, clock });
  app.use('/api/schedules', createScheduleRouter(scheduleUseCases));
  app.use('/api', createCalendarRouter(scheduleUseCases)); // /calendar, /filters
  app.use('/api', createShareRouter(createShareUseCases({ repositories, transaction }))); // /shares, /share-requests
  app.use('/api/admin', createAdminRouter(createAdminUseCases({ repositories })));
  app.use(() => {
    throw new AppError('notFound', '요청한 주소를 찾을 수 없습니다.');
  });
  app.use(errorHandler);
  return { app, pool };
}

// PostgreSQL의 text는 NUL을 받지 않아 500이 되므로 여기서 400으로 거부한다.
function rejectNul(_key: string, value: unknown): unknown {
  if (typeof value === 'string' && value.includes('\0')) throw new SyntaxError('NUL');
  return value;
}
