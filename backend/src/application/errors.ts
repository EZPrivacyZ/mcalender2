export type AppErrorKind = 'invalidInput' | 'unauthorized' | 'forbidden' | 'notFound' | 'conflict';
export type FieldErrors = Record<string, string>;

// N-12: HTTP 코드는 넣지 않는다. 코드로 바꾸는 곳은 presentation/errorHandler.ts뿐이다.
export class AppError extends Error {
  readonly kind: AppErrorKind;
  readonly detail: string | FieldErrors;

  constructor(kind: AppErrorKind, detail: string | FieldErrors) {
    super(typeof detail === 'string' ? detail : kind);
    this.kind = kind;
    this.detail = detail;
  }
}

export const loginRequired = () => new AppError('unauthorized', '로그인이 필요합니다. 다시 로그인하세요.');

// BR-02: 없는 카테고리와 남의 카테고리는 같은 404이다
export const categoryNotFound = () =>
  new AppError('notFound', '카테고리를 찾을 수 없습니다. 이미 삭제되었을 수 있습니다.');
