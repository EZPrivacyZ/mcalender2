import { Router } from 'express';
import { z } from 'zod';
import type { CategoryUseCases } from '../../application/categoryUseCases.ts';
import type { CurrentLogin } from '../../application/ports.ts';
import type { Category, CategoryDeletion } from '../../application/types.ts';
import { idInput, nameInput, parseInput, parseRequest } from '../input.ts';

const createCategoryInput = z.object({ name: nameInput('카테고리 이름을 1~20자로 입력하세요.') });
const categoryParams = z.object({ id: idInput });
const deleteQuery = z.object({ schedules: z.enum(['move', 'delete']).optional() });

export function createCategoryRouter(useCases: CategoryUseCases): Router {
  const router = Router();

  router.get('/', async (_req, res) => {
    const { userId }: CurrentLogin = res.locals.login;
    res.json((await useCases.listCategories(userId)) satisfies Category[]);
  });

  router.post('/', async (req, res) => {
    const input = parseInput(createCategoryInput, req.body);
    const { userId }: CurrentLogin = res.locals.login;
    res.status(201).json((await useCases.createCategory(userId, input)) satisfies Category);
  });

  router.get('/:id/deletion', async (req, res) => {
    const { id } = parseRequest(categoryParams, req.params);
    const { userId }: CurrentLogin = res.locals.login;
    res.json((await useCases.getDeletion(userId, id)) satisfies CategoryDeletion);
  });

  router.delete('/:id', async (req, res) => {
    const { id } = parseRequest(categoryParams, req.params);
    const { schedules } = parseRequest(deleteQuery, req.query);
    const { userId }: CurrentLogin = res.locals.login;
    await useCases.deleteCategory(userId, id, schedules);
    res.status(204).end();
  });

  return router;
}
