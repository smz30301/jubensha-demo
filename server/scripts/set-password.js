import 'dotenv/config';
import { loadConfig } from '../src/config.js';
import { openDatabase } from '../src/db.js';
import { hashPassword } from '../src/auth.js';

const [userId, email] = process.argv.slice(2);
const password = process.env.STAFF_PASSWORD || '';
if (!userId || !email || password.length < 8) {
  console.error('用法：STAFF_PASSWORD=<至少8位> node scripts/set-password.js <用户ID> <邮箱>');
  process.exit(1);
}
const config = loadConfig();
const db = await openDatabase(config);
try {
  const result = await db.query(
    'update public.users set email = $2, password_hash = $3, updated_at = now() where id = $1 returning id, nickname, email',
    [userId, email.toLowerCase(), hashPassword(password)],
  );
  if (!result.rows[0]) {
    console.error(`未找到用户 ${userId}`);
    process.exitCode = 1;
  } else {
    console.log('已设置登录账号：', result.rows[0]);
  }
} finally {
  await db.close();
}
