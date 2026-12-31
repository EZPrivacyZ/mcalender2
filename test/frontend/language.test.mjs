// FE-15, FE-16: 언어와 테마 고르기, 영어와 일본어 화면. E2E_SHOTS=폴더 를 주면 화면마다 그림을 저장한다
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { startStack, WEB } from './kit.mjs';

const SIZES = [{ width: 360, height: 740 }, { width: 1280, height: 800 }];
let stack;
let me;

before(async () => {
  stack = await startStack();
  me = await stack.signUp('Jimin');
  const [owner, waiting] = [await stack.signUp('Seojun'), await stack.signUp('Mina')];
  await stack.sql('UPDATE users SET is_admin = true WHERE email = $1', [me.email]);
  for (const user of [me, owner]) [{ id: user.base }] = await stack.call(user.token, 'GET', '/api/categories');
  const work = await stack.call(me.token, 'POST', '/api/categories', { name: 'Work' });
  const add = (user, title, startDate, endDate, extra = {}) =>
    stack.call(user.token, 'POST', '/api/schedules', { title, startDate, endDate, recurrence: 'none', categoryId: user.base, ...extra });
  await add(me, 'Overdue report', '2027-01-04', '2027-01-04', { startTime: '09:00', endTime: '11:00' });
  const done = await add(me, 'Kickoff', '2027-01-05', '2027-01-05', { startTime: '10:00', endTime: '12:00' });
  await stack.call(me.token, 'PUT', `/api/schedules/${done.id}/completions/0`);
  await add(me, 'Workshop', '2027-01-07', '2027-01-12', { startTime: '10:00', endTime: '18:00', categoryId: work.id });
  await add(me, 'Weekly sync', '2027-01-08', '2027-01-08', { startTime: '14:00', endTime: '15:00', recurrence: 'weekly' });
  for (const title of ['A', 'B', 'C']) await add(me, title, '2027-01-14', '2027-01-14');
  await add(me, 'Next year', '2027-12-30', '2028-01-02');
  await add(owner, 'Shared plan', '2027-01-08', '2027-01-09');
  const ask = (from, to) => stack.call(from.token, 'POST', '/api/share-requests', { email: to.email, reason: 'Team planning' });
  const approve = async (user) => {
    const [request] = (await stack.call(user.token, 'GET', '/api/shares')).receivedRequests;
    await stack.call(user.token, 'POST', `/api/share-requests/${request.id}/approve`, { categoryIds: [user.base] });
  };
  await ask(me, owner);
  await approve(owner);
  await ask(owner, me);
  await approve(me);
  await ask(waiting, me);
  await ask(me, waiting);
});
after(() => stack?.close());

