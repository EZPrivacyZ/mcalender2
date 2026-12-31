import { ApiError } from '../api.ts';
import { PASSWORD_MISMATCH } from '../ko.ts';
import { t } from '../settings.ts';

type Props = {
  label: string;
  confirmationLabel: string;
  password: string;
  confirmation: string;
  passwordError?: string;
  confirmationError?: string;
  onChange(password: string, confirmation: string): void;
};

export function NewPasswordFields({ label, confirmationLabel, password, confirmation, passwordError, confirmationError, onChange }: Props) {
  return (
    <>
      <div className="field">
        <label>
          <span>{label}</span>
          <input
            type="password"
            autoComplete="new-password"
            value={password}
            aria-invalid={Boolean(passwordError)}
            onChange={(event) => onChange(event.target.value, confirmation)}
          />
        </label>
        {passwordError && <p className="fieldError">{passwordError}</p>}
        <p className="hint">
          {t.password.ruleShort}
          <br />
          {t.password.ruleLong}
          <br />
          {t.password.ruleForbidden}
        </p>
      </div>
      <div className="field">
        <label>
          <span>{confirmationLabel}</span>
          <input
            type="password"
            autoComplete="new-password"
            value={confirmation}
            aria-invalid={Boolean(confirmationError)}
            onChange={(event) => onChange(password, event.target.value)}
          />
        </label>
        {confirmationError && <p className="fieldError">{confirmationError}</p>}
      </div>
    </>
  );
}

// PQ19: 확인 칸은 서버에 보내지 않고 화면에서 비교한다. useAction의 run 안에서 요청보다 먼저 부른다
export function assertSamePassword(password: string, confirmation: string): void {
  if (password !== confirmation) {
    throw new ApiError(400, '', { confirmation: PASSWORD_MISMATCH });
  }
}
