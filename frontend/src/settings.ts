import { ApiError } from './api.ts';
import { en, enErrors } from './en.ts';
import { ja, jaErrors } from './ja.ts';
import { ko, type Texts } from './ko.ts';

export const LANGUAGES = {
  ko: { texts: ko, errors: {} as Record<string, string> },
  en: { texts: en, errors: enErrors },
  ja: { texts: ja, errors: jaErrors },
};
export const THEMES = ['system', 'light', 'dark'] as const;
export type Language = keyof typeof LANGUAGES;
export type Theme = (typeof THEMES)[number];

// 저장된 값은 index.html의 스크립트가 <html>에 먼저 적용한다. Node의 시험에는 document가 없다
const root = globalThis.document?.documentElement;
const listeners = new Set<() => void>();

// 다른 파일은 그릴 때마다 지금 값을 읽는다
export let language: Language = root && root.lang in LANGUAGES ? (root.lang as Language) : 'ko';
export let t: Texts = LANGUAGES[language].texts;

// 저장소를 쓸 수 없으면 이 탭에만 적용한다
function store(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {}
}

// shortcut: 부모가 다시 그려야 자식도 다시 그린다. memo, useMemo, React Compiler를 도입하면 Context로 바꾼다
export function setLanguage(next: Language): void {
  language = next;
  t = LANGUAGES[next].texts;
  if (root) root.lang = next;
  store('mcalendar.language', next);
  for (const listener of listeners) listener();
}

export function onLanguageChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const getTheme = () => (root?.dataset.theme ?? 'system') as Theme;

export function setTheme(next: Theme): void {
  if (next === 'system') delete root.dataset.theme;
  else root.dataset.theme = next;
  store('mcalendar.theme', next === 'system' ? null : next);
}

// 서버의 문구는 한국어이다 (L-18)
export function errorText(message: string): string {
  const { errors } = LANGUAGES[language];
  return Object.hasOwn(errors, message) ? errors[message] : message;
}

export function translateError(error: ApiError): ApiError {
  if (language === 'ko') return error;
  const fieldErrors = Object.entries(error.fieldErrors).map(([field, message]) => [field, errorText(message)]);
  return new ApiError(error.status, errorText(error.message), Object.fromEntries(fieldErrors));
}
