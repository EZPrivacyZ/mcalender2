import type { NextFunction, Request, Response } from 'express';

// O-11: 메서드, 쿼리를 뺀 경로, 응답 코드, 걸린 시간만 남긴다.
export function requestLog(req: Request, res: Response, next: NextFunction): void {
  // 라우터를 지나면서 req.path가 바뀌므로 들어올 때 읽는다.
  const { method, path } = req;
  const startedMs = performance.now();
  res.on('finish', () => {
    console.log(`[request] ${method} ${path} ${res.statusCode} ${Math.round(performance.now() - startedMs)}ms`);
  });
  next();
}
