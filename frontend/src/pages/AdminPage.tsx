import { ApiError, getStats } from '../api.ts';
import { LoadMessage } from '../components/LoadMessage.tsx';
import { errorText, t } from '../settings.ts';
import { useLoad } from '../useLoad.ts';
import styles from './AdminPage.module.css';

// W-07. 관리자인지는 서버가 판단한다 (L-18)
export function AdminPage() {
  const stats = useLoad(getStats);
  if (stats.status === 'error' && stats.error instanceof ApiError && stats.error.status === 403) {
    return <p className="status">{errorText(stats.error.message)}</p>;
  }
  if (stats.status !== 'loaded') return <LoadMessage load={stats} />;
  const { userCount, userCountTarget, averageScheduleCount, averageScheduleCountTarget } = stats.data;
  return (
    <table className={styles.table}>
      <thead>
        <tr>
          <th scope="col">{t.admin.metric}</th>
          <th scope="col">{t.admin.current}</th>
          <th scope="col">{t.admin.target}</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <th scope="row">{t.admin.userCount}</th>
          <td>{t.admin.users(userCount)}</td>
          <td>{t.admin.users(userCountTarget)}</td>
        </tr>
        <tr>
          <th scope="row">{t.admin.averageSchedules}</th>
          <td>{t.admin.schedules(averageScheduleCount)}</td>
          <td>{t.admin.schedulesTarget(averageScheduleCountTarget)}</td>
        </tr>
      </tbody>
    </table>
  );
}
