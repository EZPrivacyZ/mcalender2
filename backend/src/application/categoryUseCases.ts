import { AppError, categoryNotFound } from './errors.ts';
import { logEvent } from './log.ts';
import type { Repositories, Transaction } from './ports.ts';
import type { Category, CategoryDeletion } from './types.ts';

export type CategoryUseCases = {
  listCategories(userId: number): Promise<Category[]>;
  createCategory(userId: number, input: { name: string }): Promise<Category>;
  getDeletion(userId: number, categoryId: number): Promise<CategoryDeletion>;
  deleteCategory(userId: number, categoryId: number, schedules?: 'move' | 'delete'): Promise<void>;
};

export function createCategoryUseCases(deps: { repositories: Repositories; transaction: Transaction }): CategoryUseCases {
  const { repositories, transaction } = deps;
  return {
    listCategories: (userId) => repositories.categories.list(userId),

    async createCategory(userId, { name }) {
      // SQL 하나라 쿼리가 끝나면 이미 커밋된 것이다.
      const category = await repositories.categories.create(userId, name);
      logEvent('categoryCreated', { userId, categoryId: category.id });
      return category;
    },

    async getDeletion(userId, categoryId) {
      const deletion = await repositories.categories.findDeletion(userId, categoryId);
      if (!deletion) throw categoryNotFound();
      return deletion;
    },

    // BR-17, BR-18, BR-23: 공유는 카테고리 행과 함께 지워진다
    async deleteCategory(userId, categoryId, schedules) {
      const scheduleCount = await transaction(async (tx) => {
        const category = await tx.categories.lock(userId, categoryId);
        if (!category) throw categoryNotFound();
        if (category.isDefault) throw new AppError('conflict', "'기본' 카테고리는 삭제할 수 없습니다.");
        let count = 0;
        if (schedules === 'move') count = await tx.schedules.moveToDefault(userId, categoryId);
        if (schedules === 'delete') count = await tx.schedules.deleteByCategory(userId, categoryId);
        await tx.categories.delete(userId, categoryId);
        return count;
      });
      logEvent('categoryDeleted', { userId, categoryId, scheduleCount, schedulesDeleted: schedules === 'delete' });
    },
  };
}
