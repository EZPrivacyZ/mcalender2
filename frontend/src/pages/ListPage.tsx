import { useCallback, useState } from 'react';
import { getFilters, getSchedules, setCompletion, type ListSort, type OccurrenceStatus, type ScheduleListItem } from '../api.ts';
import { LoadMessage } from '../components/LoadMessage.tsx';
import { ScheduleDialog, type ScheduleTarget } from '../components/ScheduleDialog.tsx';
import { checkedCategoryIds, ScheduleFilter } from '../components/ScheduleFilter.tsx';
import { formatPeriod, MAX_DATE, MIN_DATE, today } from '../dates.ts';
import { categoryText, nameOf } from '../labels.ts';
import { t } from '../settings.ts';
import { useAction } from '../useAction.ts';
import { pendingOf, useLoad } from '../useLoad.ts';
import styles from './ListPage.module.css';

const STATUSES: OccurrenceStatus[] = ['overdue', 'inProgress', 'notStarted', 'done'];
const SORTS: ListSort[] = ['start', 'owner', 'category', 'status'];

function periodErrorOf(from: string, to: string): string | null {
  if (!from && !to) return null;
  if (!from || !to) return t.list.periodIncomplete;
  if ([from, to].some((date) => date < MIN_DATE || date > MAX_DATE)) return t.list.periodOutOfRange;
  return to < from ? t.list.periodReversed : null;
}

export function ListPage() {
  const [unchecked, setUnchecked] = useState<number[]>([]);
  const [statuses, setStatuses] = useState(STATUSES);
  const [inputs, setInputs] = useState({ from: '', to: '' });
  const [resetCount, setResetCount] = useState(0);
  const [period, setPeriod] = useState(inputs); // 마지막으로 올바르던 기간. 둘 다 비면 전체
  const [sort, setSort] = useState<ListSort>('start');
  const [isFilterOpen, setFilterOpen] = useState(false);
  const [target, setTarget] = useState<ScheduleTarget | null>(null);

  const filters = useLoad(getFilters);
  const owners = filters.status === 'loaded' ? filters.data : [];
  const categoryIds = checkedCategoryIds(owners, unchecked);
  const blocked =
    categoryIds?.length === 0
      ? t.noCategorySelected
      : statuses.length === 0
        ? t.list.noStatusSelected
        : null;
  // useLoad의 조회 조건이 되도록 배열은 문자열로 바꾼다
  const categoryKey = categoryIds?.join();
  const statusKey = statuses.join();
  const load = useCallback(() => {
    if (categoryKey === '' || statusKey === '') return Promise.resolve<ScheduleListItem[]>([]);
    return getSchedules({
      period: period.from ? period : undefined,
      categoryIds: categoryKey?.split(',').map(Number),
      statuses: statusKey === STATUSES.join() ? undefined : (statusKey.split(',') as OccurrenceStatus[]),
      sort,
    });
  }, [categoryKey, statusKey, period, sort]);
  const schedules = useLoad(load);

  const periodError = periodErrorOf(inputs.from, inputs.to);
  const isFiltered = unchecked.length > 0 || statuses.length < STATUSES.length || inputs.from !== '' || inputs.to !== '';

  function changePeriod(changed: Partial<typeof inputs>) {
    const next = { ...inputs, ...changed };
    setInputs(next);
    if (periodErrorOf(next.from, next.to) === null) setPeriod(next);
  }

  function reset() {
    setUnchecked([]);
    setStatuses(STATUSES);
    setInputs({ from: '', to: '' });
    setPeriod({ from: '', to: '' });
    setResetCount(resetCount + 1);
  }

  const periodInput = (name: 'from' | 'to', label: string) => (
    <input
      key={resetCount} // 일부만 넣은 날짜는 값이 ''라서 새로 그려야 지워진다
      type="date"
      aria-label={label}
      min={MIN_DATE}
      max={MAX_DATE}
      value={inputs[name]}
      aria-invalid={periodError !== null}
      onChange={(event) => changePeriod({ [name]: event.target.value })}
    />
  );

  const waiting = pendingOf(filters, schedules);

  return (
    <>
      <div className={styles.toolbar}>
        <button type="button" className="filterToggle" aria-expanded={isFilterOpen} onClick={() => setFilterOpen(!isFilterOpen)}>
          {t.filterName(isFiltered)}
        </button>
        <label className={styles.sort}>
          {t.list.sort}
          <select aria-label={t.list.sort} value={sort} onChange={(event) => setSort(event.target.value as ListSort)}>
            {SORTS.map((value) => (
              <option key={value} value={value}>
                {t.list.sorts[value]}
              </option>
            ))}
          </select>
        </label>
        <div className={styles.add}>
          <button
            type="button"
            className="primary"
            disabled={filters.status !== 'loaded'}
            onClick={() => setTarget({ kind: 'new', date: today() })}
          >
            {t.addSchedule}
          </button>
        </div>
      </div>
      <div className="withFilter">
        <div className="filterPanel" data-open={isFilterOpen}>
          <div className={styles.filterHead}>
            <strong>{t.filterName(false)}</strong>
            <button type="button" onClick={reset}>
              {t.list.reset}
            </button>
          </div>
          <div className="field">
            <strong>{t.period}</strong>
            <div className={styles.from}>
              {periodInput('from', t.list.periodFrom)}
              <span>{t.date.range('', '').trim()}</span>
            </div>
            {periodInput('to', t.list.periodTo)}
            {periodError && <p className="fieldError">{periodError}</p>}
          </div>
          <div className={styles.section}>
            <strong>{t.list.usersAndCategories}</strong>
            {filters.status === 'loaded' && <ScheduleFilter owners={owners} unchecked={unchecked} onChange={setUnchecked} />}
          </div>
          <fieldset className={styles.statuses}>
            <legend>{t.list.status}</legend>
            {STATUSES.map((status) => (
              <label key={status}>
                <input
                  type="checkbox"
                  checked={statuses.includes(status)}
                  onChange={(event) =>
                    setStatuses(STATUSES.filter((s) => (s === status ? event.target.checked : statuses.includes(s))))
                  }
                />
                {t.status[status]}
              </label>
            ))}
          </fieldset>
        </div>
        <div className={styles.content}>
          {blocked ? (
            <p className="status">{blocked}</p>
          ) : waiting ? (
            <LoadMessage load={waiting} />
          ) : (
            schedules.status === 'loaded' && (
              <ScheduleTable
                items={schedules.data}
                others={owners.filter((entry) => !entry.isMine).map((entry) => entry.owner)}
                emptyText={
                  isFiltered
                    ? t.list.noMatch
                    : t.list.empty
                }
                onOpen={(item) => setTarget({ kind: 'listed', item })}
                onChanged={schedules.reload}
              />
            )
          )}
        </div>
      </div>
      {target && (
        <ScheduleDialog target={target} owners={owners} onChanged={schedules.reload} onClose={() => setTarget(null)} />
      )}
    </>
  );
}

