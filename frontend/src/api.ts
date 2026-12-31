import type {
  AccessToken, Account, CalendarOccurrence, Category, CategoryDeletion, MovedSchedule, OwnerCategories,
  Schedule, ScheduleDetail, ScheduleListItem, Shares, Stats,
} from '../../backend/src/application/types.ts';

// L-17: 백엔드의 타입은 여기서만 가져와 다시 내보낸다
export type {
  Account, CalendarOccurrence, Category, CategoryDeletion, MovedSchedule, OwnerCategories,
  Schedule, ScheduleDetail, ScheduleListItem, SharePartner, Shares, Stats, User,
} from '../../backend/src/application/types.ts';
export type OccurrenceStatus = CalendarOccurrence['status'];
export type ScheduleStatus = ScheduleListItem['status'];
export type Recurrence = Schedule['recurrence'];
export type ListSort = 'start' | 'owner' | 'category' | 'status';
export type ScheduleInput = {
  title: string; startDate: string; endDate: string;
  startTime: string | null; endTime: string | null;
  categoryId: number; recurrence: Recurrence;
};

// L-18: 화면은 message와 fieldErrors를 그대로 보여 준다
export class ApiError extends Error {
  readonly status: number | null; // null: 응답을 받지 못함
  readonly fieldErrors: Record<string, string>;

  constructor(status: number | null, message: string, fieldErrors: Record<string, string> = {}) {
    super(message);
    this.status = status;
    this.fieldErrors = fieldErrors;
  }
}

const FAILED = '처리하지 못했습니다. 연결을 확인하고 다시 시도하세요.';
const baseUrl: string = import.meta.env.VITE_API_BASE_URL;

// O-08: 액세스 토큰은 메모리에만 둔다
let accessToken: string | null = null;
// 로그인, 로그아웃, 로그인 풀림마다 늘어난다. 앞 사용자의 요청이 다음 사용자의 토큰으로 나가지 않게 한다 (L-13)
let session = 0;
let refreshing: Promise<void> | null = null;
const loginLostListeners = new Set<() => void>();

type Options = { body?: unknown; token?: string | null; credentials?: RequestCredentials };

async function send<T>(method: string, path: string, { body, token, credentials }: Options): Promise<T> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const startedAt = performance.now();
  // O-11: 쿼리에는 입력값이 담길 수 있다
  const logged = `[api] ${method} ${path.split('?')[0]}`;
  let response: Response;
  try {
    response = await fetch(baseUrl + path, {
      method,
      headers,
      credentials,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    if (import.meta.env.DEV) console.log(`${logged} 연결 실패 ${Math.round(performance.now() - startedAt)}ms`);
    throw new ApiError(null, FAILED);
  }
  if (import.meta.env.DEV) console.log(`${logged} ${response.status} ${Math.round(performance.now() - startedAt)}ms`);
  if (response.status === 204) return undefined as T;
  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new ApiError(response.status, FAILED);
  }
  if (response.ok) return data as T;
  const { message, fieldErrors } = (data ?? {}) as { message?: string; fieldErrors?: Record<string, string> };
  throw new ApiError(response.status, message ?? (fieldErrors ? '' : FAILED), fieldErrors);
}

function isUnauthorized(error: unknown): boolean {
  return error instanceof ApiError && error.status === 401;
}

function startSession(token: string | null): void {
  session += 1;
  accessToken = token;
  refreshing = null; // 앞 로그인의 갱신은 함께 기다리지 않는다
}

function loseLogin(): void {
  startSession(null);
  if (import.meta.env.DEV) console.log('[api] 로그인이 풀림');
  for (const listener of loginLostListeners) listener();
}

function userOf(token: string): unknown {
  try {
    return JSON.parse(atob(token.split('.')[1].replaceAll('-', '+').replaceAll('_', '/'))).sub;
  } catch {
    return null;
  }
}

async function renew(): Promise<void> {
  const startedIn = session;
  const previous = accessToken;
  try {
    const renewed = await send<AccessToken>('POST', '/api/auth/refresh', { credentials: 'include' });
    if (session !== startedIn) return;
    // 갱신 쿠키는 탭이 함께 쓴다. 다른 탭에서 다른 사용자로 로그인했으면 이 화면의 로그인은 끝난 것이다
    if (previous !== null && userOf(previous) !== userOf(renewed.accessToken)) throw new ApiError(401, FAILED);
    accessToken = renewed.accessToken;
  } catch (error) {
    if (isUnauthorized(error) && session === startedIn) loseLogin();
    throw error;
  }
}

// L-13: 동시에 여러 번 불려도 갱신은 한 번이다
function refresh(): Promise<void> {
  if (refreshing) return refreshing;
  const started: Promise<void> = renew().finally(() => {
    if (refreshing === started) refreshing = null;
  });
  refreshing = started;
  return started;
}

