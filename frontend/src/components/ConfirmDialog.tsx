import { useEffect, useId, useRef, type ReactNode } from 'react';
import { t } from '../settings.ts';
import { useAction } from '../useAction.ts';

type Props = {
  title: string;
  children: ReactNode;
  confirmLabel: string;
  isConfirmDisabled?: boolean;
  onConfirm(): Promise<void>;
  onCancel(): void;
};

// W-08. 확인이 끝나면 스스로 닫고 onCancel을 부른다. 부모가 먼저 없애도 된다. React에서는 close가 부모로 올라가므로 다른 <dialog> 안이 아니라 옆에 그린다
export function ConfirmDialog({ title, children, confirmLabel, isConfirmDisabled, onConfirm, onCancel }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const action = useAction();

  useEffect(() => {
    // StrictMode는 효과를 두 번 실행한다. 정리할 때 닫으면 onCancel이 불린다
    if (!dialog.current!.open) dialog.current!.showModal();
  }, []);

  return (
    <dialog ref={dialog} aria-labelledby={titleId} onClose={onCancel}>
      <h2 id={titleId}>{title}</h2>
      {children}
      {action.error?.message && (
        <p className="actionError" role="alert">
          {action.error.message}
        </p>
      )}
      <div className="dialogActions">
        {/* close()를 거치면 브라우저가 포커스를 열기 전의 버튼으로 돌려준다 */}
        <button type="button" onClick={() => dialog.current!.close()}>
          {t.cancel}
        </button>
        <button
          type="button"
          className="dangerConfirm"
          disabled={isConfirmDisabled || action.isBusy}
          onClick={() =>
            void action.run(async () => {
              await onConfirm();
              dialog.current?.close();
            })
          }
        >
          {confirmLabel}
        </button>
      </div>
    </dialog>
  );
}
