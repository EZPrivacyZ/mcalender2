import type { User } from './api.ts';
import { ko } from './ko.ts';
import { t } from './settings.ts';

// 표시 이름이 같은 사람이 함께 보이면 이메일을 적는다 (와이어프레임 2.3)
export function nameOf(user: User, visible: User[]): string {
  const isShared = visible.some((other) => other.displayName === user.displayName && other.email !== user.email);
  return isShared ? `${user.displayName} (${user.email})` : user.displayName;
}

// '기본'은 저장된 이름이 아니라 화면의 언어로 보인다 (BR-18)
export const categoryText = (name: string) => (name === ko.defaultCategory ? t.defaultCategory : name);
