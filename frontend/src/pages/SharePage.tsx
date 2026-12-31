import { useId, useState, type FormEvent, type ReactNode } from 'react';
import {
  approveShareRequest, getCategories, getShares, rejectShareRequest, requestShare, stopSharing, unsubscribe,
  type Category, type SharePartner, type Shares, type User,
} from '../api.ts';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import { LoadMessage } from '../components/LoadMessage.tsx';
import { categoryText, nameOf } from '../labels.ts';
import { t } from '../settings.ts';
import { useAction } from '../useAction.ts';
import { pendingOf, useLoad } from '../useLoad.ts';
import styles from './SharePage.module.css';

type Ending = { kind: 'subscriber' | 'owner'; partner: SharePartner };

// W-05
export function SharePage() {
  const shares = useLoad(getShares);
  const categories = useLoad(getCategories);
  const [ending, setEnding] = useState<Ending | null>(null);
  const pending = pendingOf(shares, categories);
  const loaded = shares.status === 'loaded' && categories.status === 'loaded' && { ...shares.data, categories: categories.data };

  return (
    <>
      <div className="columns">
        <div>
          <h2 className={styles.columnTitle}>{t.share.mine}</h2>
          {pending && <LoadMessage load={pending} />}
          {loaded && (
            <>
              <Section title={t.share.received} emptyText={t.share.noReceived}>
                {loaded.receivedRequests.map((request) => (
                  <ReceivedRequest key={request.id} request={request} categories={loaded.categories}
                    isReloading={shares.isReloading} onChanged={shares.reload} />
                ))}
              </Section>
              <Section title={t.share.subscribers} emptyText={t.share.noSubscribers}>
                {loaded.subscribers.map((partner) => (
                  <Partner key={partner.userId} partner={partner} endLabel={t.share.stop}
                    onEnd={() => setEnding({ kind: 'subscriber', partner })} />
                ))}
              </Section>
            </>
          )}
        </div>
        <div>
          <h2 className={styles.columnTitle}>{t.share.others}</h2>
          {/* 조회가 실패해도 쓰던 요청을 잃지 않도록 늘 그린다 */}
          <RequestForm onSent={shares.reload} />
          {loaded && (
            <>
              <Section title={t.share.sent} emptyText={t.share.noSent}>
                {loaded.sentRequests.map(({ id, owner, reason, status }) => (
                  <li key={id}>
                    <div className={styles.row}>
                      <PersonName user={owner} />
                      <span className="statusText" data-status={status}>{t.share.status[status]}</span>
                    </div>
                    <p className={styles.reason}>{t.share.reason(reason)}</p>
                  </li>
                ))}
              </Section>
              <Section title={t.share.owners} emptyText={t.share.noOwners}>
                {loaded.owners.map((partner) => (
                  <Partner key={partner.userId} partner={partner} endLabel={t.share.unsubscribe}
                    onEnd={() => setEnding({ kind: 'owner', partner })} />
                ))}
              </Section>
            </>
          )}
        </div>
      </div>
      {ending && loaded && (
        <EndDialog ending={ending} shares={loaded} onClose={() => setEnding(null)} onEnded={shares.reload} />
      )}
    </>
  );
}

function Section({ title, emptyText, children }: { title: string; emptyText: string; children: ReactNode[] }) {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId}>
      <h3 id={titleId} className={styles.title}>{title}</h3>
      {children.length > 0 ? <ul className={styles.list}>{children}</ul> : <p className="hint">{emptyText}</p>}
    </section>
  );
}

// 늘 이메일을 함께 적는다 (W-05)
function PersonName({ user }: { user: User }) {
  return <span className={styles.name}>{user.displayName} ({user.email})</span>;
}

function Partner({ partner, endLabel, onEnd }: { partner: SharePartner; endLabel: string; onEnd(): void }) {
  return (
    <li>
      <div className={styles.row}>
        <PersonName user={partner} />
      </div>
      <div className={styles.row}>
        <span className={styles.categories}>{t.share.categories(partner.categoryNames.map(categoryText).join(', '))}</span>
        <button type="button" className="danger" onClick={onEnd}>{endLabel}</button>
      </div>
    </li>
  );
}