async function open(t, options) {
  const page = await stack.openPage(options);
  page.setDefaultTimeout(5_000);
  t.after(() => page.context().close());
  return page;
}
const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const field = (scope, name) => scope.getByLabel(name, { exact: true });
const heading = (page, name) => page.getByRole('heading', { name, exact: true });
const see = (scope, value) => scope.getByText(value, { exact: true }).first().waitFor();
// allTextContents는 화면이 그려지기를 기다리지 않는다
async function optionsOf(select) {
  await select.waitFor();
  return select.locator('option').allTextContents();
}
const root = (page) => page.evaluate(() => ({ ...document.documentElement.dataset, lang: document.documentElement.lang }));
const background = (page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
const DARK = 'rgb(28, 28, 28)';

function requestsOf(page) {
  const sent = [];
  page.on('request', (request) => new URL(request.url()).pathname.startsWith('/api/') && sent.push(request.url()));
  return sent;
}

test('FR-21 로그인 화면에서 언어를 고르면 입력과 떠 있는 오류가 남고, 다시 접속해도 유지한다', async (t) => {
  const page = await open(t);
  await page.goto(`${WEB}/login`);
  assert.deepEqual(await optionsOf(field(page, '언어 (Language)')), ['한국어', 'English', '日本語']);
  await field(page, '이메일').fill(me.email);
  await field(page, '비밀번호').fill('wrong#2027');
  await button(page, '로그인').click();
  await see(page, '이메일 또는 비밀번호가 맞지 않습니다. 확인하고 다시 입력하세요.');

  const sent = requestsOf(page);
  await field(page, '언어 (Language)').selectOption('en');
  await heading(page, 'Log in').waitFor();
  await see(page, 'The email or password is incorrect. Check them and try again.');
  assert.equal(await field(page, 'Email').inputValue(), me.email);
  await field(page, 'Language').selectOption('ja');
  await see(page, 'メールアドレスまたはパスワードが正しくありません。確認してもう一度入力してください。');
  assert.deepEqual(sent, []);
  assert.equal((await root(page)).lang, 'ja');

  await field(page, 'パスワード').fill(me.password);
  await button(page, 'ログイン').click();
  await button(page, 'ログアウト').click();
  await heading(page, 'ログイン').waitFor();
  await page.reload();
  await heading(page, 'ログイン').waitFor();
  // 같은 브라우저에서 새 탭으로 다시 접속해도 유지한다
  const tab = await stack.openTab(page.context());
  await tab.goto(WEB);
  await heading(tab, 'ログイン').waitFor();
  assert.deepEqual(page.problems, []);
});

test('FR-21 FR-22 마이페이지에서 고르면 바로 바뀌고, 입력이 남고, 로그아웃 뒤에도 유지한다', async (t) => {
  const page = await open(t, { colorScheme: 'light' });
  await stack.logIn(page, me, '/my');
  const settings = page.getByRole('region', { name: '화면 설정', exact: true });
  assert.deepEqual(await optionsOf(field(settings, '테마')), ['시스템 설정', '밝게', '어둡게']);
  assert.equal(await field(settings, '테마').inputValue(), 'system');
  await button(page, '추가').click();
  await see(page, '카테고리 이름을 1~20자로 입력하세요.');
  await field(page, '새 카테고리 이름 (20자까지)').fill('Draft');

  const sent = requestsOf(page);
  await field(settings, '테마').selectOption('dark');
  assert.equal(await background(page), DARK);
  await field(settings, '언어 (Language)').selectOption('en');
  await see(page, 'Enter a category name of 1 to 20 characters.');
  assert.equal(await field(page, 'New category name (up to 20 characters)').inputValue(), 'Draft');
  assert.equal(await field(page, 'Theme').inputValue(), 'dark');
  assert.deepEqual(sent, []);
  assert.deepEqual(await page.evaluate(() => ({ ...localStorage })), { 'mcalendar.language': 'en', 'mcalendar.theme': 'dark' });

  await button(page, 'Log out').click();
  await heading(page, 'Log in').waitFor();
  await page.reload();
  await heading(page, 'Log in').waitFor();
  assert.deepEqual(await root(page), { theme: 'dark', lang: 'en' });
  assert.equal(await background(page), DARK);

  await stack.logIn(page, me, '/my');
  await field(page, 'Theme').selectOption('system');
  assert.notEqual(await background(page), DARK);
  assert.deepEqual(await page.evaluate(() => ({ ...localStorage })), { 'mcalendar.language': 'en' });
  assert.deepEqual(page.problems, []);
});

test('FR-21 FR-22 저장할 수 없는 브라우저에서도 그 탭에는 적용된다', async (t) => {
  const page = await open(t, { colorScheme: 'light' });
  await page.addInitScript(() => Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('blocked', 'SecurityError'); } }));
  await stack.logIn(page, me, '/my');
  await field(page, '언어 (Language)').selectOption('ja');
  await field(page, 'テーマ').selectOption('dark');
  await heading(page, '表示設定').waitFor();
  assert.equal(await background(page), DARK);
  assert.deepEqual(page.problems, []);
});

test('FR-21 모르는 언어 값이면 한국어로 열린다', async (t) => {
  const page = await open(t);
  await page.addInitScript(() => localStorage.setItem('mcalendar.language', 'xx'));
  await page.goto(`${WEB}/login`);
  await heading(page, '로그인').waitFor();
  assert.equal((await root(page)).lang, 'ko');
  assert.deepEqual(page.problems, []);
});

test('FR-21 일본어 화면은 일본어 글꼴을 먼저 쓴다', async (t) => {
  const page = await open(t);
  await page.addInitScript(() => localStorage.setItem('mcalendar.language', 'ja'));
  await page.goto(`${WEB}/login`);
  const fonts = await button(page, 'ログイン').evaluate((element) => getComputedStyle(element).fontFamily);
  assert.match(fonts, /^"Yu Gothic UI"/);
});

const NAMES = {
  en: {
    calendar: 'Calendar', list: 'List', share: 'Sharing', my: 'My page', admin: 'Admin', week: 'Week', day: 'Day', add: 'Add',
    close: 'Close', cancel: 'Cancel', remove: 'Delete', filter: 'Filter', sort: 'Sort', stop: 'Stop sharing', unsubscribe: 'Unsubscribe',
    approve: 'Approve', reset: 'Change password', signUp: 'Sign up', logOut: 'Log out', language: 'Language', more: '3 more', save: 'Save',
  },
  ja: {
    calendar: 'カレンダー', list: 'リスト', share: '共有', my: 'マイページ', admin: '管理者', week: '週', day: '日', add: '登録',
    close: '閉じる', cancel: 'キャンセル', remove: '削除', filter: 'フィルター', sort: '並べ替え', stop: '共有を停止', unsubscribe: '購読解除',
    approve: '承認', reset: 'パスワードの変更', signUp: '会員登録', logOut: 'ログアウト', language: '言語 (Language)', more: 'ほか3件', save: '保存',
  },
};