type TableProps = {
  items: ScheduleListItem[];
  others: ScheduleListItem['owner'][];
  emptyText: string;
  onOpen(item: ScheduleListItem): void;
  onChanged(): void;
};

function ScheduleTable({ items, others, emptyText, onOpen, onChanged }: TableProps) {
  const completion = useAction();

  if (items.length === 0) return <p className="status">{emptyText}</p>;
  return (
    <>
      {completion.error && (
        <p className="actionError" role="alert">
          {completion.error.message}
        </p>
      )}
      <table className={styles.table}>
        <thead>
          <tr>
            <th>{t.list.done}</th>
            <th>{t.period}</th>
            <th>{t.list.title}</th>
            <th>{t.user}</th>
            <th>{t.category}</th>
            <th>{t.state}</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => {
            const title = item.recurrence === 'none' ? item.title : `${item.title} (${t.recurrence[item.recurrence]})`;
            const name = item.isMine ? t.me : nameOf(item.owner, others);
            return (
              <tr key={item.id} data-schedule={item.id} onClick={() => onOpen(item)}>
                <td onClick={(event) => event.stopPropagation()}>
                  {/* 반복 일정의 완료는 캘린더에서 회차별로 한다 */}
                  {item.isMine && item.recurrence === 'none' && (
                    <input
                      type="checkbox"
                      aria-label={t.list.markDone(item.title)}
                      checked={item.status === 'done'}
                      disabled={completion.isBusy}
                      onChange={(event) => {
                        const isDone = event.target.checked;
                        void completion.run(async () => {
                          await setCompletion(item.id, 0, isDone);
                          onChanged();
                        });
                      }}
                    />
                  )}
                </td>
                <td>{formatPeriod(item)}</td>
                <td>
                  <button type="button" className="text" title={title}>
                    {title}
                  </button>
                </td>
                <td title={name}>{name}</td>
                <td title={categoryText(item.categoryName)}>{categoryText(item.categoryName)}</td>
                <td>
                  <span className="statusText" data-status={item.status}>
                    {t.status[item.status]}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}
