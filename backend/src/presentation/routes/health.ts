import { Router } from 'express';
import type { HealthUseCases } from '../../application/healthUseCases.ts';

export function createHealthRouter(useCases: HealthUseCases): Router {
  const router = Router();

  router.get('/', async (_req, res) => {
    const health = await useCases.getHealth();
    res.status(health.status === 'ok' ? 200 : 503).json(health);
  });

  return router;
}
