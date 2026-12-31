import { useState, type FormEvent } from 'react';
import {
  createCategory, deleteCategory, getCategories, getCategoryDeletion, resetPassword,
  type Account, type Category, type CategoryDeletion, type User,
} from '../api.ts';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import { LoadMessage } from '../components/LoadMessage.tsx';
import { assertSamePassword, NewPasswordFields } from '../components/NewPasswordFields.tsx';
import { SettingsSection } from '../components/SettingsControls.tsx';
import { categoryText, nameOf } from '../labels.ts';
import { t } from '../settings.ts';
import { useAction } from '../useAction.ts';
import { useLoad } from '../useLoad.ts';
import styles from './MyPage.module.css';

export function MyPage({ account }: { account: Account }) {
  return (
    <>
      <p className={styles.account}>{`${account.displayName} (${account.email})`}</p>
      <div className="columns">
        <div>
          <CategorySection />
        </div>
        <div>
          <SettingsSection />
          <PasswordSection />
        </div>
      </div>
    </>
  );
}

type Deletion = { category: Category; info: CategoryDeletion };

function CategorySection() {
  const categories = useLoad(getCategories);
  const [deletion, setDeletion] = useState<Deletion | null>(null);
  const [name, setName] = useState('');
  const action = useAction();
  const nameError = action.error?.fieldErrors.name;

  function add(event: FormEvent) {
    event.preventDefault();
    void action.run(async () => {
      await createCategory(name);
      setName('');
      categories.reload();
    });
  }

  return (
    <section aria-labelledby="category-title">
      <h2 id="category-title">{t.my.categories}</h2>
      <LoadMessage load={categories} />
      {categories.status === 'loaded' && (
        <ul className={styles.list}>
          {categories.data.map((category) => (
            <CategoryRow key={category.id} category={category} onDeletion={(next) => setDeletion((open) => open ?? next)} />
          ))}
        </ul>
      )}
      <form noValidate onSubmit={add}>
        {action.error?.message && (
          <p className="actionError" role="alert">
            {action.error.message}
          </p>
        )}
        <div className="field">
          <label htmlFor="category-name">
            <span>{t.my.newCategory}</span>
          </label>
          <div className={styles.addRow}>
            <input
              id="category-name"
              value={name}
              aria-invalid={Boolean(nameError)}
              onChange={(event) => setName(event.target.value)}
            />
            <button type="submit" disabled={action.isBusy}>
              {t.my.add}
            </button>
          </div>
          {nameError && <p className="fieldError">{nameError}</p>}
        </div>
      </form>
      {deletion && (
        <DeleteCategoryDialog
          key={deletion.category.id}
          {...deletion}
          onDeleted={() => {
            categories.reload();
            setDeletion(null);
          }}
          onCancel={() => setDeletion(null)}
        />
      )}
    </section>
  );
}

function CategoryRow({ category, onDeletion }: { category: Category; onDeletion(deletion: Deletion): void }) {
  const action = useAction();

  return (
    <li>
      {action.error && (
        <p className="actionError" role="alert">
          {action.error.message}
        </p>
      )}
      <div className={styles.row}>
        <span className={styles.name}>{categoryText(category.name)}</span>
        {category.isDefault ? (
          <span className={styles.fixed}>{t.my.cannotDelete}</span>
        ) : (
          <button
            type="button"
            className="danger"
            disabled={action.isBusy}
            onClick={() =>
              void action.run(async () => onDeletion({ category, info: await getCategoryDeletion(category.id) }))
            }
          >
            {t.remove}
          </button>
        )}
      </div>
    </li>
  );
}

type DialogProps = Deletion & { onDeleted(): void; onCancel(): void };

// W-08 카테고리 삭제
function DeleteCategoryDialog({ category, info, onDeleted, onCancel }: DialogProps) {
  // 일정이 사라지거나 공유되므로 미리 골라 두지 않는다
  const [choice, setChoice] = useState<'move' | 'delete'>();
  const { scheduleCount, sharedWith, endsShareWith, defaultSharedWith } = info;
  const visible = [...sharedWith, ...endsShareWith, ...defaultSharedWith];
  const namesOf = (users: User[]) => users.map((user) => nameOf(user, visible)).join(', ');
  const kept = sharedWith.filter((user) => !endsShareWith.some((ended) => ended.email === user.email));

  return (
    <ConfirmDialog
      title={t.my.askDelete(category.name)}
      confirmLabel={t.remove}
      isConfirmDisabled={scheduleCount > 0 && !choice}
      onConfirm={async () => {
        await deleteCategory(category.id, choice);
        onDeleted();
      }}
      onCancel={onCancel}
    >
      {kept.length > 0 && (
        <p>{t.my.sharedWith(category.name, namesOf(kept))}</p>
      )}
      {endsShareWith.length > 0 && (
        <p>{t.my.endsShare(namesOf(endsShareWith), endsShareWith.at(-1)!.displayName)}</p>
      )}
      {scheduleCount > 0 && (
        <>
          <p>{t.my.scheduleCount(scheduleCount)}</p>
          <label className={styles.choice}>
            <input type="radio" name="schedules" checked={choice === 'move'} onChange={() => setChoice('move')} />
            {t.my.moveSchedules}
          </label>
          {defaultSharedWith.length > 0 && (
            <p className={`hint ${styles.note}`}>
              {t.my.defaultSharedWith(namesOf(defaultSharedWith))}
            </p>
          )}
          <label className={styles.choice}>
            <input type="radio" name="schedules" checked={choice === 'delete'} onChange={() => setChoice('delete')} />
            {t.my.deleteSchedules(scheduleCount)}
          </label>
        </>
      )}
      <p>{t.my.deleteWarning}</p>
    </ConfirmDialog>
  );
}

function PasswordSection() {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [isChanged, setChanged] = useState(false);
  const action = useAction();
  const errors = action.error?.fieldErrors;

  function submit(event: FormEvent) {
    event.preventDefault();
    void action.run(async () => {
      setChanged(false);
      assertSamePassword(newPassword, confirmation);
      await resetPassword({ currentPassword, newPassword });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmation('');
      setChanged(true);
    });
  }

  return (
    <section aria-labelledby="password-title">
      <h2 id="password-title">{t.password.reset}</h2>
      <form noValidate onSubmit={submit}>
        <div className="field">
          <label>
            <span>{t.password.current}</span>
            <input
              type="password"
              autoComplete="current-password"
              value={currentPassword}
              aria-invalid={Boolean(errors?.currentPassword)}
              onChange={(event) => setCurrentPassword(event.target.value)}
            />
          </label>
          {errors?.currentPassword && <p className="fieldError">{errors.currentPassword}</p>}
        </div>
        <NewPasswordFields
          label={t.password.new}
          confirmationLabel={t.password.newConfirmation}
          password={newPassword}
          confirmation={confirmation}
          passwordError={errors?.newPassword}
          confirmationError={errors?.confirmation}
          onChange={(nextPassword, nextConfirmation) => {
            setNewPassword(nextPassword);
            setConfirmation(nextConfirmation);
          }}
        />
        {isChanged && (
          <p className="notice" role="status">{t.password.changed}</p>
        )}
        {action.error?.message && (
          <p className="actionError" role="alert">
            {action.error.message}
          </p>
        )}
        <div className={styles.submit}>
          <button type="submit" className="primary" disabled={action.isBusy}>
            {t.password.reset}
          </button>
        </div>
      </form>
    </section>
  );
}
