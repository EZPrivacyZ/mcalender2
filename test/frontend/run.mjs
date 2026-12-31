// 화면 시험을 실행한다. 화면을 임시 폴더에 빌드하고 Edge로 연다. backend/.env.test의 데이터베이스가 필요하다.
//   node test/frontend/run.mjs              전체와 줄 커버리지
//   node test/frontend/run.mjs 파일.test.mjs  고른 파일만
import { spawnSync } from 'node:child_process';
import { globSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';

const frontend = join(import.meta.dirname, '../../frontend');
const work = mkdtempSync(join(tmpdir(), 'mcalendar-e2e-'));
const dist = join(work, 'dist');
let status = 1;
try {
  const build = spawnSync(
    process.execPath,
    ['node_modules/vite/bin/vite.js', 'build', '--outDir', dist, '--emptyOutDir', '--sourcemap', '--minify', 'false', '--logLevel', 'warn'],
    { cwd: frontend, stdio: 'inherit', env: { ...process.env, VITE_API_BASE_URL: 'http://api.mcalendar.test' } },
  );
  if (build.status !== 0) throw new Error('빌드하지 못했습니다.');
  const chosen = process.argv.slice(2).map((file) => resolve(file));
  const files = chosen.length > 0 ? chosen : globSync(join(import.meta.dirname, '*.test.mjs'));
  const coverage = join(work, 'coverage');
  // 파일마다 브라우저와 서버가 뜨므로 네 개씩만 함께 돌린다
  ({ status } = spawnSync(process.execPath, ['--test', '--test-concurrency=4', ...files], {
    stdio: 'inherit',
    env: { ...process.env, E2E_DIST: dist, E2E_COVERAGE: coverage },
  }));
  reportCoverage(coverage);
} finally {
  rmSync(work, { recursive: true, force: true });
}
process.exit(status);

// 브라우저가 준 V8 범위를 소스맵으로 src/의 줄에 옮긴다. 한 줄의 일부라도 실행했으면 실행한 줄이다
function reportCoverage(folder) {
  const script = readdirSync(join(dist, 'assets')).find((name) => name.endsWith('.js'));
  const code = readFileSync(join(dist, 'assets', script), 'utf8');
  const map = JSON.parse(readFileSync(join(dist, 'assets', `${script}.map`), 'utf8'));
  const hit = new Uint8Array(code.length);
  for (const name of readdirSync(folder)) {
    for (const entry of JSON.parse(readFileSync(join(folder, name), 'utf8'))) {
      if (basename(entry.url) !== script) continue;
      const page = new Uint8Array(code.length);
      const ranges = entry.functions.flatMap((f) => f.ranges).sort((a, b) => a.startOffset - b.startOffset || b.endOffset - a.endOffset);
      for (const { startOffset, endOffset, count } of ranges) page.fill(count > 0 ? 1 : 0, startOffset, endOffset);
      page.forEach((value, index) => { if (value) hit[index] = 1; });
    }
  }
  const digits = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const lines = new Map();
  let [source, line] = [0, 0];
  let offset = 0;
  const codeLines = code.split('\n');
  map.mappings.split(';').forEach((group, index) => {
    let column = 0;
    for (const segment of group.split(',').filter(Boolean)) {
      const fields = [];
      let [value, shift] = [0, 0];
      for (const char of segment) {
        const digit = digits.indexOf(char);
        value |= (digit & 31) << shift;
        shift += 5;
        if (digit < 32) { fields.push(value & 1 ? -(value >> 1) : value >> 1); [value, shift] = [0, 0]; }
      }
      column += fields[0];
      if (fields.length < 4) continue;
      source += fields[1];
      line += fields[2];
      const file = map.sources[source].replaceAll('\\', '/').split('/frontend/src/')[1];
      if (!file) continue;
      const seen = lines.get(file) ?? lines.set(file, new Map()).get(file);
      seen.set(line + 1, (seen.get(line + 1) ?? 0) | hit[offset + column]);
    }
    offset += codeLines[index].length + 1;
  });
  let [allHit, all] = [0, 0];
  console.log('\n줄 커버리지 (브라우저에서 실행한 frontend/src)');
  for (const [file, seen] of [...lines].sort(([a], [b]) => a.localeCompare(b))) {
    const missed = [...seen].filter(([, value]) => !value).map(([number]) => number).sort((a, b) => a - b);
    all += seen.size;
    allHit += seen.size - missed.length;
    console.log(`${(100 * (1 - missed.length / seen.size)).toFixed(1).padStart(6)}%  ${file}${missed.length ? `  안 지난 줄 ${missed.join(' ')}` : ''}`);
  }
  console.log(`${((100 * allHit) / all).toFixed(1).padStart(6)}%  전체 ${allHit}/${all}줄`);
}
