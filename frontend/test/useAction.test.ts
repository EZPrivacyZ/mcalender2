import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { act, createElement, StrictMode } from 'react';
import { ApiError } from '../src/api.ts';
import { setLanguage } from '../src/settings.ts';
import { useAction, type Action } from '../src/useAction.ts';

// DOM 없이 진짜 react-dom을 돌린다 (useLoad.test.ts와 같다)
Object.assign(globalThis, { window: globalThis, HTMLIFrameElement: class {}, IS_REACT_ACT_ENVIRONMENT: true });
const container = {
  nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml',
  ownerDocument: { nodeType: 9, addEventListener() {} }, addEventListener() {},
} as unknown as Element;
const { createRoot } = await import('react-dom/client');

async function mount(t: TestContext, strict = false) {
  const renders: Action[] = [];
  function Probe() {
    renders.push(useAction());
    return null;
  }
  const root = createRoot(container);
  await act(async () => root.render(strict ? createElement(StrictMode, null, createElement(Probe)) : createElement(Probe)));
  t.after(() => act(async () => root.unmount()));
  return () => renders.at(-1)!;
}

// 시험이 직접 풀어 주는 일
function deferred(t: TestContext) {
  const gate = Promise.withResolvers<void>();
  return { gate, work: t.mock.fn(() => gate.promise) };
}

const state = ({ isBusy, error }: Action) => ({ isBusy, error });
const idle = { isBusy: false, error: null };

test('L-18 처리 중에는 isBusy이고 끝나면 풀린다', async (t) => {
  const view = await mount(t);
  assert.deepEqual(state(view()), idle);
  const { gate, work } = deferred(t);
  let done!: Promise<void>;
  await act(async () => { done = view().run(work); });
  assert.deepEqual(state(view()), { isBusy: true, error: null });
  await act(async () => { gate.resolve(); await done; });
  assert.deepEqual(state(view()), idle);
  assert.equal(work.mock.callCount(), 1);
});

test('L-18 처리 중의 두 번째 호출은 화면이 다시 그려지기 전이든 뒤든 아무것도 하지 않는다', async (t) => {
  const view = await mount(t);
  const { gate, work } = deferred(t);
  const second = t.mock.fn(async () => {});
  let done!: Promise<void>;
  await act(async () => {
    const before = view();
    done = before.run(work);
    void before.run(second);
  });
  await act(async () => { await view().run(second); });
  assert.equal(second.mock.callCount(), 0);
  assert.equal(view().isBusy, true);
  await act(async () => { gate.resolve(); await done; });
  await act(async () => { await view().run(second); });
  assert.equal(second.mock.callCount(), 1);
});

test('N-11 ApiError는 거부하지 않고 error에 담으며 다음 run을 시작할 때 비운다', async (t) => {
  const view = await mount(t);
  const error = new ApiError(400, '문구', { name: '칸의 문구' });
  await act(async () => { await view().run(async () => { throw error; }); });
  assert.equal(view().error, error);
  assert.equal(view().isBusy, false);

  const { gate, work } = deferred(t);
  let done!: Promise<void>;
  await act(async () => { done = view().run(work); });
  assert.deepEqual(state(view()), { isBusy: true, error: null });
  await act(async () => { gate.resolve(); await done; });
  assert.deepEqual(state(view()), idle);
});

test('N-11 ApiError가 아닌 오류는 다시 던지고 error에 담지 않으며 다시 실행할 수 있다', async (t) => {
  const view = await mount(t);
  const bug = new TypeError('화면의 잘못');
  await act(async () => { await assert.rejects(view().run(async () => { throw bug; }), (thrown) => thrown === bug); });
  assert.deepEqual(state(view()), idle);
  const work = t.mock.fn(async () => {});
  await act(async () => { await view().run(work); });
  assert.equal(work.mock.callCount(), 1);
});

test('L-18 StrictMode에서도 처리하고 끝나면 풀린다', async (t) => {
  const view = await mount(t, true);
  const { gate, work } = deferred(t);
  let done!: Promise<void>;
  await act(async () => { done = view().run(work); });
  assert.equal(view().isBusy, true);
  await act(async () => { gate.resolve(); await done; });
  assert.deepEqual(state(view()), idle);
  assert.equal(work.mock.callCount(), 1);
});

test('L-18 떠 있는 오류는 언어를 바꾸고 다시 그리면 새 언어로 보인다', async (t) => {
  const view = await mount(t);
  t.after(() => setLanguage('ko'));
  const thrown = new ApiError(400, '이미 처리한 요청입니다.', { title: '제목을 1~100자로 입력하세요.' });
  await act(async () => view().run(async () => { throw thrown; }));
  assert.equal(view().error, thrown);
  setLanguage('en');
  await act(async () => view().run(async () => { throw thrown; }));
  const { error } = view();
  assert.ok(error instanceof ApiError);
  assert.deepEqual(
    [error.status, error.message, error.fieldErrors],
    [400, 'This request has already been answered.', { title: 'Enter a title of 1 to 100 characters.' }],
  );
});
