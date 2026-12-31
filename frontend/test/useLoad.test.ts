import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { act, createElement, StrictMode } from 'react';
import { getAccount } from '../src/api.ts';
import { pendingOf, useLoad, type Load } from '../src/useLoad.ts';

// DOM 없이 진짜 react-dom을 돌린다. 시험 컴포넌트는 null만 그리므로 이것으로 충분하다
Object.assign(globalThis, { window: globalThis, HTMLIFrameElement: class {}, IS_REACT_ACT_ENVIRONMENT: true });
const container = {
  nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml',
  ownerDocument: { nodeType: 9, addEventListener() {} }, addEventListener() {},
} as unknown as Element;
const { createRoot } = await import('react-dom/client');

async function mount<T>(t: TestContext, load: () => Promise<T>, strict = false) {
  const renders: Load<T>[] = [];
  function Probe(props: { load: () => Promise<T> }) {
    renders.push(useLoad(props.load));
    return null;
  }
  const root = createRoot(container);
  const render = (next: () => Promise<T>) => act(async () => {
    const probe = createElement(Probe, { load: next });
    root.render(strict ? createElement(StrictMode, null, probe) : probe);
  });
  const unmount = () => act(async () => root.unmount());
  t.after(unmount);
  await render(load);
  return {
    renders, render, unmount,
    last: () => renders.at(-1)!,
    reload: () => act(async () => renders.at(-1)!.reload()),
  };
}

// 호출마다 시험이 직접 풀어 주는 load
function deferred() {
  const calls: PromiseWithResolvers<string>[] = [];
  const load = () => {
    calls.push(Promise.withResolvers<string>());
    return calls.at(-1)!.promise;
  };
  return {
    load, calls,
    resolve: (index: number, data: string) => act(async () => calls[index].resolve(data)),
    reject: (index: number, error: Error) => act(async () => calls[index].reject(error)),
  };
}

// reload와 isReloading을 뺀 상태만 비교한다
const state = ({ reload, isReloading, ...rest }: Load<unknown>) => rest;

test('L-15 마운트하면 한 번 부르고 loading 뒤에 loaded가 된다', async (t) => {
  const source = deferred();
  const view = await mount(t, source.load);
  assert.deepEqual(state(view.last()), { status: 'loading' });
  await source.resolve(0, 'data');
  assert.deepEqual(state(view.last()), { status: 'loaded', data: 'data' });
  await view.render(source.load);
  assert.equal(source.calls.length, 1);
  assert.deepEqual(state(view.last()), { status: 'loaded', data: 'data' });
});

test('L-15 실패하면 error이고 reload하면 다시 loading부터 불러온다', async (t) => {
  const source = deferred();
  const view = await mount(t, source.load);
  const error = new Error('실패');
  await source.reject(0, error);
  assert.deepEqual(state(view.last()), { status: 'error', error });
  await view.reload();
  assert.deepEqual(state(view.last()), { status: 'loading' });
  assert.equal(source.calls.length, 2);
  await source.resolve(1, 'data');
  assert.deepEqual(state(view.last()), { status: 'loaded', data: 'data' });
});

test('L-15 loaded에서 reload하면 새 결과가 올 때까지 앞 데이터를 계속 준다', async (t) => {
  const source = deferred();
  const view = await mount(t, source.load);
  await source.resolve(0, 'old');
  const from = view.renders.length;
  await view.reload();
  assert.equal(source.calls.length, 2);
  assert.ok(view.renders.length > from);
  for (const render of view.renders.slice(from)) assert.deepEqual(state(render), { status: 'loaded', data: 'old' });
  await source.resolve(1, 'new');
  assert.deepEqual(state(view.last()), { status: 'loaded', data: 'new' });
  assert.equal(source.calls.length, 2);
});

test('L-15 앞 데이터를 보이는 동안 다시 reload하면 늦게 온 앞 결과는 버린다', async (t) => {
  const source = deferred();
  const view = await mount(t, source.load);
  await source.resolve(0, 'old');
  await view.reload();
  await view.reload();
  assert.equal(source.calls.length, 3);
  await source.resolve(1, 'stale');
  assert.deepEqual(state(view.last()), { status: 'loaded', data: 'old' });
  await source.resolve(2, 'new');
  assert.deepEqual(state(view.last()), { status: 'loaded', data: 'new' });
});

test('L-15 reload가 실패하면 error이고, 거기서 reload하면 loading이다', async (t) => {
  const source = deferred();
  const view = await mount(t, source.load);
  await source.resolve(0, 'old');
  await view.reload();
  const error = new Error('실패');
  await source.reject(1, error);
  assert.deepEqual(state(view.last()), { status: 'error', error });
  await view.reload();
  assert.deepEqual(state(view.last()), { status: 'loading' });
});

test('L-15 앞 데이터를 보이며 reload하는 중에 load가 바뀌면 곧바로 loading이다', async (t) => {
  const a = deferred();
  const b = deferred();
  const view = await mount(t, a.load);
  await a.resolve(0, 'A');
  await view.reload();
  const from = view.renders.length;
  await view.render(b.load);
  for (const render of view.renders.slice(from)) assert.deepEqual(state(render), { status: 'loading' });
  await a.resolve(1, 'A2');
  assert.deepEqual(state(view.last()), { status: 'loading' });
});

