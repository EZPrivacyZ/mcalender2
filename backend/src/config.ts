import { createPrivateKey } from 'node:crypto';
import type { KeyObject } from 'node:crypto';

export type Config = {
  mode: 'development' | 'production';
  databaseUrl: string;
  port: number;
  frontendOrigin: string;
  jwtPrivateKey: KeyObject;
  accessTokenMinutes: number;
  refreshTokenDays: number;
  cookieSecure: boolean;
  swaggerUi: boolean;
};

// O-02: 문제를 모두 모아 한 번에 알린다. 비밀번호나 키가 섞일 수 있어 값과 원래 예외의 문구는 넣지 않는다.
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const problems: string[] = [];

  function read<T>(name: string, parse: (value: string) => T | undefined, formatProblem: string): T {
    const value = env[name];
    const parsed = value ? parse(value) : undefined;
    if (parsed === undefined) {
      problems.push(`환경 변수 ${name}: ${value ? formatProblem : '값이 없습니다.'}`);
    }
    // undefined가 하나라도 있으면 아래에서 던지므로 밖으로 나가지 않는다.
    return parsed as T;
  }

  const config: Config = {
    mode: read('NODE_ENV', parseMode, 'development 또는 production이어야 합니다.'),
    databaseUrl: read(
      'DATABASE_URL',
      parseDatabaseUrl,
      'postgres://사용자:비밀번호@호스트:포트/데이터베이스 형식이어야 합니다.',
    ),
    port: read('PORT', parsePort, '1~65535의 정수여야 합니다.'),
    frontendOrigin: read(
      'FRONTEND_ORIGIN',
      parseOrigin,
      '경로와 끝의 / 없이 http://호스트:포트 형식이어야 합니다.',
    ),
    jwtPrivateKey: read(
      'JWT_PRIVATE_KEY',
      parsePrivateKey,
      'ES256(P-256) 개인 키 PEM을 base64 한 줄로 바꾼 값이어야 합니다.',
    ),
    accessTokenMinutes: read('ACCESS_TOKEN_MINUTES', parsePositiveInteger, '1 이상의 정수여야 합니다.'),
    refreshTokenDays: read('REFRESH_TOKEN_DAYS', parsePositiveInteger, '1 이상의 정수여야 합니다.'),
    cookieSecure: read('COOKIE_SECURE', parseBoolean, 'true 또는 false여야 합니다.'),
    swaggerUi: read('SWAGGER_UI', parseBoolean, 'true 또는 false여야 합니다.'),
  };

  // O-21: 개발용 설정이 운영 모드에 남아 있으면 시작하지 않는다
  if (config.mode === 'production') {
    if (config.cookieSecure === false) problems.push('환경 변수 COOKIE_SECURE: 운영 모드에서는 true여야 합니다.');
    if (config.swaggerUi) problems.push('환경 변수 SWAGGER_UI: 운영 모드에서는 false여야 합니다.');
  }

  if (problems.length > 0) throw new Error(problems.join('\n'));
  return config;
}

function parseMode(value: string): Config['mode'] | undefined {
  return value === 'development' || value === 'production' ? value : undefined;
}

function parseDatabaseUrl(value: string): string | undefined {
  const url = URL.parse(value);
  if (!url || !['postgres:', 'postgresql:'].includes(url.protocol)) return undefined;
  return url.hostname && url.pathname.length > 1 ? value : undefined;
}

function parsePort(value: string): number | undefined {
  const port = Number(value);
  return /^\d+$/.test(value) && port >= 1 && port <= 65535 ? port : undefined;
}

// O-09: 브라우저가 보내는 Origin과 글자까지 같아야 비교할 수 있다.
function parseOrigin(value: string): string | undefined {
  const url = URL.parse(value);
  if (!url || !['http:', 'https:'].includes(url.protocol)) return undefined;
  return url.origin === value ? value : undefined;
}

function parsePrivateKey(value: string): KeyObject | undefined {
  try {
    const key = createPrivateKey(Buffer.from(value, 'base64').toString());
    const isP256 = key.asymmetricKeyType === 'ec' && key.asymmetricKeyDetails?.namedCurve === 'prime256v1';
    return isP256 ? key : undefined;
  } catch {
    return undefined;
  }
}

function parsePositiveInteger(value: string): number | undefined {
  const number = Number(value);
  return /^[1-9]\d*$/.test(value) && Number.isSafeInteger(number) ? number : undefined;
}

function parseBoolean(value: string): boolean | undefined {
  if (value === 'true') return true;
  if (value === 'false') return false;
  return undefined;
}