function ReceivedRequest({ request, categories, isReloading, onChanged }: {
  request: Shares['receivedRequests'][number]; categories: Category[]; isReloading: boolean; onChanged(): void;
}) {
  const [checked, setChecked] = useState<number[]>([]);
  // 승인과 거절을 함께 보내지 않도록 하나를 같이 쓴다
  const action = useAction();
  const isAnswered = action.isBusy || isReloading; // 새 목록이 오면 이 요청은 사라진다
  const categoryError = action.error?.fieldErrors.categoryIds;
  const answer = (send: () => Promise<void>) =>
    void action.run(async () => {
      await send();
      onChanged();
    });

  return (
    <li>
      <PersonName user={request.subscriber} />
      <p className={styles.reason}>{t.share.reason(request.reason)}</p>
      <div className="field">
        <fieldset className={styles.choices}>
          <legend>{t.share.chooseCategories}</legend>
          {categories.map((category) => (
            <label key={category.id}>
              <input
                type="checkbox"
                checked={checked.includes(category.id)}
                onChange={(event) =>
                  setChecked(event.target.checked ? [...checked, category.id] : checked.filter((id) => id !== category.id))
                }
              />
              <span>{categoryText(category.name)}</span>
            </label>
          ))}
        </fieldset>
        {categoryError && <p className="fieldError">{categoryError}</p>}
        {categories.some((category) => category.isDefault && checked.includes(category.id)) && (
          <p className="hint">{t.share.defaultHint}</p>
        )}
        <p className="hint">{t.share.futureHint}</p>
        <p className="hint">{t.share.fixedHint}</p>
      </div>
      {action.error?.message && (
        <p className="actionError" role="alert">{action.error.message}</p>
      )}
      <div className={styles.actions}>
        <button type="button" disabled={isAnswered} onClick={() => answer(() => rejectShareRequest(request.id))}>
          {t.share.reject}
        </button>
        <button type="button" className="primary" disabled={isAnswered}
          onClick={() => answer(() => approveShareRequest(request.id, checked))}>
          {t.share.approve}
        </button>
      </div>
    </li>
  );
}

function RequestForm({ onSent }: { onSent(): void }) {
  const titleId = useId();
  const [email, setEmail] = useState('');
  const [reason, setReason] = useState('');
  const action = useAction();
  const errors = action.error?.fieldErrors;

  function submit(event: FormEvent) {
    event.preventDefault();
    void action.run(async () => {
      await requestShare({ email, reason });
      setEmail('');
      setReason('');
      onSent();
    });
  }

  return (
    <section aria-labelledby={titleId}>
      <h3 id={titleId} className={styles.title}>{t.share.request}</h3>
      <form noValidate onSubmit={submit}>
        <div className="field">
          <label>
            <span>{t.share.email}</span>
            <input type="email" value={email} aria-invalid={Boolean(errors?.email)}
              onChange={(event) => setEmail(event.target.value)} />
          </label>
          {errors?.email && <p className="fieldError">{errors.email}</p>}
        </div>
        <div className="field">
          <label>
            <span>{t.share.reasonLabel}</span>
            {/* textarea의 글자가 label의 이름에 섞이지 않게 aria-label을 둔다 */}
            <textarea aria-label={t.share.reasonLabel} rows={3} value={reason} aria-invalid={Boolean(errors?.reason)}
              onChange={(event) => setReason(event.target.value)} />
          </label>
          {errors?.reason && <p className="fieldError">{errors.reason}</p>}
        </div>
        {action.error?.message && (
          <p className="actionError" role="alert">{action.error.message}</p>
        )}
        <div className={styles.row}>
          {/* 서버처럼 앞뒤 공백을 빼고 이모지 하나를 한 글자로 센다 (O-06) */}
          <span className={styles.count}>{t.share.reasonCount([...reason.trim()].length)}</span>
          <button type="submit" className="primary" disabled={action.isBusy}>{t.share.send}</button>
        </div>
      </form>
    </section>
  );
}

// W-08의 공유 중지와 구독 해제
function EndDialog({ ending: { kind, partner }, shares, onClose, onEnded }: {
  ending: Ending; shares: Shares; onClose(): void; onEnded(): void;
}) {
  const name = nameOf(partner, [...shares.subscribers, ...shares.owners]);
  const isSubscriber = kind === 'subscriber';
  return (
    <ConfirmDialog
      title={isSubscriber
        ? t.share.askStop(name, partner.displayName)
        : t.share.askUnsubscribe(name)}
      confirmLabel={isSubscriber ? t.share.stop : t.share.unsubscribe}
      onCancel={onClose}
      onConfirm={async () => {
        await (isSubscriber ? stopSharing : unsubscribe)(partner.userId);
        onEnded();
        onClose();
      }}
    >
      <p>
        {isSubscriber
          ? t.share.stopWarning(name)
          : t.share.unsubscribeWarning(name)}
      </p>
    </ConfirmDialog>
  );
}
