import type { CalendarOccurrence, User } from '../api.ts';
import { dayOfWeek, formatDate, formatPeriod, today } from '../dates.ts';
import { t } from '../settings.ts';
import { countHidden, layOutDays } from './layout.ts';
import { OccurrenceBar, OccurrenceLabel, occurrenceKey } from './OccurrenceLabel.tsx';
import styles from './MonthView.module.css';

export type ViewProps = {
  occurrences: CalendarOccurrence[];
  dates: string[]; // visibleDates의 결과. 범위 밖의 날짜도 들어 있다
  owners: User[]; // 나를 뺀 소유자
  isNarrow: boolean;
  dropDate: string | null; // 끄는 동안 강조할 날짜
  dragged: CalendarOccurrence | null;
  onOpen(occurrence: CalendarOccurrence): void;
};

type MonthProps = ViewProps & { month: string; selectedDate: string; onMore(date: string): void };

export function MonthView(props: MonthProps) {
  const { occurrences, dates, owners, isNarrow, dropDate, dragged, onOpen, month, selectedDate, onMore } = props;
  const rowLimit = isNarrow ? 2 : 3;
  const now = today();
  const weeks = Array.from({ length: dates.length / 7 }, (_, i) => dates.slice(i * 7, i * 7 + 7));

  return (
    <>
      <div className={styles.month} data-view="month">
        <div className={styles.weekdays}>
          {t.weekdays.map((day) => (
            <div key={day}>{day}</div>
          ))}
        </div>
        {weeks.map((week) => {
          const segments = layOutDays(occurrences, week);
          return (
            <div key={week[0]} className={styles.week}>
              {week.map((date, i) => (
                <div
                  key={date}
                  className={styles.cell}
                  style={{ gridColumn: i + 1 }}
                  data-date={date}
                  data-other={!date.startsWith(month) || undefined}
                  data-sunday={i === 0 || undefined}
                  data-selected={(isNarrow && date === selectedDate) || undefined}
                  data-drop={date === dropDate || undefined}
                  aria-current={date === now ? 'date' : undefined}
                >
                  {/* 키보드로도 날짜를 고른다. 누른 것은 캘린더가 처리한다 */}
                  <button type="button" className={styles.number} aria-label={formatDate(date)}>
                    {date.startsWith(month) ? Number(date.slice(8)) : date.slice(5)}
                  </button>
                </div>
              ))}
              {segments
                .filter((segment) => segment.row < rowLimit)
                .map(({ item, row, column, span, continuesBefore, continuesAfter }) => {
                  // 주를 넘는 일정은 조각마다 이어지는 쪽이 있다
                  const before = continuesBefore || item.startDate < week[column];
                  const after = continuesAfter || item.endDate > week[column + span - 1];
                  return (
                    <OccurrenceBar
                      key={occurrenceKey(item)}
                      occurrence={item}
                      from={week[column]}
                      to={week[column + span - 1]}
                      onOpen={isNarrow ? undefined : onOpen}
                      canDrag
                      dragged={dragged}
                      className={`${styles.bar} ${before ? styles.before : ''} ${after ? styles.after : ''}`}
                      style={{ gridColumn: `${column + 1} / span ${span}`, gridRow: row + 2 }}
                    >
                      {isNarrow ? (
                        <span className={styles.repeat}>
                          {week.slice(column, column + span).map((date) => (
                            <span key={date}>
                              <OccurrenceLabel occurrence={item} owners={owners} isShort />
                            </span>
                          ))}
                        </span>
                      ) : (
                        <OccurrenceLabel occurrence={item} owners={owners} />
                      )}
                    </OccurrenceBar>
                  );
                })}
              {countHidden(segments, 7, rowLimit).map(
                (count, i) =>
                  count > 0 && (
                    <button
                      key={week[i]}
                      type="button"
                      className={`text ${styles.more}`}
                      style={{ gridColumn: i + 1, gridRow: rowLimit + 2 }}
                      data-more={week[i]}
                      aria-label={t.calendar.moreLabel(count)}
                      onClick={(event) => {
                        event.stopPropagation();
                        onMore(week[i]);
                      }}
                    >
                      {t.calendar.more(count)}
                    </button>
                  ),
              )}
            </div>
          );
        })}
      </div>
      {isNarrow && <DayList date={selectedDate} occurrences={occurrences} owners={owners} onOpen={onOpen} />}
    </>
  );
}

// 좁은 월에서 고른 날짜의 일정
function DayList({ date, occurrences, owners, onOpen }: { date: string } & Pick<MonthProps, 'occurrences' | 'owners' | 'onOpen'>) {
  const items = occurrences.filter((o) => o.startDate <= date && o.endDate >= date);
  return (
    <div className={styles.dayList} data-day-list={date}>
      <h2 style={{ color: dayOfWeek(date) === 0 ? 'var(--color-sunday)' : undefined }}>{formatDate(date)}</h2>
      {items.length === 0 && <p className="status">{t.noSchedules}</p>}
      {items.map((item) => (
        <OccurrenceBar key={occurrenceKey(item)} occurrence={item} from={date} to={date} onOpen={onOpen} className={styles.item}>
          <span className={styles.name}>
            <OccurrenceLabel occurrence={item} owners={owners} />
          </span>{' '}
          <span className="statusText" data-status={item.status}>
            {t.status[item.status]}
          </span>{' '}
          <span className={styles.when}>
            {item.startDate !== item.endDate
              ? formatPeriod(item)
              : item.startTime === null
                ? t.date.allDay
                : t.date.times(item.startTime, item.endTime!)}
          </span>
        </OccurrenceBar>
      ))}
    </div>
  );
}
