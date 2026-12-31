// 시험 공통 준비. `node --import`로 시험 파일보다 먼저 실행된다
import { registerHooks } from 'node:module';

process.env.VITE_API_BASE_URL = 'http://api.test';
process.env.DEV = '';
// Node에는 import.meta.env가 없다. 글자 수가 같아야 커버리지의 위치가 맞는다
registerHooks({
  load(url, context, nextLoad) {
    const loaded = nextLoad(url, context);
    if (!url.endsWith('/frontend/src/api.ts')) return loaded;
    const source = typeof loaded.source === 'string' ? loaded.source : Buffer.from(loaded.source as Uint8Array).toString();
    return { ...loaded, source: source.replaceAll('import.meta.env', 'process.env    ') };
  },
});
