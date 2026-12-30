import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../application/errors.ts';
import type { AppErrorKind } from '../application/errors.ts';
import { logError } from '../application/log.ts';

// N-11
const statusByKind: Record<AppErrorKind, number> = {
  invalidInput: 400,
  unauthorized: 401,
  forbidden: 403,
  notFound: 404,
  conflict: 409,
};

// N-12: Express가 인자 4개로 오류 처리기를 구분하므로 쓰지 않는 인자도 남긴다.
export function errorHandler(error: unknown, _req: Request, res: Response, _next: NextFunction): void {
  if (error instanceof AppError) {
    const { kind, detail } = error;
    res.status(statusByKind[kind]).json(typeof detail === 'string' ? { message: detail } : { fieldErrors: detail });
    return;
  }
  if (isRequestError(error)) {
    // N-11: 413과 415는 쓰지 않는 코드라 모두 400으로 답한다.
    res.status(400).json({ message: '요청 형식이 올바르지 않습니다.' });
    return;
  }
  logError(error);
  res.status(500).json({ message: '처리하지 못했습니다. 연결을 확인하고 다시 시도하세요.' });
}

// 잘못된 JSON처럼 Express가 요청을 읽다가 낸 오류에는 400번대 status가 있다.
function isRequestError(error: unknown): boolean {
  if (!(error instanceof Error) || !('status' in error)) return false;
  const { status } = error;
  return typeof status === 'number' && status >= 400 && status <= 499;
}
