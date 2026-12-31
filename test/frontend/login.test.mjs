// FE-02: 로그인·회원가입과 공통 틀 (W-01)
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { PASSWORD, WEB, startStack } from './kit.mjs';

const WRONG_LOGIN = '이메일 또는 비밀번호가 맞지 않습니다. 확인하고 다시 입력하세요.';
const EMAIL_FORMAT = '이메일 주소 형식으로 입력하세요.';
const EMAIL_TAKEN = '이미 가입된 이메일입니다. 로그인하거나 다른 이메일을 입력하세요.';
const NAME_LENGTH = '표시 이름을 1~20자로 입력하세요.';
const PASSWORD_LENGTH = '비밀번호는 8~64자로 입력하세요.';
const THREE_KINDS = '8~11자 비밀번호에는 영문, 숫자, 특수문자를 모두 넣으세요.';
const TWO_KINDS = '영문, 숫자, 특수문자 중 2종류 이상을 넣으세요.';
const CHARACTERS = '영문, 숫자, 키보드 특수문자만 쓸 수 있습니다. 공백과 한글을 빼고 입력하세요.';
const MISMATCH = '비밀번호가 서로 다릅니다. 다시 입력하세요.';
const FAILED = '처리하지 못했습니다. 연결을 확인하고 다시 시도하세요.';
const LOST = '로그인이 필요합니다. 다시 로그인하세요.';
const LOADING = '불러오는 중입니다.';
const LOAD_FAILED = '불러오지 못했습니다. 연결을 확인하고 다시 시도하세요.';
const START = '2027-01-08T09:00';

let stack;
// 시계를 옮기지 않으면 토큰은 끝나지 않는다. 1분짜리 시험만 setNow로 옮긴다
before(async () => { stack = await startStack({ now: START, accessTokenMinutes: 1 }); });
after(() => stack?.close());

async function open(t, options) {
  const page = await stack.openPage(options);
  page.setDefaultTimeout(10_000);
  t.after(async () => {
    await page.context().close();
    await stack.setNow(START);
  });
  return page;
}

const button = (page, name, options) => page.getByRole('button', { name, exact: true, ...options });
const heading = (page, name) => page.getByRole('heading', { name, exact: true });
const input = (page, label) => page.getByLabel(label, { exact: true });
const displayName = (page) => page.getByLabel(/^표시 이름/);
const fieldError = (page, control) => page.locator('.field', { has: control }).locator('.fieldError');
const menu = (page, name) => page.getByRole('navigation').getByRole('link', { name, exact: true });
const header = (page, text) => page.locator('header').getByText(text, { exact: true });
const path = (page) => new URL(page.url()).pathname;
const atLogin = async (page) => {
  await heading(page, '로그인').waitFor();
  assert.equal(path(page), '/login');
};
const loggedIn = async (page, user) => {
  await header(page, user.displayName).waitFor();
  await menu(page, '캘린더').waitFor();
};
const newEmail = () => `${crypto.randomUUID().slice(0, 8)}@example.com`;
const userCount = async () => (await stack.sql('SELECT count(*)::int AS n FROM users'))[0].n;

// OPTIONS를 뺀 요청을 센다
function watch(page, pathname) {
  const seen = [];
  page.on('request', (r) => r.method() !== 'OPTIONS' && new URL(r.url()).pathname === pathname && seen.push(r));
  return seen;
}

// 응답을 붙잡아 둔다. release()를 부르면 서버로 보낸다
async function hold(page, pattern) {
  const gate = Promise.withResolvers();
  await page.route(pattern, async (route) => {
    await gate.promise;
    await route.continue();
  });
  return () => gate.resolve();
}

async function openSignUp(page) {
  await page.goto(`${WEB}/login`);
  await button(page, '회원가입').click();
  await heading(page, '회원가입').waitFor();
}

async function fillSignUp(page, { email, name, password, confirmation = password }) {
  await input(page, '이메일').fill(email);
  await displayName(page).fill(name);
  await input(page, '비밀번호').fill(password);
  await input(page, '비밀번호 확인').fill(confirmation);
}

const signUpValues = async (page) => ({
  email: await input(page, '이메일').inputValue(),
  name: await displayName(page).inputValue(),
  password: await input(page, '비밀번호').inputValue(),
  confirmation: await input(page, '비밀번호 확인').inputValue(),
});

const submit = async (page, name, pathname) => {
  const response = page.waitForResponse((r) => r.url().endsWith(pathname) && r.request().method() === 'POST');
  await button(page, name).click();
  return response;
};

