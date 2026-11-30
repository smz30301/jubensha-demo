import 'dotenv/config';
import { startServer } from './start.js';

let db;
let server;

async function main() {
  const started = await startServer();
  db = started.db;
  server = started.server;
}

async function shutdown(signal) {
  console.log(`收到 ${signal}，正在停止服务`);
  if (!server) {
    if (db) await db.close().catch(() => {});
    process.exit(0);
  }
  server.close(async () => {
    if (db) await db.close().catch(() => {});
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 5000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

main().catch(async (error) => {
  console.error('[启动失败]', error?.message || error);
  if (db) await db.close().catch(() => {});
  process.exit(1);
});
