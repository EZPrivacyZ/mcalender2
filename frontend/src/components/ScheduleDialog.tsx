import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  ApiError, createSchedule, deleteSchedule, getSchedule, setCompletion, updateSchedule,
  type CalendarOccurrence, type OwnerCategories, type Recurrence, type ScheduleDetail, type ScheduleInput,
  type ScheduleListItem,
  type ScheduleStatus,
} from '../api.ts';
import { formatPeriod, MAX_DATE, MIN_DATE } from '../dates.ts';
import { categoryText, nameOf } from '../labels.ts';
import { errorText, t } from '../settings.ts';
import { useAction } from '../useAction.ts';
import { useLoad, type Load } from '../useLoad.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { LoadMessage } from './LoadMessage.tsx';
import styles from './ScheduleDialog.module.css';

export type ScheduleTarget =
  | { kind: 'new'; date: string }
  | { kind: 'occurrence'; occurrence: CalendarOccurrence }
  | { kind: 'listed'; item: ScheduleListItem };

type Props = {
  target: ScheduleTarget;
  owners: OwnerCategories[];
  onChanged(): void;
  onClose(): void;
};

// W-08의 내용. ConfirmDialog는 W-04의 <dialog> 옆에 그려야 해서 입력 폼이 아니라 여기서 그린다
type Question = { title: string; text: string; confirmLabel: string; onConfirm(): Promise<void> };

export function ScheduleDialog({ target, owners, onChanged, onClose }: Props) {
  const id = target.kind === 'new' ? null : target.kind === 'listed' ? target.item.id : target.occurrence.scheduleId;
  const index = target.kind === 'occurrence' ? target.occurrence.occurrenceIndex : undefined;
  const load = useCallback(() => (id === null ? Promise.resolve(null) : getSchedule(id, index)), [id, index]);
  const detail = useLoad(load);
  // 입력의 처음 값과 저장된 주기는 열었을 때의 값이다. 뒤에 다시 조회한 값은 회차의 상태에만 쓴다 (BR-07)
  const [opened, setOpened] = useState<ScheduleDetail | null | undefined>(target.kind === 'new' ? null : undefined);
  if (opened === undefined && detail.status === 'loaded') setOpened(detail.data);
  const [question, setQuestion] = useState<Question | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const isGone =
    opened === undefined && detail.status === 'error' && detail.error instanceof ApiError && detail.error.status === 404;
  const isMine = target.kind === 'new' || (target.kind === 'listed' ? target.item : target.occurrence).isMine;

  useEffect(() => {
    // StrictMode는 효과를 두 번 실행한다
    if (!dialog.current!.open) dialog.current!.showModal();
  }, []);

  // 닫힌 뒤에 끝난 요청이 다음에 연 대화상자를 닫지 않도록 onClose를 바로 부르지 않는다
  const close = () => dialog.current?.close();
  const closeButton = (
    <button type="button" onClick={close}>
      {t.close}
    </button>
  );

  return (
    <>
      <dialog
        ref={dialog}
        className={styles.dialog}
        aria-labelledby={titleId}
        onClose={() => {
          if (isGone) onChanged(); // 사라진 일정을 화면에서 지운다
          onClose();
        }}
      >
        <h2 id={titleId}>{target.kind === 'new' ? t.schedule.newTitle : isMine ? t.schedule.editTitle : t.schedule.viewTitle}</h2>
        {opened === undefined ? (
          <>
            {isGone ? (
              <p className="status" role="alert">
                {errorText((detail as { error: ApiError }).error.message)}
              </p>
            ) : (
              <LoadMessage load={detail} />
            )}
            <Footer>{closeButton}</Footer>
          </>
        ) : opened && !opened.isMine ? (
          <>
            <ScheduleView target={target} schedule={opened} owners={owners} />
            <Footer>{closeButton}</Footer>
          </>
        ) : (
          <ScheduleForm
            date={target.kind === 'new' ? target.date : ''}
            saved={opened}
            detail={detail}
            categories={owners.find((entry) => entry.isMine)?.categories ?? []}
            closeButton={closeButton}
            ask={setQuestion}
            onChanged={onChanged}
            close={close}
          />
        )}
      </dialog>
      {question && (
        <ConfirmDialog
          title={question.title}
          confirmLabel={question.confirmLabel}
          onConfirm={question.onConfirm}
          onCancel={() => setQuestion(null)}
        >
          <p>{question.text}</p>
        </ConfirmDialog>
      )}
    </>
  );
}

