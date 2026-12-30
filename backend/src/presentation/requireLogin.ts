import type { RequestHandler } from 'express';
import type { AuthUseCases } from '../application/authUseCases.ts';

// BR-01, L-04
export function requireLogin(authenticate: AuthUseCases['authenticate']): RequestHandler {
  return async (req, res, next) => {
    res.locals.login = await authenticate(/^Bearer (\S+)$/i.exec(req.headers.authorization ?? '')?.[1]);
    next();
  };
}
