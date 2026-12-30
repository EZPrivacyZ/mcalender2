import { Router } from 'express';
import type { AdminUseCases } from '../../application/adminUseCases.ts';
import type { CurrentLogin } from '../../application/ports.ts';
import type { Stats } from '../../application/types.ts';

export function createAdminRouter(useCases: AdminUseCases): Router {
  const router = Router();

  router.get('/stats', async (_req, res) => {
    const { userId }: CurrentLogin = res.locals.login;
    res.json((await useCases.getStats(userId)) satisfies Stats);
  });

  return router;
}
