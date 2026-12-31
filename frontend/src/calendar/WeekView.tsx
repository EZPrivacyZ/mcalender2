import { dayOfWeek, formatColumn, formatDate, today } from '../dates.ts';
import { t } from '../settings.ts';
import { axisHours, dayText, layOutDays, layOutTimes } from './layout.ts';
import type { ViewProps } from './MonthView.tsx';
import { OccurrenceBar, OccurrenceLabel, occurrenceKey } from './OccurrenceLabel.tsx';
import styles from './WeekView.module.css';

const HOUR = 48; // px (스타일 7.3)

// 날짜가 하나이면 일 단위
export function WeekView({ occurrences, dates, owners, isNarrow, dropDate, dragged, onOpen }: ViewProps) {
  const canDrag = dates.length > 1; // 일 단위에는 옮겨 놓을 다른 날짜가 없다
  const view = canDrag ? 'week' : 'day';
  const now = today();
  const dayProps = (date: string) => ({
    'data-date': date,
    'data-sunday': dayOfWeek(date) === 0 || undefined,
    'data-drop': date === dropDate || undefined,
    'aria-current': date === now ? ('date' as const) : undefined,
  });
  const barProps = { canDrag, dragged, onOpen };

  // 좁은 화면의 주는 날짜별 목록이다
  if (isNarrow && canDrag) {
    return (
      <div data-view={view}>
        {dates.map((date) => {
          const items = occurrences.filter((o) => o.startDate <= date && o.endDate >= date);
          return (
            <div key={date} className={styles.day} {...dayProps(date)}>
              <div className={styles.dayName}>
                {formatDate(date)}
                {items.length === 0 && <span>{t.noSchedules}</span>}
              </div>
              {items.map((item) => (
                <OccurrenceBar key={occurrenceKey(item)} occurrence={item} from={date} to={date} className={styles.row} {...barProps}>
                  <span className={styles.name}>
                    <OccurrenceLabel occurrence={item} owners={owners} />
                  </span>{' '}
                  <span>{dayText(item, date)}</span>
                </OccurrenceBar>
              ))}
            </div>
          );
        })}
      </div>
    );
  }

  const isTop = (o: ViewProps['occurrences'][number]) => o.startTime === null || o.startDate !== o.endDate;
  const top = layOutDays(occurrences.filter(isTop), dates);
  const times = dates.map((date) => layOutTimes(occurrences.filter((o) => !isTop(o) && o.startDate === date)));
  const { from, to } = axisHours(times.flat());
  const topRows = Math.max(2, ...top.map((segment) => segment.row + 1));
  const timeRow = topRows + 2;

  return (
    <div
      className={styles.week}
      data-view={view}
      style={{
        gridTemplateColumns: `56px repeat(${dates.length}, minmax(0, 1fr))`,
        gridTemplateRows: `28px repeat(${topRows}, 22px) ${(to - from) * HOUR}px`,
      }}
    >
      {dates.map((date, i) => (
        <div key={date} className={styles.column} style={{ gridColumn: i + 2 }} {...dayProps(date)}>
          {formatColumn(date)}{date === now && ` ${t.calendar.today}`}
        </div>
      ))}
      <div className={styles.topLabel} style={{ gridRow: `2 / span ${topRows}` }}>
        {t.calendar.topLabel[0]}
        <br />
        {t.calendar.topLabel[1]}
      </div>
      {top.map(({ item, row, column, span, continuesBefore, continuesAfter }) => (
        <OccurrenceBar
          key={occurrenceKey(item)}
          occurrence={item}
          from={dates[column]}
          to={dates[column + span - 1]}
          className={`${styles.bar} ${continuesBefore ? styles.before : ''} ${continuesAfter ? styles.after : ''}`}
          style={{ gridColumn: `${column + 2} / span ${span}`, gridRow: row + 2 }}
          {...barProps}
        >
          <OccurrenceLabel occurrence={item} owners={owners} />
        </OccurrenceBar>
      ))}
      <div className={styles.axis} style={{ gridRow: timeRow }}>
        {Array.from({ length: to - from }, (_, i) => (
          <div key={i} style={{ height: HOUR }}>
            {String(from + i).padStart(2, '0')}:00
          </div>
        ))}
      </div>
      {dates.map((date, i) => (
        <div key={date} className={styles.times} style={{ gridColumn: i + 2, gridRow: timeRow }}>
          <div>
            {times[i].map(({ item, start, end, column, columnCount }) => {
              const height = ((end - start) / 60) * HOUR;
              return (
                <OccurrenceBar
                  key={occurrenceKey(item)}
                  occurrence={item}
                  from={date}
                  to={date}
                  className={styles.slot}
                  style={{
                    top: ((start - from * 60) / 60) * HOUR,
                    height,
                    left: `${(column / columnCount) * 100}%`,
                    width: `calc(${100 / columnCount}% - 2px)`,
                  }}
                  {...barProps}
                >
                  <OccurrenceLabel occurrence={item} owners={owners} />
                  {height >= 40 && (
                    <span className={styles.time}>
                      {t.date.times(item.startTime!, item.endTime!)}
                    </span>
                  )}
                </OccurrenceBar>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
