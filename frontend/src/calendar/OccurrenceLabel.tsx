import type { CSSProperties, ReactNode } from 'react';
import type { CalendarOccurrence, User } from '../api.ts';
import { categoryText, nameOf } from '../labels.ts';
import styles from './OccurrenceLabel.module.css';

export const occurrenceKey = (occurrence: CalendarOccurrence) => `${occurrence.scheduleId}-${occurrence.occurrenceIndex}`;

// 표시(v, !), 첫 글자나 소유자, 제목. isShort는 좁은 월의 칸이다
export function OccurrenceLabel({ occurrence, owners, isShort }: { occurrence: CalendarOccurrence; owners: User[]; isShort?: boolean }) {
  const { status, isMine, categoryName, owner, title } = occurrence;
  return (
    <>
      {status === 'done' && <span className={styles.mark}>v</span>}
      {status === 'overdue' && <b className={`${styles.mark} ${styles.overdue}`}>!</b>}
      {/* [...]는 이모지를 반으로 자르지 않는다 */}
      <b data-who>{isMine ? `(${[...categoryText(categoryName)][0]})` : isShort ? owner.displayName : nameOf(owner, owners)}</b>
      {!isShort && (
        <>
          {' '}
          <span className={styles.title}>{title}</span>
        </>
      )}
    </>
  );
}

type BarProps = {
  occurrence: CalendarOccurrence;
  from: string; // 이 조각이 보이는 첫날과 끝날
  to: string;
  onOpen?(occurrence: CalendarOccurrence): void; // 없으면 누른 것이 캘린더로 올라간다
  canDrag?: boolean;
  dragged?: CalendarOccurrence | null;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
};

// Firefox는 <button>을 끌지 못할 수 있어 div를 쓴다
export function OccurrenceBar({ occurrence, from, to, onOpen, canDrag, dragged, className, style, children }: BarProps) {
  const key = occurrenceKey(occurrence);
  return (
    <div
      className={`${styles.bar} ${className ?? ''}`}
      style={style}
      data-occurrence={key}
      data-from={from}
      data-to={to}
      data-status={occurrence.status}
      data-mine={occurrence.isMine}
      data-dragged={(dragged && occurrenceKey(dragged) === key) || undefined}
      draggable={(canDrag && occurrence.isMine) || undefined}
      role={onOpen && 'button'}
      tabIndex={onOpen && 0}
      onClick={
        onOpen &&
        ((event) => {
          event.stopPropagation();
          onOpen(occurrence);
        })
      }
      onKeyDown={
        onOpen &&
        ((event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault();
          onOpen(occurrence);
        })
      }
    >
      {children}
    </div>
  );
}