async function logInByForm(page, user, password = user.password) {
  await input(page, '이메일').fill(user.email);
  await input(page, '비밀번호').fill(password);
  return submit(page, '로그인', '/api/auth/login');
}

test('BR-01 로그인하지 않으면 어느 주소든 로그인 화면이고 메뉴와 로그인 풀림 문구가 없다', async (t) => {
  const page = await open(t);
  for (const address of ['/', '/list', '/share', '/my', '/admin', '/nowhere', '/login']) {
    await page.goto(WEB + address);
    await atLogin(page);
    assert.equal(await page.getByRole('navigation').count(), 0, address);
    assert.equal(await page.getByText(LOST).count(), 0, address);
    assert.equal(await button(page, '로그아웃').count(), 0, address);
  }
  assert.deepEqual(page.problems, []);
});

test('FR-01 가입하면 로그인으로 바뀌어 이메일이 채워지고, 로그인하면 원래 주소와 관계없이 첫 화면이 열린다', async (t) => {
  const page = await open(t);
  const email = newEmail();
  await page.goto(`${WEB}/my`);
  await atLogin(page);
  await button(page, '회원가입').click();
  for (const rule of ['8~11자: 영문, 숫자, 특수문자를 모두 포함', '12~64자: 이 중 2종류 이상 포함', '공백과 한글은 쓸 수 없습니다']) {
    await page.getByText(rule).waitFor();
  }
  await fillSignUp(page, { email, name: '지민', password: PASSWORD });
  await button(page, '가입').click();

  await heading(page, '로그인').waitFor();
  assert.equal(await page.locator('.notice').innerText(), '가입했습니다. 로그인하세요.');
  assert.equal(await page.locator('.notice').getAttribute('role'), 'status');
  assert.equal(await input(page, '이메일').inputValue(), email);
  assert.equal(await input(page, '비밀번호').inputValue(), '');

  await input(page, '비밀번호').fill(PASSWORD);
  await button(page, '로그인').click();
  await loggedIn(page, { displayName: '지민' });
  assert.equal(path(page), '/');
  assert.equal(await menu(page, '캘린더').getAttribute('aria-current'), 'page');
  for (const name of ['목록', '공유', '마이페이지']) await menu(page, name).waitFor();
  assert.equal(await menu(page, '관리자').count(), 0);
  await button(page, '로그아웃').waitFor();
  assert.deepEqual(page.problems, []);
});

test('FR-01 가입 입력의 오류는 해당 칸 아래에 나오고 입력한 내용이 유지되며 가입되지 않는다', async (t) => {
  const taken = await stack.signUp('하린');
  const page = await open(t);
  await openSignUp(page);
  const valid = { email: newEmail(), name: '지민', password: PASSWORD };
  const longEmail = `${'a'.repeat(243)}@example.com`; // 255자
  const count = await userCount();
  const cases = [
    ['이메일', { email: 'jimin' }, EMAIL_FORMAT],
    ['표시 이름', { name: '' }, NAME_LENGTH],
    ['이메일', { email: longEmail }, EMAIL_FORMAT],
    ['표시 이름', { name: '가'.repeat(21) }, NAME_LENGTH],
    ['이메일', { email: taken.email }, EMAIL_TAKEN],
    ['비밀번호', { password: 'ab1!ab1' }, PASSWORD_LENGTH],
    ['비밀번호', { password: 'mcalendar27' }, THREE_KINDS],
    ['비밀번호', { password: `a1!${'a'.repeat(62)}` }, PASSWORD_LENGTH],
    ['비밀번호', { password: 'abcdefghijkl' }, TWO_KINDS],
    ['비밀번호', { password: 'plan #2027' }, CHARACTERS],
    ['비밀번호', { password: 'plan#2027한' }, CHARACTERS],
  ];
  const controls = { 이메일: input(page, '이메일'), '표시 이름': displayName(page), 비밀번호: input(page, '비밀번호') };
  for (const [label, change, message] of cases) {
    const values = { ...valid, ...change };
    await fillSignUp(page, values);
    await submit(page, '가입', '/api/auth/signup');
    const control = controls[label];
    await fieldError(page, control).getByText(message, { exact: true }).waitFor();
    assert.equal(await page.locator('.fieldError').count(), 1, message);
    assert.equal(await control.getAttribute('aria-invalid'), 'true', message);
    assert.deepEqual(await signUpValues(page), { ...values, confirmation: values.password }, message);
    await heading(page, '회원가입').waitFor();
  }
  // 이메일과 표시 이름의 오류는 함께 나온다
  await fillSignUp(page, { ...valid, email: 'jimin', name: '' });
  await submit(page, '가입', '/api/auth/signup');
  await fieldError(page, controls['표시 이름']).getByText(NAME_LENGTH, { exact: true }).waitFor();
  await fieldError(page, controls['이메일']).getByText(EMAIL_FORMAT, { exact: true }).waitFor();
  assert.equal(await userCount(), count);
  assert.deepEqual(page.problems, []);
});

