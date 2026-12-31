import { useId, useState } from 'react';
import { getTheme, language, LANGUAGES, setLanguage, setTheme, t, THEMES, type Language, type Theme } from '../settings.ts';
import styles from './SettingsControls.module.css';

// 고르면 바로 적용하고 브라우저에 저장한다 (FR-21)
export function LanguageSelect() {
  return (
    <select aria-label={t.settings.language} value={language} onChange={(event) => setLanguage(event.target.value as Language)}>
      {Object.entries(LANGUAGES).map(([value, { texts }]) => (
        <option key={value} value={value} lang={value}>
          {texts.languageName}
        </option>
      ))}
    </select>
  );
}

// W-06의 '화면 설정' (FR-21, FR-22)
export function SettingsSection() {
  const titleId = useId();
  const [theme, setChosen] = useState(getTheme);
  return (
    <section aria-labelledby={titleId}>
      <h2 id={titleId}>{t.settings.title}</h2>
      <div className={styles.pair}>
        <div className="field">
          <label>
            <span>{t.settings.language}</span>
            <LanguageSelect />
          </label>
        </div>
        <div className="field">
          <label>
            <span>{t.settings.theme}</span>
            <select
              aria-label={t.settings.theme}
              value={theme}
              onChange={(event) => {
                const next = event.target.value as Theme;
                setTheme(next);
                setChosen(next);
              }}
            >
              {THEMES.map((value) => (
                <option key={value} value={value}>
                  {t.settings.themes[value]}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>
    </section>
  );
}
