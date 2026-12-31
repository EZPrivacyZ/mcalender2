// 화면 시험 도구. 시험 파일마다 전용 DB 스키마, 백엔드, 화면 서버, 시계, 브라우저를 갖는다. 그래서 파일끼리 동시에 돌려도 섞이지 않는다.
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { extname, join } from 'node:path';
import { parseEnv } from 'node:util';
import { createApp } from '../../backend/src/app.ts';
import { loadConfig } from '../../backend/src/config.ts';
import { createClock } from '../../backend/src/infrastructure/clock.ts';

const backend = join(import.meta.dirname, '../../backend');
const { chromium } = createRequire(join(import.meta.dirname, '../../frontend/package.json'))('playwright-core');
const { Client } = createRequire(join(backend, 'package.json'))('pg');
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.map': 'application/json' };

export const WEB = 'http://app.mcalendar.test';
export const API = 'http://api.mcalendar.test'; // run.mjs가 이 주소로 빌드한다. WEB과 같은 사이트라 갱신 쿠키가 전송된다
export const PASSWORD = 'plan#2027';

async function saveCoverage(page) {
  const entries = (await page.coverage.stopJSCoverage()).filter((entry) => entry.url.includes('/assets/'));
  mkdirSync(process.env.E2E_COVERAGE, { recursive: true });
  writeFileSync(join(process.env.E2E_COVERAGE, `${randomBytes(6).toString('hex')}.json`), JSON.stringify(entries.map(({ url, functions }) => ({ url, functions }))));
}

// now는 한국 시각이다. 서버와 브라우저가 함께 쓴다
export async function startStack({ now = '2027-01-08T09:00', accessTokenMinutes = 100_000 } = {}) {
  const dist = process.env.E2E_DIST;
  if (!dist) throw new Error('node test/frontend/run.mjs [시험 파일]로 실행하세요.');
  const env = parseEnv(readFileSync(join(backend, '.env.test'), 'utf8'));
  const databaseUrl = new URL(env.DATABASE_URL);
  if (!databaseUrl.pathname.endsWith('_test')) throw new Error('시험 데이터베이스의 이름은 _test로 끝나야 합니다.');
  const schema = `e2e_${randomBytes(6).toString('hex')}`;
  const admin = new Client(env.DATABASE_URL);
  await admin.connect();
  await admin.query(`CREATE SCHEMA ${schema}; SET search_path TO ${schema}`);
  await admin.query(readFileSync(join(backend, 'db/schema.sql'), 'utf8'));
  databaseUrl.searchParams.set('options', `-c search_path=${schema}`);

  const instant = () => Temporal.Instant.from(`${now}+09:00`);
  const config = loadConfig({ ...env, DATABASE_URL: databaseUrl.href, FRONTEND_ORIGIN: WEB });
  const { app, pool } = createApp({ ...config, accessTokenMinutes }, createClock(instant));
  const api = app.listen(0);
  const web = createServer((request, response) => {
    const { pathname } = new URL(request.url, WEB);
    const file = extname(pathname) ? pathname : '/index.html';
    try {
      const body = readFileSync(join(dist, file));
      response.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream' }).end(body);
    } catch {
      response.writeHead(404).end();
    }
  }).listen(0);
  await Promise.all([once(api, 'listening'), once(web, 'listening')]);
  const apiUrl = `http://localhost:${api.address().port}`;
  const browser = await chromium.launch({
    channel: 'msedge',
    args: [
      `--host-resolver-rules=MAP app.mcalendar.test:80 127.0.0.1:${web.address().port},MAP api.mcalendar.test:80 127.0.0.1:${api.address().port}`,
    ],
  });

  const stack = {
    browser,
    apiUrl,
    async setNow(value) {
      now = value;
      for (const context of browser.contexts()) for (const page of context.pages()) await page.clock.setFixedTime(new Date(instant().epochMilliseconds));
    },
    // 브라우저(로그인)를 새로 하나 연다. 같은 로그인의 다른 탭은 openTab(page.context())
    async openPage({ width = 1280, height = 800, ...options } = {}) {
      const context = await browser.newContext({ viewport: { width, height }, timezoneId: 'Asia/Seoul', locale: 'ko-KR', ...options });
      const close = context.close.bind(context);
      context.close = async () => {
        for (const page of context.pages()) await page.close(); // 커버리지를 모으고 닫는다
        await close();
      };
      return stack.openTab(context);
    },
    async openTab(context) {
      const page = await context.newPage();
      page.problems = []; // 콘솔 오류. 4xx와 5xx 응답의 안내 줄은 뺀다
      page.on('console', (m) => m.type() === 'error' && !m.text().startsWith('Failed to load resource') && page.problems.push(m.text()));
      page.on('pageerror', (error) => page.problems.push(String(error)));
      await page.clock.setFixedTime(new Date(instant().epochMilliseconds));
      if (process.env.E2E_COVERAGE) {
        await page.coverage.startJSCoverage();
        // 페이지를 떠나면 앞 화면의 기록이 사라지므로 떠나기 전에 모은다
        for (const leave of ['goto', 'reload', 'goBack', 'close']) {
          const original = page[leave].bind(page);
          page[leave] = async (...args) => {
            await saveCoverage(page);
            if (leave !== 'close') await page.coverage.startJSCoverage();
            return original(...args);
          };
        }
      }
      return page;
    },
    // API를 바로 부른다. 자료를 준비할 때 쓴다
    async call(token, method, path, body) {
      const response = await fetch(apiUrl + path, {
        method,
        headers: { Authorization: `Bearer ${token}`, ...(body && { 'Content-Type': 'application/json' }) },
        body: body && JSON.stringify(body),
      });
      const text = await response.text();
      if (!response.ok) throw new Error(`${method} ${path} ${response.status} ${text}`);
      return text ? JSON.parse(text) : undefined;
    },
    // 가입하고 API용 토큰을 준다
    async signUp(displayName, email = `${randomBytes(5).toString('hex')}@example.com`) {
      await stack.call('', 'POST', '/api/auth/signup', { email, displayName, password: PASSWORD });
      const response = await fetch(`${apiUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEB },
        body: JSON.stringify({ email, password: PASSWORD }),
      });
      return { email, displayName, password: PASSWORD, token: (await response.json()).accessToken };
    },
    // 화면을 거치지 않고 이 브라우저를 로그인시킨 뒤 path를 연다
    async logIn(page, user, path = '/') {
      const response = await page.context().request.post(`${apiUrl}/api/auth/login`, {
        headers: { Origin: WEB },
        data: { email: user.email, password: PASSWORD },
      });
      const value = /refreshToken=([^;]+)/.exec(response.headers()['set-cookie'])[1];
      await page.context().addCookies([{ name: 'refreshToken', value, domain: 'api.mcalendar.test', path: '/api/auth', httpOnly: true, sameSite: 'Lax' }]);
      await page.goto(WEB + path);
    },
    sql: async (text, values) => (await pool.query(text, values)).rows,
    async close() {
      for (const context of browser.contexts()) for (const page of context.pages()) await page.close();
      await browser.close();
      web.close();
      api.closeAllConnections();
      api.close();
      await pool.end();
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    },
  };
  return stack;
}