test('FR-01 비밀번호 확인이 다르면 요청을 보내지 않고 확인 칸에만 오류를 보인다', async (t) => {
  const page = await open(t);
  const requests = watch(page, '/api/auth/signup');
  await openSignUp(page);
  const values = { email: 'jimin', name: '', password: PASSWORD, confirmation: `${PASSWORD}x` };
  await fillSignUp(page, values);
  await button(page, '가입').click();
  await fieldError(page, input(page, '비밀번호 확인')).getByText(MISMATCH, { exact: true }).waitFor();
  assert.equal(await page.locator('.fieldError').count(), 1);
  assert.deepEqual(await signUpValues(page), values);

  // 고쳐서 가입하면 요청은 그때의 한 번뿐이다
  await fillSignUp(page, { email: newEmail(), name: '지민', password: PASSWORD });
  await button(page, '가입').click();
  await heading(page, '로그인').waitFor();
  assert.equal(requests.length, 1);
  assert.deepEqual(page.problems, []);
});

test('FR-01 로그인에 실패하면 [로그인] 가까이에 같은 문구가 나오고 입력이 유지된다', async (t) => {
  const user = await stack.signUp('지민');
  const page = await open(t);
  await page.goto(`${WEB}/login`);
  for (const [email, password] of [[user.email, 'wrong#2027'], [newEmail(), PASSWORD], ['', '']]) {
    await logInByForm(page, { email }, password);
    const error = page.locator('form .actionError');
    await error.getByText(WRONG_LOGIN, { exact: true }).waitFor();
    assert.equal(await error.getAttribute('role'), 'alert');
    assert.equal(await page.locator('.fieldError').count(), 0);
    assert.equal(await input(page, '이메일').inputValue(), email);
    assert.equal(await input(page, '비밀번호').inputValue(), password);
    assert.equal(path(page), '/login');
  }
  assert.deepEqual(page.problems, []);
});

test('FR-01 로그인과 회원가입을 바꾸면 이메일만 남고 비밀번호, 이름, 오류는 비운다', async (t) => {
  const page = await open(t);
  await openSignUp(page);
  await fillSignUp(page, { email: 'jimin', name: '', password: PASSWORD });
  await submit(page, '가입', '/api/auth/signup');
  await page.locator('.fieldError').first().waitFor();

  await button(page, '로그인').click();
  await heading(page, '로그인').waitFor();
  assert.equal(await input(page, '이메일').inputValue(), 'jimin');
  assert.equal(await input(page, '비밀번호').inputValue(), '');
  assert.equal(await page.locator('.fieldError').count(), 0);
  await logInByForm(page, { email: 'other@example.com' }, PASSWORD);
  await page.locator('.actionError').waitFor();

  await button(page, '회원가입').click();
  await heading(page, '회원가입').waitFor();
  assert.deepEqual(await signUpValues(page), { email: 'other@example.com', name: '', password: '', confirmation: '' });
  assert.equal(await page.locator('.actionError').count(), 0);
  assert.equal(await page.locator('.fieldError').count(), 0);
  assert.deepEqual(page.problems, []);
});

test('FR-01 가입과 로그인을 처리하는 동안 버튼이 비활성이고 두 번 보내지 않는다', async (t) => {
  const page = await open(t);
  const signups = watch(page, '/api/auth/signup');
  const logins = watch(page, '/api/auth/login');
  const email = newEmail();
  await openSignUp(page);
  await fillSignUp(page, { email, name: '지민', password: PASSWORD });
  const releaseSignUp = await hold(page, '**/api/auth/signup');
  await button(page, '가입').click();
  await button(page, '가입', { disabled: true }).waitFor();
  await input(page, '비밀번호 확인').press('Enter');
  releaseSignUp();
  await heading(page, '로그인').waitFor();
  assert.equal(signups.length, 1);

  await input(page, '비밀번호').fill(PASSWORD);
  const releaseLogIn = await hold(page, '**/api/auth/login');
  await button(page, '로그인').click();
  await button(page, '로그인', { disabled: true }).waitFor();
  await input(page, '비밀번호').press('Enter');
  releaseLogIn();
  await loggedIn(page, { displayName: '지민' });
  assert.equal(logins.length, 1);
  assert.deepEqual(page.problems, []);
});

