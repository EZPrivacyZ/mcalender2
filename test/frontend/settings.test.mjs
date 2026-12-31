// FE-14: 다크 모드의 색과 첫 적용
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { WEB, startStack } from './kit.mjs';

// 스타일 가이드 3절의 색 변수: [이름, 밝은 값, 어두운 값]
const COLORS = [...readFileSync(join(import.meta.dirname, '../../docs/9. Style.md'), 'utf8')
  .matchAll(/(--color-[\w-]+): light-dark\((#\w{6}), (#\w{6})\)/g)].map(([, ...color]) => color);
const rgb = (hex) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`;
const [LIGHT, DARK] = ['#ffffff', '#1c1c1c'].map(rgb);

let stack;
before(async () => { stack = await startStack(); });
after(() => stack?.close());

async function open(t, colorScheme) {
  const page = await stack.openPage({ colorScheme });
  page.setDefaultTimeout(10_000);
  t.after(() => page.context().close());
  return page;
}
const background = (locator) => locator.evaluate((element) => getComputedStyle(element).backgroundColor);
const body = (page) => background(page.locator('body'));
const loginShown = (page) => page.getByRole('heading', { name: '로그인', exact: true }).waitFor();

async function openStored(page, theme) {
  await page.goto(`${WEB}/login`);
  await page.evaluate((value) => localStorage.setItem('mcalendar.theme', value), theme);
  await page.reload();
  await loginShown(page);
}

// 변수가 화면에서 실제로 내는 색
const colors = (page) => page.evaluate((names) => names.map((name) => {
  const probe = document.body.appendChild(document.createElement('i'));
  probe.style.color = `var(${name})`;
  const { color } = getComputedStyle(probe);
  probe.remove();
  return `${name} ${color}`;
}), COLORS.map(([name]) => name));
const expected = (column) => COLORS.map((color) => `${color[0]} ${rgb(color[column])}`);

test('FR-22 저장된 테마가 없으면 시스템 설정을 따르고 화면을 연 채로 바꿔도 따른다', async (t) => {
  assert.equal(COLORS.length, 25);
  const page = await open(t, 'light');
  await page.goto(`${WEB}/login`);
  await loginShown(page);
  assert.deepEqual(await colors(page), expected(1));
  await page.emulateMedia({ colorScheme: 'dark' });
  assert.deepEqual(await colors(page), expected(2));
  assert.equal(await body(page), DARK);
  await page.emulateMedia({ colorScheme: 'light' });
  assert.equal(await body(page), LIGHT);
});

for (const [theme, system, column] of [['light', 'dark', 1], ['dark', 'light', 2]]) {
  test(`FR-22 ${theme}를 저장하면 시스템 설정이 ${system}여도 ${theme}로 열린다`, async (t) => {
    const page = await open(t, system);
    await openStored(page, theme);
    assert.deepEqual(await colors(page), expected(column));
  });
}

for (const system of ['light', 'dark']) {
  const color = system === 'light' ? LIGHT : DARK;
  test(`FR-22 모르는 값이면 시스템 테마(${system})로 열리고 콘솔 오류가 없다`, async (t) => {
    const page = await open(t, system);
    await openStored(page, 'blue');
    assert.equal(await body(page), color);
    assert.deepEqual(page.problems, []);
  });
  test(`FR-22 localStorage를 읽을 수 없으면 시스템 테마(${system})로 열리고 콘솔 오류가 없다`, async (t) => {
    const page = await open(t, system);
    await page.addInitScript(() => Object.defineProperty(window, 'localStorage', {
      get() { throw new DOMException('blocked', 'SecurityError'); },
    }));
    await page.goto(`${WEB}/login`);
    await loginShown(page);
    assert.equal(await body(page), color);
    assert.deepEqual(page.problems, []);
  });
}

test('FR-22 어두운 테마로 새로 고치면 화면 코드가 실행되기 전부터 바탕이 어둡다', async (t) => {
  const page = await open(t, 'light');
  await openStored(page, 'dark');
  await page.route('**/assets/*.js', (route) => route.abort());
  await page.reload();
  assert.equal(await page.locator('#root > *').count(), 0);
  assert.equal(await body(page), DARK);
});

test('FR-22 어두운 테마에서 입력 칸과 대화상자의 바탕이 어둡다', async (t) => {
  const page = await open(t, 'dark');
  await stack.logIn(page, await stack.signUp('테마'));
  await page.getByRole('button', { name: '일정 등록', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.waitFor();
  assert.equal(await background(dialog), DARK);
  const fields = dialog.locator('input:not([type=checkbox], [type=radio]), select, textarea');
  assert.ok(await fields.count() > 0);
  for (const field of await fields.all()) assert.equal(await background(field), DARK);
});
