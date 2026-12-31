import { useEffect, useState } from 'react';

type Result<T> = { status: 'loading' } | { status: 'error'; error: unknown } | { status: 'loaded'; data: T };
// isReloading: 앞 데이터를 보이며 새 결과를 기다리는 중
export type Load<T> = Result<T> & { isReloading: boolean; reload(): void };

// load의 함수 동일성이 조회 조건이다. 인라인 함수를 넘기면 요청이 끝없이 반복되므로 모듈 함수나 useCallback을 넘긴다
export function useLoad<T>(load: () => Promise<T>): Load<T> {
  const [attempt, setAttempt] = useState(0);
  const [done, setDone] = useState<{ load: () => Promise<T>; attempt: number; result: Result<T> } | null>(null);
  // 같은 조건의 reload는 새 결과가 올 때까지 앞 데이터를 준다. 화면이 깜박이면 스크롤과 입력을 잃는다
  const isCurrent = done !== null && done.load === load && (done.attempt === attempt || done.result.status === 'loaded');
  // 조건이 A, B, A로 바뀌어도 옛 A의 결과가 보이지 않도록 바로 버린다 (L-15)
  if (done !== null && !isCurrent) setDone(null);

  useEffect(() => {
    let isStale = false;
    const finish = (result: Result<T>) => {
      if (!isStale) setDone({ load, attempt, result });
    };
    load().then(
      (data) => finish({ status: 'loaded', data }),
      (error: unknown) => finish({ status: 'error', error }),
    );
    // L-15: 늦게 온 응답은 버린다
    return () => {
      isStale = true;
    };
  }, [load, attempt]);

  const result: Result<T> = isCurrent ? done.result : { status: 'loading' };
  const isReloading = isCurrent && done.attempt !== attempt;
  return { ...result, isReloading, reload: () => setAttempt((count) => count + 1) };
}

// 모두 받을 때까지 기다릴 조회. 실패하면 실패한 것을 모두 다시 조회한다
export function pendingOf(...loads: Load<unknown>[]): Load<unknown> | undefined {
  const failed = loads.filter((load) => load.status === 'error');
  return failed[0]
    ? { ...failed[0], reload: () => failed.forEach((load) => load.reload()) }
    : loads.find((load) => load.status !== 'loaded');
}