test('FR-01 가입이나 로그인에서 연결이 안 되면 처리 오류를 보이고 입력을 유지한다', async (t) => {
  const page = await open(t);
  await page.route('**/api/auth/signup', (r) => r.abort());
  await page.route('**/api/auth/login', (r) => r.abort());
  await openSignUp(page);
  const values = { email: newEmail(), name: '지민', password: PASSWORD, confirmation: PASSWORD };
  await fillSignUp(page, values);
  await button(page, '가입').click();
  await page.locator('form .actionError').getByText(FAILED, { exact: true }).waitFor();
  assert.deepEqual(await signUpValues(page), values);

  await button(page, '로그인').click();
  await input(page, '비밀번호').fill(PASSWORD);
  await button(page, '로그인').click();
  await page.locator('form .actionError').getByText(FAILED, { exact: true }).waitFor();
  assert.equal(await input(page, '이메일').inputValue(), values.email);
  assert.equal(await input(page, '비밀번호').inputValue(), PASSWORD);
  await button(page, '로그인', { disabled: false }).waitFor();
  assert.deepEqual(page.problems, []);
});

test('FR-01 로그아웃하면 로그인 화면이고 뒤로 가기와 새로 고침으로 데이터가 보이지 않는다', async (t) => {
  const user = await stack.signUp('지민');
  const page = await open(t);
  await page.goto(`${WEB}/login`);
  await logInByForm(page, user);
  await loggedIn(page, user);
  await menu(page, '마이페이지').click();
  await page.getByRole('region', { name: '카테고리', exact: true }).getByRole('listitem').first().waitFor();
  await button(page, '로그아웃').click();
  await atLogin(page);
  assert.equal(await page.getByText(LOST).count(), 0);
  assert.deepEqual((await page.context().cookies()).filter((c) => c.domain === 'api.mcalendar.test'), []);

  const assertNoData = async () => {
    await atLogin(page);
    assert.equal(await page.getByRole('navigation').count(), 0);
    assert.equal(await page.getByText(user.email).count(), 0);
    assert.equal(await page.getByText(user.displayName, { exact: true }).count(), 0);
    assert.equal(await page.getByRole('region', { name: '카테고리', exact: true }).count(), 0);
  };
  await page.goBack();
  await assertNoData();
  await page.goForward();
  await assertNoData();
  await page.reload();
  await assertNoData();
  assert.equal(await page.getByText(LOST).count(), 0);
  assert.deepEqual(page.problems, []);
});

test('FR-01 로그아웃이 실패하면 로그인을 유지하고 문구를 보이며, 처리 중에는 비활성이다', async (t) => {
  const user = await stack.signUp('지민');
  const page = await open(t);
  await stack.logIn(page, user);
  await loggedIn(page, user);
  const requests = watch(page, '/api/auth/logout');

  await page.route('**/api/auth/logout', (r) => r.abort());
  await button(page, '로그아웃').click();
  await page.locator('.actionError').getByText(FAILED, { exact: true }).waitFor();
  assert.equal(path(page), '/');
  await loggedIn(page, user);
  await page.reload();
  await loggedIn(page, user);

  await page.unroute('**/api/auth/logout');
  const release = await hold(page, '**/api/auth/logout');
  const before = requests.length;
  await button(page, '로그아웃').click();
  await button(page, '로그아웃', { disabled: true }).waitFor();
  release();
  await atLogin(page);
  assert.equal(requests.length, before + 1);
  assert.deepEqual(page.problems, []);
});

test('BR-01 쓰는 중에 로그인이 풀리면 로그인 화면에 문구가 나오고, 다시 로그인하면 앞 사용자의 정보가 없다', async (t) => {
  const user = await stack.signUp('지민');
  const other = await stack.signUp('서준');
  const page = await open(t);
  await stack.logIn(page, user);
  await loggedIn(page, user);
  await page.waitForLoadState('networkidle');
  await page.context().clearCookies();
  await stack.setNow('2027-01-08T09:02'); // 액세스 토큰이 끝난다
  await menu(page, '마이페이지').click();
  await atLogin(page);
  await page.getByText(LOST, { exact: true }).waitFor();
  assert.equal(await page.getByRole('navigation').count(), 0);
  assert.equal(await page.getByText(user.email).count(), 0);

  await logInByForm(page, other);
  await loggedIn(page, other);
  assert.equal(path(page), '/');
  assert.equal(await header(page, user.displayName).count(), 0);
  await button(page, '로그아웃').click();
  await atLogin(page);
  assert.equal(await page.getByText(LOST).count(), 0);
  assert.deepEqual(page.problems, []);
});