// 자료를 바꾸지 않으므로 함께 돌린다
describe('모든 화면', { concurrency: 2 }, () => {
  for (const [language, names] of Object.entries(NAMES)) {
    for (const size of SIZES) {
      test(`FR-21 한국어로 연 뒤 ${language}로 바꾸면 ${size.width}px의 모든 화면에 한글이 없고 넘치지 않는다`, async (t) => {
        const page = await open(t, size);
        // 글자, aria-label, title의 한글과 한국어의 범위 기호(~), 가로 넘침. 언어를 고르는 칸은 뺀다
        const check = async (name) => {
          if (process.env.E2E_SHOTS) {
            mkdirSync(process.env.E2E_SHOTS, { recursive: true });
            await page.screenshot({ path: join(process.env.E2E_SHOTS, `${language}-${name}-${size.width}.png`) });
          }
          const bad = await page.evaluate(() => {
            const found = [];
            const width = document.documentElement.clientWidth;
            if (document.documentElement.scrollWidth > width) found.push(`넘침 ${document.documentElement.scrollWidth}`);
            for (const element of document.querySelectorAll('body *:not(script, option[lang])')) {
              const own = [...element.childNodes].filter((node) => node.nodeType === 3).map((node) => node.data);
              for (const text of [...own, element.ariaLabel, element.title]) if (/[ㄱ-ㅎㅏ-ㅣ가-힣~]/.test(text ?? '')) found.push(text);
              const box = element.getBoundingClientRect();
              if (element.matches('button, input, select, textarea, a, dialog') && box.width && (box.left < -0.5 || box.right > width + 0.5)) found.push(`밖 ${element.outerHTML.slice(0, 80)}`);
            }
            return found;
          });
          assert.deepEqual(bad, [], name);
        };
        const go = (name) => page.getByRole('navigation').getByRole('link', { name, exact: true }).click();
        const dialog = page.getByRole('dialog');
        const closeDialog = async (name) => {
          await button(dialog, name).click();
          await dialog.waitFor({ state: 'detached' });
        };

        await stack.logIn(page, me, '/');
        await page.locator('[data-occurrence]').first().waitFor(); // 한국어로 한 번 그린다
        await go('마이페이지');
        await field(page, '언어 (Language)').selectOption(language);
        await page.getByText('Work', { exact: true }).waitFor();
        await button(page, names.reset).click();
        await page.locator('.fieldError').first().waitFor();
        await check('my');
        await button(page, names.remove).click();
        await dialog.waitFor();
        await check('my-delete');
        await closeDialog(names.cancel);

        await go(names.calendar);
        await page.locator('[data-view="month"] [data-occurrence]').first().waitFor();
        await check('month');
        if (size.width === 360) assert.equal(await page.locator('.filterToggle').evaluate((toggle, name) => {
          const add = [...document.querySelectorAll('button')].find((element) => element.textContent === name);
          return Math.abs(add.getBoundingClientRect().top - toggle.getBoundingClientRect().top) < 2;
        }, names.add), true, '도구 줄이 한 줄이다');
        await button(page, names.week).click();
        await page.locator('[data-view="week"] [data-occurrence]').first().waitFor();
        await check('week');
        await page.locator('[data-view="week"] [data-occurrence][data-mine="true"]').filter({ hasText: 'Weekly sync' }).click();
        await button(dialog, names.save).waitFor();
        await check('edit');
        await button(dialog, names.remove).click();
        await button(dialog.last(), names.cancel).waitFor();
        await check('delete');
        await button(dialog.last(), names.cancel).click();
        await closeDialog(names.close);
        await page.locator('[data-occurrence][data-mine="false"]').first().click();
        await dialog.locator('dl').waitFor();
        await check('view');
        await closeDialog(names.close);
        await button(page, names.day).click();
        await page.locator('[data-view="day"]').waitFor();
        await check('day');
        await button(page, names.add).click();
        await button(dialog, names.save).click();
        await dialog.locator('.fieldError').first().waitFor();
        await check('new');
        await closeDialog(names.close);

        await go(names.list);
        await page.locator('tr[data-schedule]').first().waitFor();
        await check('list');
        if (size.width === 360) await button(page, names.filter).click();
        await page.locator('fieldset input').first().uncheck();
        await page.locator('input[type=date]').first().fill('2027-01-01');
        await page.locator('.fieldError').waitFor();
        await check('list-filter');
        await go(names.share);
        await button(page, names.approve).click();
        await page.locator('.fieldError').first().waitFor();
        await check('share');
        for (const [name, label] of [['stop', names.stop], ['unsubscribe', names.unsubscribe]]) {
          await button(page, label).click();
          await dialog.waitFor();
          await check(name);
          await closeDialog(names.cancel);
        }
        await go(names.admin);
        await page.getByRole('table').waitFor();
        await check('admin');
        await button(page, names.logOut).click();
        await field(page, names.language).waitFor();
        await check('login');
        await button(page, names.signUp).click();
        await page.locator('input[autocomplete=nickname]').waitFor();
        await check('signup');
        assert.deepEqual(page.problems, []);
      });
    }
  }
});
