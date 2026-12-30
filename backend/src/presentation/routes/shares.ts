import { Router } from 'express';
import { z } from 'zod';
import type { CurrentLogin } from '../../application/ports.ts';
import type { ShareUseCases } from '../../application/shareUseCases.ts';
import type { Shares } from '../../application/types.ts';
import { emailInput, idInput, malformedRequest, nameInput, parseInput, parseRequest } from '../input.ts';

const shareRequestInput = z.object({ email: emailInput, reason: nameInput('이유를 1~200자로 입력하세요.', 200) });
const chooseCategory = '공유할 카테고리를 하나 이상 고르세요.';
const approveInput = z.object({
  categoryIds: z.array(z.int32(malformedRequest).min(1, malformedRequest), chooseCategory).min(1, chooseCategory)
    .refine((ids) => new Set(ids).size === ids.length, malformedRequest),
});
const requestParams = z.object({ id: idInput });
const partnerParams = z.object({ userId: idInput });

export function createShareRouter(useCases: ShareUseCases): Router {
  const router = Router();

  router.get('/shares', async (_req, res) => {
    const { userId }: CurrentLogin = res.locals.login;
    res.json((await useCases.listShares(userId)) satisfies Shares);
  });

  router.post('/share-requests', async (req, res) => {
    const input = parseInput(shareRequestInput, req.body);
    const { userId }: CurrentLogin = res.locals.login;
    await useCases.requestShare(userId, input);
    res.status(204).end();
  });

  router.post('/share-requests/:id/approve', async (req, res) => {
    const { id } = parseRequest(requestParams, req.params);
    const { categoryIds } = parseInput(approveInput, req.body);
    const { userId }: CurrentLogin = res.locals.login;
    await useCases.approveRequest(userId, id, categoryIds);
    res.status(204).end();
  });

  router.post('/share-requests/:id/reject', async (req, res) => {
    const { id } = parseRequest(requestParams, req.params);
    const { userId }: CurrentLogin = res.locals.login;
    await useCases.rejectRequest(userId, id);
    res.status(204).end();
  });

  router.delete('/shares/subscribers/:userId', async (req, res) => {
    const { userId: subscriberId } = parseRequest(partnerParams, req.params);
    const { userId }: CurrentLogin = res.locals.login;
    await useCases.stopSharing(userId, subscriberId);
    res.status(204).end();
  });

  router.delete('/shares/owners/:userId', async (req, res) => {
    const { userId: ownerId } = parseRequest(partnerParams, req.params);
    const { userId }: CurrentLogin = res.locals.login;
    await useCases.unsubscribe(userId, ownerId);
    res.status(204).end();
  });

  return router;
}
