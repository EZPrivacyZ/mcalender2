import { useRef, useState } from 'react';
import { ApiError } from './api.ts';
import { translateError } from './settings.ts';

export type Action = { isBusy: boolean; error: ApiError | null; run(work: () => Promise<void>): Promise<void> };

export function useAction(): Action {
  // 다시 그리기 전의 두 번째 누름은 상태로는 막지 못한다 (와이어프레임 2.3)
  const isRunning = useRef(false);
  const [isBusy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  async function run(work: () => Promise<void>): Promise<void> {
    if (isRunning.current) return;
    isRunning.current = true;
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (thrown) {
      if (!(thrown instanceof ApiError)) throw thrown;
      setError(thrown);
    } finally {
      isRunning.current = false;
      setBusy(false);
    }
  }

  // 상태에는 원문을 두어, 떠 있는 오류도 언어를 바꾸면 바뀐다
  return { isBusy, error: error && translateError(error), run };
}
