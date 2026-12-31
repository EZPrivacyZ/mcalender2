// L-17: 유스케이스 결과이자 응답 타입
export type AccessToken = { accessToken: string };
export type Account = { email: string; displayName: string; isAdmin: boolean };
export type Category = { id: number; name: string; isDefault: boolean };
import type { Occurrence, OccurrenceStatus, Schedule, ScheduleListItem } from '../domain/types.ts';
export type { Schedule, ScheduleListItem } from '../domain/types.ts';
export type User = { displayName: string; email: string };
export type ScheduleDetail = Schedule & {
  owner: User; isMine: boolean; occurrence: (Occurrence & { status: OccurrenceStatus }) | null;
};
export type CalendarOccurrence = Occurrence & Omit<ScheduleListItem, 'id' | 'status' | 'startDate' | 'endDate'>
  & { scheduleId: number; status: OccurrenceStatus };
export type OwnerCategories = { owner: User; isMine: boolean; categories: { id: number; name: string }[] };
export type SharePartner = User & { userId: number; categoryNames: string[] };
export type Shares = {
  receivedRequests: { id: number; subscriber: User; reason: string }[];
  sentRequests: { id: number; owner: User; reason: string; status: 'pending' | 'approved' | 'rejected' }[];
  subscribers: SharePartner[]; owners: SharePartner[];
};
export type CategoryDeletion = {
  scheduleCount: number; sharedWith: User[]; endsShareWith: User[]; defaultSharedWith: User[];
};
export type MovedSchedule = {
  startDate: string; droppedDate: string; hasOccurrence: boolean; nextOccurrenceDate: string | null;
};
type CheckStatus = 'ok' | 'error';
export type Health = { status: CheckStatus; checks: { database: CheckStatus } };
export type Stats = {
  userCount: number; userCountTarget: number; averageScheduleCount: number; averageScheduleCountTarget: number;
};
