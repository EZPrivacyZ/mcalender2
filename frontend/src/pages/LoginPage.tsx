import { useState, type FormEvent } from 'react';
import { logIn, signUp } from '../api.ts';
import { assertSamePassword, NewPasswordFields } from '../components/NewPasswordFields.tsx';
import { LanguageSelect } from '../components/SettingsControls.tsx';
import { t } from '../settings.ts';
import { useAction } from '../useAction.ts';
import styles from './LoginPage.module.css';

// 이메일은 로그인과 회원가입이 함께 쓴다. 나머지 입력과 오류는 폼이 바뀌면 사라진다
type FormProps = { email: string; onEmailChange(email: string): void };

export function LoginPage({ isLoginLost, onLoggedIn }: { isLoginLost: boolean; onLoggedIn(): void }) {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('');
  const [isSignedUp, setSignedUp] = useState(false);

  function change(next: 'login' | 'signup') {
    setSignedUp(false);
    setMode(next);
  }

  return (
    <main className={styles.page}>
      <div className={styles.head}>
        <h1>{mode === 'login' ? t.login.logIn : t.login.signUp}</h1>
        <LanguageSelect />
      </div>
      {isSignedUp ? (
        <p className="notice" role="status">{t.login.signedUp}</p>
      ) : (
        isLoginLost && <p className="notice">{t.login.loginLost}</p>
      )}
      {mode === 'login' ? (
        <>
          <LoginForm email={email} onEmailChange={setEmail} onLoggedIn={onLoggedIn} />
          <p>
            {t.login.noAccount}{' '}
            <button type="button" className="text" onClick={() => change('signup')}>
              {t.login.signUp}
            </button>
          </p>
        </>
      ) : (
        <>
          <SignUpForm
            email={email}
            onEmailChange={setEmail}
            onSignedUp={() => {
              setSignedUp(true);
              setMode('login');
            }}
          />
          <p>
            {t.login.hasAccount}{' '}
            <button type="button" className="text" onClick={() => change('login')}>
              {t.login.logIn}
            </button>
          </p>
        </>
      )}
    </main>
  );
}

function EmailField({ email, onEmailChange, error }: FormProps & { error?: string }) {
  return (
    <div className="field">
      <label>
        <span>{t.login.email}</span>
        <input
          type="email"
          autoComplete="username"
          value={email}
          aria-invalid={Boolean(error)}
          onChange={(event) => onEmailChange(event.target.value)}
        />
      </label>
      {error && <p className="fieldError">{error}</p>}
    </div>
  );
}

function LoginForm({ email, onEmailChange, onLoggedIn }: FormProps & { onLoggedIn(): void }) {
  const [password, setPassword] = useState('');
  const action = useAction();
  const errors = action.error?.fieldErrors;

  function submit(event: FormEvent) {
    event.preventDefault();
    void action.run(async () => {
      await logIn(email, password);
      onLoggedIn();
    });
  }

  return (
    <form noValidate onSubmit={submit}>
      <EmailField email={email} onEmailChange={onEmailChange} error={errors?.email} />
      <div className="field">
        <label>
          <span>{t.password.label}</span>
          <input
            type="password"
            autoComplete="current-password"
            value={password}
            aria-invalid={Boolean(errors?.password)}
            onChange={(event) => setPassword(event.target.value)}
          />
        </label>
        {errors?.password && <p className="fieldError">{errors.password}</p>}
      </div>
      {action.error?.message && (
        <p className="actionError" role="alert">
          {action.error.message}
        </p>
      )}
      <button type="submit" className="primary" disabled={action.isBusy}>
        {t.login.logIn}
      </button>
    </form>
  );
}

function SignUpForm({ email, onEmailChange, onSignedUp }: FormProps & { onSignedUp(): void }) {
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const action = useAction();
  const errors = action.error?.fieldErrors;

  function submit(event: FormEvent) {
    event.preventDefault();
    void action.run(async () => {
      assertSamePassword(password, confirmation);
      await signUp({ email, displayName, password });
      onSignedUp();
    });
  }

  return (
    <form noValidate onSubmit={submit}>
      <EmailField email={email} onEmailChange={onEmailChange} error={errors?.email} />
      <div className="field">
        <label>
          <span>{t.login.displayName}</span>
          <input
            autoComplete="nickname"
            value={displayName}
            aria-invalid={Boolean(errors?.displayName)}
            onChange={(event) => setDisplayName(event.target.value)}
          />
        </label>
        {errors?.displayName && <p className="fieldError">{errors.displayName}</p>}
      </div>
      <NewPasswordFields
        label={t.password.label}
        confirmationLabel={t.password.confirmation}
        password={password}
        confirmation={confirmation}
        passwordError={errors?.password}
        confirmationError={errors?.confirmation}
        onChange={(nextPassword, nextConfirmation) => {
          setPassword(nextPassword);
          setConfirmation(nextConfirmation);
        }}
      />
      {action.error?.message && (
        <p className="actionError" role="alert">
          {action.error.message}
        </p>
      )}
      <button type="submit" className="primary" disabled={action.isBusy}>
        {t.login.submitSignUp}
      </button>
    </form>
  );
}
