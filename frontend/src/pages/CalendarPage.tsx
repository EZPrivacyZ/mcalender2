import { useCallback, useRef, useState, useSyncExternalStore, type DragEvent, type MouseEvent } from 'react';
import { ApiError, getCalendar, getFilters, moveSchedule, type CalendarOccurrence, type MovedSchedule } from '../api.ts';
import { visibleDates, type Unit } from '../calendar/layout.ts';
import { MonthView } from '../calendar/MonthView.tsx';
import { occurrenceKey } from '../calendar/OccurrenceLabel.tsx';
import { WeekView } from '../calendar/WeekView.tsx';
import { LoadMessage } from '../components/LoadMessage.tsx';
import { ScheduleDialog, type ScheduleTarget } from '../components/ScheduleDialog.tsx';
import { checkedCategoryIds, ScheduleFilter } from '../components/ScheduleFilter.tsx';
import { addDays, clampDate, daysBetween, formatDateRange, formatMonth, formatMonthDay, MAX_DATE, MIN_DATE, today } from '../dates.ts';
import { errorText, t } from '../settings.ts';
import { useAction } from '../useAction.ts';
import { pendingOf, useLoad } from '../useLoad.ts';
import styles from './CalendarPage.module.css';

const UNITS = ['month', 'week', 'day'] as const;
const NARROW = '(max-width: 1023px)';

function subscribeNarrow(listener: () => void) {
  const query = matchMedia(NARROW);
  query.addEventListener('change', listener);
  return () => query.removeEventListener('change', listener);
}

// 좌표 아래의 날짜. 막대에 가려져 있어도 찾는다
function dateAt({ clientX, clientY }: { clientX: number; clientY: number }): string | undefined {
  const cell = document.elementsFromPoint(clientX, clientY).find((element) => element.matches('[data-date]'));
  return (cell as HTMLElement | undefined)?.dataset.date;
}

// Q35: 옮긴 결과. 반복하지 않는 일정은 알릴 것이 없다
function movedMessage({ title, recurrence }: CalendarOccurrence, days: number, moved: MovedSchedule): string {
  if (moved.hasOccurrence) {
    return recurrence === 'none' ? '' : t.calendar.moved(title, days);
  }
  const [, month, day] = moved.startDate.split('-').map(Number);
  const next = moved.nextOccurrenceDate;
  return t.calendar.movedAway(
    recurrence === 'yearly' ? 'yearly' : 'monthly', month, day,
    formatMonthDay(moved.droppedDate), next && formatMonthDay(next),
  );
}

