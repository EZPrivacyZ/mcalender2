// curl 시나리오 시험용 서버. 시험 데이터베이스를 비우고, 현재 시각을 파일(NOW_FILE)에서 읽는다.
import { readFileSync } from 'node:fs';
import { createClock } from '../../backend/src/infrastructure/clock.ts';
import { startTestApp } from '../../backend/test/testApp.ts';

const readInstant = () => Temporal.Instant.from(`${readFileSync(process.env.NOW_FILE!, 'utf8').trim()}+09:00`);
// 시각을 며칠씩 옮기므로 액세스 토큰이 시나리오 안에서 만료되지 않게 한다
const { url, config } = await startTestApp(createClock(readInstant), { accessTokenMinutes: 100_000 });
console.log(`ready ${url} ${config.frontendOrigin}`);
