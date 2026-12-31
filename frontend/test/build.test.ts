import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const root = fileURLToPath(new URL('..', import.meta.url));

// 운영 빌드를 메모리에서만 한다. 디스크에는 쓰지 않는다
async function bundle(t: TestContext, apiBaseUrl: string) {
  const { NODE_ENV, VITE_API_BASE_URL } = process.env;
  t.after(() => {
    if (NODE_ENV === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = NODE_ENV;
    process.env.VITE_API_BASE_URL = VITE_API_BASE_URL;
  });
  process.env.NODE_ENV = 'production';
  process.env.VITE_API_BASE_URL = apiBaseUrl;
  const result = await build({ root, logLevel: 'silent', build: { write: false } });
  const outputs = [result].flat().flatMap((r) => ('output' in r ? r.output : []));
  const chunks = outputs.filter((output) => output.type === 'chunk');
  const html = outputs.find((output) => output.fileName === 'index.html');
  return {
    html: html?.type === 'asset' ? String(html.source) : '',
    moduleIds: chunks.flatMap((chunk) => chunk.moduleIds).map((id) => id.replaceAll('\\', '/')),
    code: chunks.map((chunk) => chunk.code).join('\n'),
  };
}

test('L-17 빌드 결과에 백엔드 코드가 없다', async (t) => {
  const { moduleIds } = await bundle(t, 'http://api.test');
  assert.ok(moduleIds.some((id) => id.endsWith('/frontend/src/api.ts')), 'api.ts가 빌드에 없다');
  assert.deepEqual(moduleIds.filter((id) => id.includes('/backend/')), []);
});

test('O-02 환경 변수의 백엔드 주소가 .env보다 우선해 빌드에 들어간다', async (t) => {
  const { code } = await bundle(t, 'http://api.test');
  assert.ok(code.includes('http://api.test'));
});

test('O-11 운영 빌드에는 개발 로그가 없다', async (t) => {
  const { code } = await bundle(t, 'http://api.test');
  // 한글이 이스케이프되면 아래의 '없음' 확인이 헛돌므로 화면 문구로 먼저 확인한다
  assert.ok(code.includes('불러오는 중입니다.'));
  assert.ok(!code.includes('[api]'));
  assert.ok(!code.includes('로그인이 풀림'));
});

test('O-02 백엔드 주소가 없으면 빌드를 멈춘다', async (t) => {
  await assert.rejects(bundle(t, ''), /VITE_API_BASE_URL/);
});

test('FR-22 빌드한 index.html에 저장된 언어와 테마를 먼저 적용하는 스크립트가 있다', async (t) => {
  const { html } = await bundle(t, 'http://api.test');
  const head = html.slice(0, html.indexOf('</head>'));
  assert.match(head, /<script>[\s\S]*'mcalendar\.language'[\s\S]*'mcalendar\.theme'[\s\S]*dataset\.theme[\s\S]*<\/script>/);
});