// L-13: 토큰이 없거나 401이면 한 번 갱신해 다시 보낸다
async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const startedIn = session;
  const token = accessToken;
  if (token !== null) {
    try {
      return await send<T>(method, path, { body, token });
    } catch (error) {
      if (!isUnauthorized(error) || session !== startedIn) throw error;
    }
  }
  if (accessToken === token) await refresh(); // 이미 바뀌었으면 늦게 온 옛 토큰의 401이다
  if (session !== startedIn) throw new ApiError(401, '로그인이 필요합니다. 다시 로그인하세요.');
  try {
    return await send<T>(method, path, { body, token: accessToken });
  } catch (error) {
    if (isUnauthorized(error) && session === startedIn) loseLogin();
    throw error;
  }
}

export async function logIn(email: string, password: string): Promise<void> {
  const body = { email, password };
  const issued = await send<AccessToken>('POST', '/api/auth/login', { body, credentials: 'include' });
  startSession(issued.accessToken);
}

// 실패하면 쿠키가 남으므로 로그인을 유지한다 (O-18)
export async function logOut(): Promise<void> {
  await send<void>('POST', '/api/auth/logout', { credentials: 'include' });
  startSession(null);
}

// 가입은 로그인이 아니므로 토큰 없이 보낸다
export const signUp = (input: { email: string; displayName: string; password: string }) =>
  send<void>('POST', '/api/auth/signup', { body: input });

// 값이 없는 조건은 빼고 배열은 쉼표로 잇는다
function withQuery(path: string, conditions: Record<string, string | number | readonly (string | number)[] | undefined>): string {
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(conditions)) {
    if (value !== undefined) query.set(name, String(value));
  }
  return query.size > 0 ? `${path}?${query}` : path;
}

export const getAccount = () => request<Account>('GET', '/api/account');
export const resetPassword = (input: { currentPassword: string; newPassword: string }) =>
  request<void>('POST', '/api/account/password', input);

export const getCategories = () => request<Category[]>('GET', '/api/categories');
export const createCategory = (name: string) => request<Category>('POST', '/api/categories', { name });
export const getCategoryDeletion = (id: number) => request<CategoryDeletion>('GET', `/api/categories/${id}/deletion`);
export const deleteCategory = (id: number, schedules?: 'move' | 'delete') =>
  request<void>('DELETE', withQuery(`/api/categories/${id}`, { schedules }));

export const getSchedules = ({ period, categoryIds, statuses, sort }: {
  period?: { from: string; to: string }; categoryIds?: number[]; statuses?: OccurrenceStatus[]; sort: ListSort;
}) => request<ScheduleListItem[]>('GET', withQuery('/api/schedules', { from: period?.from, to: period?.to, categoryIds, statuses, sort }));
export const getSchedule = (id: number, occurrenceIndex?: number) =>
  request<ScheduleDetail>('GET', withQuery(`/api/schedules/${id}`, { occurrenceIndex }));
export const createSchedule = (input: ScheduleInput) => request<Schedule>('POST', '/api/schedules', input);
export const updateSchedule = (id: number, input: ScheduleInput & { confirmRecurrenceChange?: boolean }) =>
  request<Schedule>('PUT', `/api/schedules/${id}`, input);
export const deleteSchedule = (id: number) => request<void>('DELETE', `/api/schedules/${id}`);
export const setCompletion = (id: number, occurrenceIndex: number, isDone: boolean) =>
  request<void>(isDone ? 'PUT' : 'DELETE', `/api/schedules/${id}/completions/${occurrenceIndex}`);
export const moveSchedule = (id: number, input: { days: number; occurrenceIndex: number }) =>
  request<MovedSchedule>('POST', `/api/schedules/${id}/move`, input);

export const getCalendar = ({ from, to, categoryIds }: { from: string; to: string; categoryIds?: number[] }) =>
  request<CalendarOccurrence[]>('GET', withQuery('/api/calendar', { from, to, categoryIds }));
export const getFilters = () => request<OwnerCategories[]>('GET', '/api/filters');

export const getShares = () => request<Shares>('GET', '/api/shares');
export const requestShare = (input: { email: string; reason: string }) =>
  request<void>('POST', '/api/share-requests', input);
export const approveShareRequest = (id: number, categoryIds: number[]) =>
  request<void>('POST', `/api/share-requests/${id}/approve`, { categoryIds });
export const rejectShareRequest = (id: number) => request<void>('POST', `/api/share-requests/${id}/reject`);
export const stopSharing = (userId: number) => request<void>('DELETE', `/api/shares/subscribers/${userId}`);
export const unsubscribe = (userId: number) => request<void>('DELETE', `/api/shares/owners/${userId}`);

export const getStats = () => request<Stats>('GET', '/api/admin/stats');

export function onLoginLost(listener: () => void): () => void {
  loginLostListeners.add(listener);
  return () => {
    loginLostListeners.delete(listener);
  };
}
