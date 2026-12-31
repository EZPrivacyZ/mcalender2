import { Link } from 'react-router';
import type { OwnerCategories } from '../api.ts';
import { categoryText, nameOf } from '../labels.ts';
import { t } from '../settings.ts';
import styles from './ScheduleFilter.module.css';

type Props = {
  owners: OwnerCategories[];
  unchecked: number[];
  onChange(unchecked: number[]): void;
};

export function ScheduleFilter({ owners, unchecked, onChange }: Props) {
  const others = owners.filter((entry) => !entry.isMine).map((entry) => entry.owner);
  const toggle = (ids: number[], isChecked: boolean) => {
    const rest = unchecked.filter((id) => !ids.includes(id));
    onChange(isChecked ? rest : [...rest, ...ids]);
  };

  return (
    <div className={styles.filter}>
      {owners.map(({ owner, isMine, categories }) => {
        const name = isMine ? t.me : nameOf(owner, others);
        const ids = categories.map((category) => category.id);
        const count = ids.filter((id) => !unchecked.includes(id)).length;
        return (
          <div key={owner.email} role="group" aria-label={name}>
            <label title={name}>
              <input
                type="checkbox"
                checked={count === ids.length}
                ref={(box) => {
                  if (box) box.indeterminate = count > 0 && count < ids.length;
                }}
                onChange={(event) => toggle(ids, event.target.checked)}
              />
              <span>{name}</span>
            </label>
            {categories.map((category) => (
              <label key={category.id} className={styles.category} title={categoryText(category.name)}>
                <input
                  type="checkbox"
                  checked={!unchecked.includes(category.id)}
                  onChange={(event) => toggle([category.id], event.target.checked)}
                />
                <span>{categoryText(category.name)}</span>
              </label>
            ))}
          </div>
        );
      })}
      <Link to="/my" className={`link ${styles.manage}`}>
        {t.filter.manage}
      </Link>
    </div>
  );
}

// 모두 골랐으면 undefined(전체), 아니면 고른 ID. 빈 배열이면 조회하지 않는다
export function checkedCategoryIds(owners: OwnerCategories[], unchecked: number[]): number[] | undefined {
  const all = owners.flatMap((entry) => entry.categories.map((category) => category.id));
  const checked = all.filter((id) => !unchecked.includes(id));
  return checked.length === all.length ? undefined : checked;
}
