import { createApp } from './app.ts';
import { logError, logEvent } from './application/log.ts';
import { loadConfig } from './config.ts';
import type { Config } from './config.ts';
import { createClock } from './infrastructure/clock.ts';
import { readServerVersion } from './infrastructure/db.ts';

// O-12: Node가 오류 객체를 통째로 출력하지 않게 한다. 처리하지 않은 Promise 거부도 여기로 온다.
process.on('uncaughtException', (error) => {
  logError(error);
  process.exit(1);
});

let config: Config;
try {
  config = loadConfig();
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}

const { app, pool } = createApp(config, createClock());
logEvent('databaseConnected', { serverVersion: await readServerVersion(pool) });

const server = app.listen(config.port, (error) => {
  if (error) throw error;
  logEvent('serverStarted', { port: config.port, production: config.mode === 'production' });
});

function stop(): void {
  server.close(async () => {
    await pool.end();
    logEvent('serverStopped');
  });
}
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