// 처리 오류는 누른 버튼 바로 위에 보이도록 버튼 줄과 함께 고정한다
function Footer({ error, children }: { error?: string; children: ReactNode }) {
  return (
    <div className={styles.footer}>
      {error && (
        <p className="actionError" role="alert">
          {error}
        </p>
      )}
      <div className="dialogActions">{children}</div>
    </div>
  );
}

function StatusText({ status }: { status: ScheduleStatus }) {
  return (
    <span className="statusText" data-status={status}>
      {t.status[status]}
    </span>
  );
}

// 공유받은 일정 (BR-20)
function ScheduleView({ target, schedule, owners }: {
  target: ScheduleTarget; schedule: ScheduleDetail; owners: OwnerCategories[];
}) {
  // 목록에서 연 반복 일정은 회차가 없으므로 목록의 날짜와 상태를 쓴다
  const shown =
    target.kind === 'listed' && schedule.recurrence !== 'none'
      ? target.item
      : { ...schedule, ...schedule.occurrence!, status: schedule.occurrence!.status };
  const others = owners.filter((entry) => !entry.isMine).map((entry) => entry.owner);

  return (
    <div className={styles.body}>
      <p className={styles.name}>{schedule.title}</p>
      <dl>
        <dt>{t.schedule.owner}</dt>
        <dd>{nameOf(schedule.owner, others)}</dd>
        <dt>{t.period}</dt>
        <dd>{formatPeriod(shown)}</dd>
        <dt>{t.category}</dt>
        <dd>{categoryText(schedule.categoryName)}</dd>
        <dt>{t.schedule.recurrence}</dt>
        <dd>{t.recurrence[schedule.recurrence]}</dd>
        <dt>{t.state}</dt>
        <dd>
          <StatusText status={shown.status} />
        </dd>
      </dl>
      <p className="hint">{t.schedule.readOnly}</p>
    </div>
  );
}

const RECURRENCES: Recurrence[] = ['none', 'yearly', 'monthly', 'weekly', 'daily'];

type FormProps = {
  date: string; // 등록할 때 채우는 날짜
  saved: ScheduleDetail | null; // null: 등록
  detail: Load<ScheduleDetail | null>;
  categories: OwnerCategories['categories'];
  closeButton: ReactNode;
  ask(question: Question | null): void;
  onChanged(): void;
  close(): void;
};

