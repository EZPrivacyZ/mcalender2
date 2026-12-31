import { t } from '../settings.ts';
import type { Load } from '../useLoad.ts';

// 불러오는 중과 조회 오류 (와이어프레임 2.3)
export function LoadMessage({ load }: { load: Load<unknown> }) {
  if (load.status === 'loaded') return null;
  if (load.status === 'loading') return <p className="status">{t.load.loading}</p>;
  return (
    <div className="status">
      <p role="alert">{t.load.failed}</p>
      <button type="button" onClick={load.reload}>
        {t.load.retry}
      </button>
    </div>
  );
}
