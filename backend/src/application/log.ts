// O-11: 이메일이나 제목이 들어가지 않도록 값의 타입에서 문자열을 막는다.
export function logEvent(event: string, values: Record<string, number | boolean> = {}): void {
  const items = Object.entries(values).map(([name, value]) => ` ${name}=${value}`);
  console.log(`[event] ${event}${items.join('')}`);
}

export function logError(error: unknown): void {
  if (!(error instanceof Error)) {
    console.error('[error] name=unknown');
    return;
  }
  const { code, constraint } = error as Error & { code?: unknown; constraint?: unknown };
  let summary = `[error] name=${error.name}`;
  if (typeof code === 'string') summary += ` code=${code}`;
  if (typeof constraint === 'string') summary += ` constraint=${constraint}`;
  // O-12: 스택에는 오류 문구가 들어 있고, pg의 문구에는 SQL 매개변수가 들어갈 수 있다.
  const frames = (error.stack ?? '')
    .replace(error.message, () => '')
    .split('\n')
    .filter((line) => /^\s+at /.test(line));
  console.error([summary, ...frames].join('\n'));
}
