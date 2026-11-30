import http from 'node:http';
import { loadConfig } from './config.js';
import { openDatabase } from './db.js';
import { prepareDatabase } from './schema.js';
import { createApp } from './app.js';

/**
 * 按配置启动服务。配置校验失败会在连接数据库之前抛错，便于测试与快速失败。
 */
export async function startServer(env = process.env) {
  const config = loadConfig(env);
  for (const warning of config.warnings) console.warn('[配置提醒]', warning);

  const db = await openDatabase(config);
  try {
    await prepareDatabase(db, { seedDemo: config.seedDemo });

    const server = http.createServer(createApp({ db, config }));
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(config.port, config.host, resolve);
    });

    const mode = config.databaseUrl ? 'PostgreSQL' : `PGlite (${config.pgliteDir || 'memory'})`;
    console.log(`剧本杀服务已启动：http://${config.host}:${config.port}  ·  ${mode}`);
    if (config.allowDevLogin) console.log('演示登录已开启（仅限本机演示，生产环境会拒绝启动）');

    return { config, db, server };
  } catch (error) {
    await db.close().catch(() => {});
    throw error;
  }
}
