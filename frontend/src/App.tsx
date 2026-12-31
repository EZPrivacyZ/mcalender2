import { useEffect, useState, useSyncExternalStore } from 'react';
import { BrowserRouter, Navigate, NavLink, Route, Routes, useLocation } from 'react-router';
import { getAccount, logOut, onLoginLost } from './api.ts';
import { LoadMessage } from './components/LoadMessage.tsx';
import { AdminPage } from './pages/AdminPage.tsx';
import { CalendarPage } from './pages/CalendarPage.tsx';
import { ListPage } from './pages/ListPage.tsx';
import { LoginPage } from './pages/LoginPage.tsx';
import { MyPage } from './pages/MyPage.tsx';
import { SharePage } from './pages/SharePage.tsx';
import { language, onLanguageChange, t } from './settings.ts';
import { useAction } from './useAction.ts';
import { useLoad } from './useLoad.ts';

type LoginState = 'in' | 'out' | 'lost';

export function App() {
  useSyncExternalStore(onLanguageChange, () => language); // 언어를 바꾸면 전체를 다시 그린다
  // 로그인 여부는 주소가 아니라 이 상태가 정하므로 뒤로 가기로 데이터가 보이지 않는다 (BR-01)
  const [login, setLogin] = useState<LoginState>('in');
  return (
    <BrowserRouter>
      {login === 'in' ? (
        <Shell onOut={setLogin} />
      ) : (
        <Routes>
          <Route path="/login" element={<LoginPage isLoginLost={login === 'lost'} onLoggedIn={() => setLogin('in')} />} />
          <Route path="*" element={<Navigate to="/login" replace />} />
        </Routes>
      )}
    </BrowserRouter>
  );
}

// 로그인할 때마다 새로 만들어지므로 앞 사용자의 정보가 남지 않는다
function Shell({ onOut }: { onOut(login: 'out' | 'lost'): void }) {
  const account = useLoad(getAccount);
  const location = useLocation();
  const logout = useAction();
  const hasAccount = account.status === 'loaded';
  // '다시 로그인하세요'는 이 화면에서 로그인한 적이 있을 때만 보인다
  useEffect(() => onLoginLost(() => onOut(hasAccount ? 'lost' : 'out')), [hasAccount, onOut]);

  if (account.status !== 'loaded') return <LoadMessage load={account} />;
  const user = account.data;

  return (
    <>
      <header>
        <span className="appName">MCalendar</span>
        <nav>
          <NavLink to="/" end>{t.menu.calendar}</NavLink>
          <NavLink to="/list">{t.menu.list}</NavLink>
          <NavLink to="/share">{t.menu.share}</NavLink>
          <NavLink to="/my">{t.menu.my}</NavLink>
          {user.isAdmin && <NavLink to="/admin">{t.menu.admin}</NavLink>}
        </nav>
        <span className="userName">{user.displayName}</span>
        <button
          type="button"
          disabled={logout.isBusy}
          onClick={() =>
            void logout.run(async () => {
              await logOut();
              onOut('out');
            })
          }
        >
          {t.menu.logOut}
        </button>
      </header>
      {logout.error && (
        <p className="actionError" role="alert">
          {logout.error.message}
        </p>
      )}
      {/* 메뉴를 누르면 같은 화면이어도 새로 만든다. 캘린더는 오늘, 통계는 새 집계가 된다 */}
      <main key={location.key}>
        <Routes>
          <Route path="/" element={<CalendarPage />} />
          <Route path="/list" element={<ListPage />} />
          <Route path="/share" element={<SharePage />} />
          <Route path="/my" element={<MyPage account={user} />} />
          <Route path="/admin" element={<AdminPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
    </>
  );
}
