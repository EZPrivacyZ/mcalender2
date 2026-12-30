import { Router } from 'express';
import { z } from 'zod';
import type { AccountUseCases } from '../../application/accountUseCases.ts';
import type { CurrentLogin } from '../../application/ports.ts';
import type { Account } from '../../application/types.ts';
import { parseInput, passwordInput } from '../input.ts';

const resetPasswordInput = z.object({ currentPassword: passwordInput, newPassword: passwordInput });

export function createAccountRouter(useCases: AccountUseCases): Router {
  const router = Router();

  router.get('/', async (_req, res) => {
    const { userId }: CurrentLogin = res.locals.login;
    res.json((await useCases.getAccount(userId)) satisfies Account);
  });

  router.post('/password', async (req, res) => {
    const input = parseInput(resetPasswordInput, req.body);
    const login: CurrentLogin = res.locals.login;
    await useCases.resetPassword(login, input);
    res.status(204).end();
  });

  return router;
}
