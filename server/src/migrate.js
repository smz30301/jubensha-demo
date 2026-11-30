import 'dotenv/config';
import { loadConfig } from './config.js';
import { openDatabase } from './db.js';
import { prepareDatabase } from './schema.js';

const config = loadConfig();
const seed = process.argv.includes('--seed') ? true : process.argv.includes('--no-seed') ? false : config.seedDemo;
const db = await openDatabase(config);
try {
  await prepareDatabase(db, { seedDemo: seed });
  const counts = await db.query(
    `select (select count(*)::int from public.users) as users,
            (select count(*)::int from public.stores) as stores,
            (select count(*)::int from public.sessions) as sessions`,
  );
  console.log('数据库结构已就绪：', counts.rows[0]);
} finally {
  await db.close();
}