test('BR-01 새로 고쳤는데 로그인이 끝나 있으면 문구 없이 로그인 화면이다', async (t) => {
  const user = await stack.signUp('지민');
  const page = await open(t);
  await stack.logIn(page, user);
  await loggedIn(page, user);
  await page.context().clearCookies();
  await page.reload();
  await atLogin(page);
  assert.equal(await page.getByText(LOST).count(), 0);
  assert.deepEqual(page.problems, []);
});

test('FR-01 액세스 토큰이 1분이어도 새로 고친 뒤와 1분이 지난 뒤에 로그인이 유지된다', async (t) => {
  const user = await stack.signUp('지민');
  const page = await open(t);
  await stack.logIn(page, user);
  await loggedIn(page, user);
  await page.reload();
  await loggedIn(page, user);
  await page.waitForLoadState('networkidle');

  // 새로 고치지 않고 1분 뒤에 동작한다. 갱신해서 이어진다
  await stack.setNow('2027-01-08T09:02');
  const refreshed = page.waitForResponse((r) => r.url().endsWith('/api/auth/refresh') && r.request().method() === 'POST');
  await menu(page, '마이페이지').click();
  assert.equal((await refreshed).status(), 200);
  await page.getByRole('region', { name: '카테고리', exact: true }).getByRole('listitem').filter({ hasText: '기본' }).waitFor();
  assert.equal(path(page), '/my');

  await stack.setNow('2027-01-08T09:04');
  await page.reload();
  await loggedIn(page, user);
  assert.equal(path(page), '/my');
  assert.deepEqual(page.problems, []);
});

test('FR-01 탭 두 개를 함께 새로 고쳐도 로그인이 풀리지 않는다', async (t) => {
  const user = await stack.signUp('지민');
  const first = await open(t);
  await stack.logIn(first, user);
  await loggedIn(first, user);
  const second = await stack.openTab(first.context());
  second.setDefaultTimeout(10_000);
  await second.goto(`${WEB}/`);
  await loggedIn(second, user);

  await stack.setNow('2027-01-08T09:02');
  await Promise.all([first.reload(), second.reload()]);
  await Promise.all([loggedIn(first, user), loggedIn(second, user)]);
  // 30초 유예가 지난 뒤에도 쿠키가 살아 있다
  await stack.setNow('2027-01-08T09:04');
  for (const page of [first, second]) {
    await page.reload();
    await loggedIn(page, user);
    assert.deepEqual(page.problems, []);
  }
});

test('FR-01 토큰은 localStorage, sessionStorage, 스크립트가 읽는 쿠키에 없다', async (t) => {
  const user = await stack.signUp('지민');
  const page = await open(t);
  await page.goto(`${WEB}/login`);
  const { accessToken } = await (await logInByForm(page, user)).json();
  await loggedIn(page, user);
  await menu(page, '마이페이지').click();
  await page.getByRole('region', { name: '카테고리', exact: true }).getByRole('listitem').first().waitFor();
  const refreshToken = (await page.context().cookies()).find((c) => c.name === 'refreshToken').value;
  const stored = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie]));
  for (const token of [accessToken, refreshToken, 'eyJ']) assert.ok(!stored.includes(token), stored);
  assert.deepEqual(page.problems, []);
});

test('FR-01 시작할 때 내 정보를 불러오는 동안과 실패하면 메뉴 없이 문구를 보이고 다시 시도할 수 있다', async (t) => {
  const user = await stack.signUp('지민');
  const page = await open(t);
  const release = await hold(page, '**/api/account');
  await stack.logIn(page, user);
  await page.getByText(LOADING, { exact: true }).waitFor();
  assert.equal(await page.getByRole('navigation').count(), 0);
  release();
  await loggedIn(page, user);
  await page.getByText(LOADING, { exact: true }).waitFor({ state: 'detached' }); // 캘린더도 같은 문구를 잠시 보인다

  await page.unroute('**/api/account');
  await page.route('**/api/account', (r) => r.abort());
  await page.reload();
  await page.getByText(LOAD_FAILED, { exact: true }).waitFor();
  assert.equal(await page.getByRole('navigation').count(), 0);
  assert.equal(path(page), '/');
  await page.unroute('**/api/account');
  await button(page, '다시 시도').click();
  await loggedIn(page, user);
  assert.equal(await page.getByText(LOAD_FAILED, { exact: true }).count(), 0);
  assert.deepEqual(page.problems, []);
});