test('L-15 reload 전의 요청이 늦게 끝나면 버린다', async (t) => {
  const source = deferred();
  const view = await mount(t, source.load);
  await view.reload();
  await source.resolve(0, 'old');
  assert.deepEqual(state(view.last()), { status: 'loading' });
  await source.resolve(1, 'new');
  assert.deepEqual(state(view.last()), { status: 'loaded', data: 'new' });
});

test('L-15 load가 바뀐 첫 렌더부터 loading이고 옛 데이터를 보이지 않는다', async (t) => {
  const a = deferred();
  const b = deferred();
  const view = await mount(t, a.load);
  await a.resolve(0, 'A');
  let from = view.renders.length;
  await view.render(b.load);
  for (const render of view.renders.slice(from)) assert.deepEqual(state(render), { status: 'loading' });
  assert.equal(b.calls.length, 1);

  // B가 끝나기 전에 A로 돌아가도 앞서 받은 A의 데이터는 옛것이다
  from = view.renders.length;
  await view.render(a.load);
  for (const render of view.renders.slice(from)) assert.deepEqual(state(render), { status: 'loading' });
  assert.equal(a.calls.length, 2);
});

test('L-15 load가 바뀐 뒤 온 옛 성공과 실패는 버린다', async (t) => {
  for (const settle of ['resolve', 'reject'] as const) {
    for (const newFirst of [true, false]) {
      const a = deferred();
      const b = deferred();
      const view = await mount(t, a.load);
      await view.render(b.load);
      const old = () => (settle === 'resolve' ? a.resolve(0, 'old') : a.reject(0, new Error('old')));
      if (newFirst) await b.resolve(0, 'new');
      await old();
      assert.deepEqual(state(view.last()), newFirst ? { status: 'loaded', data: 'new' } : { status: 'loading' });
      if (!newFirst) await b.resolve(0, 'new');
      assert.deepEqual(state(view.last()), { status: 'loaded', data: 'new' });
      await view.unmount();
    }
  }
});

test('L-15 언마운트한 뒤 온 성공과 실패는 버린다', async (t) => {
  const error = t.mock.method(console, 'error', () => {});
  for (const settle of ['resolve', 'reject'] as const) {
    const source = deferred();
    const view = await mount(t, source.load);
    await view.unmount();
    const count = view.renders.length;
    await (settle === 'resolve' ? source.resolve(0, 'late') : source.reject(0, new Error('late')));
    assert.equal(view.renders.length, count);
  }
  assert.equal(error.mock.callCount(), 0);
});

test('L-15 StrictMode에서는 두 번 부르고 두 번째 결과만 쓴다', async (t) => {
  const source = deferred();
  const view = await mount(t, source.load, true);
  assert.equal(source.calls.length, 2);
  await source.resolve(0, 'first');
  assert.deepEqual(state(view.last()), { status: 'loading' });
  await source.resolve(1, 'second');
  assert.deepEqual(state(view.last()), { status: 'loaded', data: 'second' });
});

test('L-13 StrictMode에서 내 정보를 두 번 불러도 갱신은 한 번이다', async (t) => {
  const account = { email: 'jimin@example.com', displayName: '지민', isAdmin: false };
  const paths: string[] = [];
  const refresh = Promise.withResolvers<Response>();
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = (input) => {
    const path = new URL(String(input)).pathname;
    paths.push(path);
    return path === '/api/auth/refresh' ? refresh.promise : Promise.resolve(Response.json(account));
  };
  const view = await mount(t, getAccount, true);
  await act(async () => refresh.resolve(Response.json({ accessToken: 't1' })));
  assert.equal(paths.filter((path) => path === '/api/auth/refresh').length, 1);
  assert.deepEqual(state(view.last()), { status: 'loaded', data: account });
});

test('L-15 isReloading은 앞 데이터를 보이며 새 결과를 기다리는 동안만 참이다', async (t) => {
  const source = deferred();
  const view = await mount(t, source.load);
  assert.equal(view.last().isReloading, false);
  await source.resolve(0, 'old');
  assert.equal(view.last().isReloading, false);
  await view.reload();
  assert.equal(view.last().isReloading, true);
  await source.resolve(1, 'new');
  assert.equal(view.last().isReloading, false);
});

test('pendingOf는 실패한 조회를 먼저 주고, 다시 조회할 때 실패한 것만 모두 부른다', () => {
  const reloaded: string[] = [];
  const make = (name: string, status: 'loading' | 'error' | 'loaded') =>
    ({ status, error: name, data: name, isReloading: false, reload: () => reloaded.push(name) }) as unknown as Load<unknown>;
  assert.equal(pendingOf(make('a', 'loaded'), make('b', 'loaded')), undefined);
  assert.equal(pendingOf(make('a', 'loaded'), make('b', 'loading'))?.status, 'loading');
  const pending = pendingOf(make('a', 'loading'), make('b', 'error'), make('c', 'loaded'), make('d', 'error'));
  assert.equal(pending?.status, 'error');
  pending?.reload();
  assert.deepEqual(reloaded, ['b', 'd']);
});