export function CalendarPage() {
  const [unit, setUnit] = useState<Unit>('month');
  const [date, setDate] = useState(() => today()); // 보던 날짜이면서 고른 날짜
  const [month, setMonth] = useState(() => today().slice(0, 7));
  const [unchecked, setUnchecked] = useState<number[]>([]);
  const [isFilterOpen, setFilterOpen] = useState(false);
  const [target, setTarget] = useState<ScheduleTarget | null>(null);
  const [notice, setNotice] = useState<{ text: string; isError: boolean; period: string } | null>(null);
  const [dragged, setDragged] = useState<CalendarOccurrence | null>(null);
  const [dropDate, setDropDate] = useState<string | null>(null);
  const grabbed = useRef<{ pointerType: string; date?: string }>({ pointerType: '' });
  const moving = useAction();
  const isNarrow = useSyncExternalStore(subscribeNarrow, () => matchMedia(NARROW).matches);

  const filters = useLoad(getFilters);
  const options = filters.status === 'loaded' ? filters.data : [];
  const others = options.filter((option) => !option.isMine).map((option) => option.owner);

  const dates = visibleDates(unit, date, month);
  const from = clampDate(dates[0]);
  const to = clampDate(dates[dates.length - 1]);
  // 배열을 의존 값에 넣으면 끝없이 조회한다. ''는 모두 푼 것이다
  const categoryKey = checkedCategoryIds(options, unchecked)?.join();
  const load = useCallback(
    () =>
      categoryKey === ''
        ? Promise.resolve([])
        : getCalendar({ from, to, categoryIds: categoryKey?.split(',').map(Number) }),
    [from, to, categoryKey],
  );
  const calendar = useLoad(load);
  const pending = pendingOf(filters, calendar);
  const period = `${unit} ${from}`;

  function show(nextUnit: Unit, nextDate: string) {
    setNotice(null);
    setUnit(nextUnit);
    setDate(nextDate);
    setMonth(nextDate.slice(0, 7));
  }

  // 옮긴 기간에 오늘이 있으면 오늘, 없으면 그 기간의 첫날이다
  function step(direction: 1 | -1) {
    const anchor =
      unit === 'month'
        ? addDays(`${month}-01`, direction > 0 ? 31 : -1).slice(0, 7) + '-01'
        : addDays(date, direction * (unit === 'week' ? 7 : 1));
    const period = visibleDates(unit, anchor, anchor.slice(0, 7));
    const now = today();
    const hasToday = unit === 'month' ? now.startsWith(anchor.slice(0, 7)) : period.includes(now);
    show(unit, hasToday ? now : clampDate(unit === 'month' ? anchor : period[0]));
  }

  const isFirst = unit === 'month' ? month <= MIN_DATE.slice(0, 7) : dates[0] <= MIN_DATE;
  const isLast = unit === 'month' ? month >= MAX_DATE.slice(0, 7) : dates[dates.length - 1] >= MAX_DATE;
  const title =
    unit === 'month' ? formatMonth(month) : formatDateRange(dates[0], dates[dates.length - 1]);

  // 빈 곳 누르기. 좁은 월은 막대를 눌러도 여기로 온다
  function handleClick(event: MouseEvent) {
    const clicked = (event.target as Element).closest<HTMLElement>('[data-date]')?.dataset.date ?? dateAt(event);
    if (clicked === undefined || clicked < MIN_DATE || clicked > MAX_DATE) return;
    // 끌리지 않는 막대를 끌다 놓아도 click이 온다. 다른 날짜에서 뗀 것은 누름이 아니다. detail 0은 키보드이다
    if (event.detail > 0 && clicked !== grabbed.current.date) return;
    if (isNarrow) {
      if (unit === 'month') setDate(clicked);
    } else {
      setTarget({ kind: 'new', date: clicked });
    }
  }

  function handleDragStart(event: DragEvent) {
    const key = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-occurrence]')?.dataset.occurrence : undefined;
    const occurrence = calendar.status === 'loaded' ? calendar.data.find((o) => occurrenceKey(o) === key) : undefined;
    // PA6: 터치와 펜으로는 끌지 않는다
    // 옮긴 결과를 받기 전의 막대는 옛 날짜에 있다. 다시 끌면 의도보다 더 옮겨진다
    if (!occurrence || grabbed.current.pointerType !== 'mouse' || moving.isBusy || calendar.isReloading) {
      event.preventDefault();
      return;
    }
    event.dataTransfer.setData('text/plain', ''); // Firefox는 데이터가 없으면 끌지 않는다
    setDragged(occurrence);
    setNotice(null);
  }

  function handleDragOver(event: DragEvent) {
    if (!dragged) return;
    const over = dateAt(event);
    if (over !== undefined) event.preventDefault();
    setDropDate(over ?? null);
  }

  function endDrag() {
    setDragged(null);
    setDropDate(null);
  }

  function handleDrop(event: DragEvent) {
    const dropped = dateAt(event);
    const start = grabbed.current.date;
    endDrag();
    if (!dragged || dropped === undefined || start === undefined) return;
    event.preventDefault();
    const days = daysBetween(start, dropped);
    if (days === 0) return;
    void moving.run(async () => {
      try {
        // L-16: 날짜 차이와 회차 순번만 보낸다
        const moved = await moveSchedule(dragged.scheduleId, { days, occurrenceIndex: dragged.occurrenceIndex });
        setNotice({ text: movedMessage(dragged, days, moved), isError: false, period });
        calendar.reload();
      } catch (error) {
        if (!(error instanceof ApiError)) throw error;
        const isRejected = error.status !== null && error.status < 500;
        setNotice({ text: isRejected ? errorText(error.message) : t.calendar.moveFailed, isError: true, period });
      }
    });
  }

  const viewProps = calendar.status === 'loaded' && {
    occurrences: calendar.data,
    dates,
    owners: others,
    isNarrow,
    dropDate,
    dragged,
    onOpen: (occurrence: CalendarOccurrence) => setTarget({ kind: 'occurrence', occurrence }),
  };

  return (
    <>
      <div className={styles.toolbar}>
        <div className={styles.period}>
          <button type="button" aria-label={t.calendar.previous} disabled={isFirst} onClick={() => step(-1)}>
            &lt;
          </button>
          <h1>{title}</h1>
          <button type="button" aria-label={t.calendar.next} disabled={isLast} onClick={() => step(1)}>
            &gt;
          </button>
        </div>
        <div className={styles.units}>
          {UNITS.map((value) => (
            <button key={value} type="button" aria-pressed={unit === value} onClick={() => show(value, date)}>
              {t.calendar.units[value]}
            </button>
          ))}
        </div>
        <button type="button" className="filterToggle" aria-expanded={isFilterOpen} onClick={() => setFilterOpen(!isFilterOpen)}>
          {t.filterName(unchecked.length > 0)}
        </button>
        <button
          type="button"
          className={`primary ${styles.create}`}
          disabled={filters.status !== 'loaded'}
          onClick={() => setTarget({ kind: 'new', date })}
        >
          {t.addSchedule}
        </button>
      </div>
      <div className="withFilter">
        <aside className="filterPanel" data-open={isFilterOpen}>
          <h2>{t.calendar.view}</h2>
          {filters.status === 'loaded' && <ScheduleFilter owners={options} unchecked={unchecked} onChange={setUnchecked} />}
        </aside>
        <div
          onClick={handleClick}
          onPointerDown={(event) => (grabbed.current = { pointerType: event.pointerType, date: dateAt(event) })}
          onDragStart={handleDragStart}
          onDragOver={handleDragOver}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropDate(null);
          }}
          onDrop={handleDrop}
          onDragEnd={endDrag}
        >
          {/* 옮기는 동안 기간을 바꿨으면 성공은 알리지 않는다. 실패는 알린다 */}
          {notice?.text && (notice.isError || notice.period === period) && (
            <p className={notice.isError ? `actionError ${styles.error}` : 'notice'} role={notice.isError ? 'alert' : 'status'}>
              {notice.text}
            </p>
          )}
          {pending ? (
            <LoadMessage load={pending} />
          ) : categoryKey === '' ? (
            <p className="status">{t.noCategorySelected}</p>
          ) : (
            viewProps &&
            (unit === 'month' ? (
              <MonthView
                {...viewProps}
                month={month}
                selectedDate={date}
                onMore={(more) => (isNarrow ? setDate(more) : show('day', more))}
              />
            ) : (
              <WeekView {...viewProps} />
            ))
          )}
        </div>
      </div>
      {target && (
        <ScheduleDialog target={target} owners={options} onChanged={calendar.reload} onClose={() => setTarget(null)} />
      )}
    </>
  );
}
