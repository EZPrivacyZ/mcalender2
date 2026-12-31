import type { ListedSchedule } from '../domain/types.ts';
import type { Account, Category, CategoryDeletion, OwnerCategories, Schedule, Shares } from './types.ts';

// N-05: 예: '2027-01-04', '09:00', ISO 문자열(UTC, 밀리초). 세 값은 같은 순간이다.
type CurrentTime = { currentDate: string; currentTime: string; currentAt: string };

export interface Clock {
  now(): CurrentTime;
}

// 연결할 수 없으면 거부한다
export type ConnectionCheck = () => Promise<void>;

export type CurrentLogin = { userId: number; loginId: number };

export interface PasswordHasher {
  hash(password: string): Promise<string>;
  // 없는 사용자(undefined)도 같은 계산을 한 뒤 false를 준다
  verify(password: string, passwordHash: string | undefined): Promise<boolean>;
}

export interface TokenService {
  issueAccessToken(login: CurrentLogin, currentAt: string): Promise<string>;
  verifyAccessToken(accessToken: string, currentAt: string): Promise<CurrentLogin | undefined>;
  createRefreshToken(): string;
  hashRefreshToken(refreshToken: string): string;
}

export interface UserRepository {
  create(user: { email: string; displayName: string; passwordHash: string }): Promise<number>; // 새 사용자 ID
  findByEmail(email: string): Promise<{ id: number; passwordHash: string } | undefined>;
  findAccount(userId: number): Promise<Account | undefined>;
  findPasswordHash(userId: number): Promise<string | undefined>;
  // 해시가 currentHash 그대로일 때만 바꾸고, 바꿨는지 돌려준다
  changePasswordHash(userId: number, currentHash: string, newHash: string): Promise<boolean>;
  // 해시가 그대로이면 트랜잭션이 끝날 때까지 바뀌지 않게 잠그고 true
  lockIfPasswordHash(userId: number, passwordHash: string): Promise<boolean>;
}

export type LockedLogin = {
  id: number;
  userId: number;
  isCurrentToken: boolean;
  rotatedAt: string | null;
  expiresAt: string;
};

export interface LoginRepository {
  create(login: { userId: number; refreshTokenHash: string; expiresAt: string }): Promise<number>; // 새 로그인 ID
  lockByRefreshTokenHash(refreshTokenHash: string): Promise<LockedLogin | undefined>;
  rotate(loginId: number, next: { refreshTokenHash: string; rotatedAt: string; expiresAt: string }): Promise<void>;
  delete(loginId: number): Promise<void>;
  deleteByRefreshTokenHash(refreshTokenHash: string): Promise<CurrentLogin | undefined>;
  deleteExpired(userId: number, currentAt: string): Promise<void>;
  deleteOthers(userId: number, loginId: number): Promise<void>;
}

export interface CategoryRepository {
  create(userId: number, name: string): Promise<Category>;
  list(userId: number): Promise<Category[]>;
  findDeletion(userId: number, categoryId: number): Promise<CategoryDeletion | undefined>;
  lock(userId: number, categoryId: number): Promise<{ isDefault: boolean } | undefined>; // 트랜잭션이 끝날 때까지
  delete(userId: number, categoryId: number): Promise<void>;
}

export type ScheduleInput = Omit<Schedule, 'id' | 'categoryId' | 'categoryName'> & { categoryId?: number }; // 빼면 '기본'

export interface ScheduleRepository {
  create(userId: number, input: ScheduleInput): Promise<Schedule>;
  // 내 일정이면 트랜잭션이 끝날 때까지 잠근다
  lock(userId: number, scheduleId: number): Promise<Pick<Schedule, 'startDate' | 'endDate' | 'recurrence'> | undefined>;
  update(userId: number, scheduleId: number, input: ScheduleInput): Promise<Schedule>; // lock한 뒤에만 부른다
  move(userId: number, scheduleId: number, dates: Pick<Schedule, 'startDate' | 'endDate'>): Promise<void>;
  delete(userId: number, scheduleId: number): Promise<boolean>; // 지웠는지
  // 아래 셋은 lock으로 내 일정임을 확인한 트랜잭션에서만 부른다 (L-07)
  addCompletion(scheduleId: number, occurrenceIndex: number): Promise<boolean>; // 새로 넣었는지
  deleteCompletion(scheduleId: number, occurrenceIndex: number): Promise<boolean>; // 지웠는지
  deleteCompletions(scheduleId: number): Promise<void>;
  // L-06: 아래 셋만 다른 사람의 일정이나 카테고리를 돌려줄 수 있다
  listVisible(userId: number, categoryIds?: number[]): Promise<ListedSchedule[]>;
  findVisible(userId: number, scheduleId: number): Promise<(ListedSchedule & { categoryId: number }) | undefined>;
  listVisibleCategories(userId: number): Promise<OwnerCategories[]>;
  // 옮기거나 지운 건수
  moveToDefault(userId: number, categoryId: number): Promise<number>;
  deleteByCategory(userId: number, categoryId: number): Promise<number>;
}

export interface ShareRepository {
  list(userId: number): Promise<Shares>;
  createRequest(ownerId: number, subscriberId: number, reason: string): Promise<number>; // 새 요청 ID
  hasShare(ownerId: number, subscriberId: number): Promise<boolean>;
  // 대기 중인 내 요청이면 상태를 바꾸고 구독자 ID를 돌려준다
  handleRequest(ownerId: number, requestId: number, status: 'approved' | 'rejected'): Promise<number | undefined>;
  hasReceivedRequest(ownerId: number, requestId: number): Promise<boolean>;
  addCategories(ownerId: number, subscriberId: number, categoryIds: number[]): Promise<void>;
  end(ownerId: number, subscriberId: number): Promise<boolean>; // 끝낸 공유가 있었는지
}

export interface StatsRepository {
  count(): Promise<{ userCount: number; scheduleCount: number }>;
}

export type Repositories = {
  users: UserRepository;
  logins: LoginRepository;
  categories: CategoryRepository;
  schedules: ScheduleRepository;
  stats: StatsRepository;
  shares: ShareRepository;
};
export type Transaction = <T>(work: (repositories: Repositories) => Promise<T>) => Promise<T>;