function ScheduleForm({ date, saved, detail, categories, closeButton, ask, onChanged, close }: FormProps) {
  const [fields, setFields] = useState(() => ({
    title: saved?.title ?? '',
    startDate: saved?.startDate ?? date,
    startTime: saved?.startTime ?? '',
    endDate: saved?.endDate ?? date,
    endTime: saved?.endTime ?? '',
    categoryId: saved?.categoryId ?? categories[0]?.id ?? 0,
    recurrence: saved?.recurrence ?? ('none' as Recurrence),
  }));
  const save = useAction();
  const completion = useAction();
  const errors = save.error?.fieldErrors;
  const isRepeating = saved !== null && saved.recurrence !== 'none';
  const occurrence = (detail.status === 'loaded' ? detail.data : saved)?.occurrence;
  const change = (changed: Partial<typeof fields>) => setFields((current) => ({ ...current, ...changed }));

  const store = (input: ScheduleInput & { confirmRecurrenceChange?: boolean }) =>
    save.run(async () => {
      if (saved === null) await createSchedule(input);
      else await updateSchedule(saved.id, input);
      onChanged();
      close();
    });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const { elements } = event.currentTarget;
    // 일부만 넣은 시간도 값은 ''이다. 종일로 저장되지 않도록 서버가 거절할 값을 보낸다
    const timeOf = (name: 'startTime' | 'endTime') =>
      (elements.namedItem(name) as HTMLInputElement).validity.badInput ? 'incomplete' : fields[name] || null;
    const input = { ...fields, startTime: timeOf('startTime'), endTime: timeOf('endTime') };
    if (saved === null || fields.recurrence === saved.recurrence) return void store(input);
    ask({
      title: t.schedule.askRecurrence,
      text: t.schedule.recurrenceWarning(saved.title),
      confirmLabel: t.schedule.changeRecurrence,
      async onConfirm() {
        void store({ ...input, confirmRecurrenceChange: true }); // 오류는 W-04에 보인다
      },
    });
  }

  function askDelete({ id, title }: ScheduleDetail) {
    ask({
      title: t.schedule.askDelete(title),
      text: isRepeating
        ? t.schedule.deleteAllWarning
        : t.schedule.deleteWarning,
      confirmLabel: t.remove,
      async onConfirm() {
        await deleteSchedule(id);
        onChanged();
        close();
      },
    });
  }

  const dateInput = (name: 'startDate' | 'endDate', label: string) => (
    <input
      type="date"
      aria-label={label}
      min={MIN_DATE}
      max={MAX_DATE}
      value={fields[name]}
      aria-invalid={Boolean(errors?.[name])}
      onChange={(event) => change({ [name]: event.target.value })}
    />
  );
  const timeInput = (name: 'startTime' | 'endTime', label: string) => (
    <input
      type="time"
      name={name}
      aria-label={label}
      value={fields[name]}
      aria-invalid={Boolean(errors?.[name])}
      onChange={(event) => change({ [name]: event.target.value })}
    />
  );
  const fieldError = (message: string | undefined) => message && <p className="fieldError">{message}</p>;

  return (
    <form className={styles.form} noValidate onSubmit={submit}>
      {saved && (
        <div className={styles.completion} data-completion="">
          {occurrence ? (
            <>
              {completion.error && (
                <p className="actionError" role="alert">
                  {completion.error.message}
                </p>
              )}
              <div className={styles.occurrence}>
                <strong>{isRepeating ? t.schedule.thisOccurrence : t.state}</strong>
                {isRepeating && (
                  <span>{formatPeriod({ ...occurrence, startTime: saved.startTime, endTime: saved.endTime })}</span>
                )}
                <StatusText status={occurrence.status} />
                <button
                  type="button"
                  disabled={completion.isBusy}
                  onClick={() =>
                    void completion.run(async () => {
                      await setCompletion(saved.id, occurrence.occurrenceIndex, occurrence.status !== 'done');
                      onChanged();
                      detail.reload();
                    })
                  }
                >
                  {occurrence.status === 'done' ? t.schedule.markNotDone : t.schedule.markDone}
                </button>
              </div>
              {detail.status === 'error' && <LoadMessage load={detail} />}
            </>
          ) : (
            <p className="hint">{t.schedule.completionHint}</p>
          )}
        </div>
      )}
      <div className={styles.body}>
        {isRepeating && <p className="hint">{t.schedule.allOccurrences}</p>}
        <div className="field">
          <label>
            <span>{t.schedule.title}</span>
            <input
              value={fields.title}
              aria-invalid={Boolean(errors?.title)}
              onChange={(event) => change({ title: event.target.value })}
            />
          </label>
          {fieldError(errors?.title)}
        </div>
        <div className="field">
          <span className={styles.label}>{t.schedule.start}</span>
          <div className={styles.pair}>
            {dateInput('startDate', t.schedule.startDate)}
            {timeInput('startTime', t.schedule.startTime)}
          </div>
          {fieldError(errors?.startDate ?? errors?.startTime)}
        </div>
        <div className="field">
          <span className={styles.label}>{t.schedule.end}</span>
          <div className={styles.pair}>
            {dateInput('endDate', t.schedule.endDate)}
            {timeInput('endTime', t.schedule.endTime)}
          </div>
          {fieldError(errors?.endDate ?? errors?.endTime)}
          {isRepeating && <p className="hint">{t.schedule.firstOccurrence}</p>}
          <p className="hint">{t.schedule.allDayHint}</p>
        </div>
        <div className="field">
          <label>
            <span>{t.category}</span>
            <select
              aria-label={t.category}
              value={fields.categoryId}
              aria-invalid={Boolean(errors?.categoryId)}
              onChange={(event) => change({ categoryId: Number(event.target.value) })}
            >
              {/* 화면을 연 뒤에 생긴 카테고리 */}
              {saved && !categories.some((category) => category.id === saved.categoryId) && (
                <option value={saved.categoryId}>{categoryText(saved.categoryName)}</option>
              )}
              {categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {categoryText(category.name)}
                </option>
              ))}
            </select>
          </label>
          {fieldError(errors?.categoryId)}
        </div>
        <div className="field">
          <label>
            <span>{t.schedule.recurrence}</span>
            <select
              aria-label={t.schedule.recurrence}
              value={fields.recurrence}
              aria-invalid={Boolean(errors?.recurrence)}
              onChange={(event) => change({ recurrence: event.target.value as Recurrence })}
            >
              {RECURRENCES.map((recurrence) => (
                <option key={recurrence} value={recurrence}>
                  {t.recurrence[recurrence]}
                </option>
              ))}
            </select>
          </label>
          {fieldError(errors?.recurrence)}
        </div>
      </div>
      <Footer error={save.error?.message}>
        {saved && (
          <button type="button" className={`danger ${styles.delete}`} onClick={() => askDelete(saved)}>
            {t.remove}
          </button>
        )}
        {closeButton}
        <button type="submit" className="primary" disabled={save.isBusy}>
          {t.schedule.save}
        </button>
      </Footer>
    </form>
  );
}
