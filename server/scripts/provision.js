import 'dotenv/config';
import { loadConfig } from '../src/config.js';
import { openDatabase } from '../src/db.js';
import { hashPassword } from '../src/auth.js';

const args = process.argv.slice(2);
const command = args[0];
const flags = {};

for (let i = 1; i < args.length; i += 1) {
  const token = args[i];
  if (!token.startsWith('--')) continue;
  const key = token.slice(2);
  const next = args[i + 1];
  if (next !== undefined && !next.startsWith('--')) {
    flags[key] = next;
    i += 1;
  } else {
    flags[key] = true;
  }
}

function required(name) {
  const value = typeof flags[name] === 'string' ? flags[name].trim() : '';
  if (!value) fail(`缺少参数 --${name}`);
  return value;
}

function optional(name, fallback = '') {
  return typeof flags[name] === 'string' ? flags[name].trim() : fallback;
}

function fail(message) {
  console.error(message);
  console.error(`
用法：
  node scripts/provision.js store --name <门店名> [--merchant <商家名>] [--city 青岛市]
      --admin-name <店长名> --email <登录邮箱> [--address ..] [--hours ..] [--phone ..]
      密码通过环境变量 STAFF_PASSWORD 提供（至少 8 位）

  node scripts/provision.js staff --store <门店ID> --name <姓名> --role dm|admin
      [--email <登录邮箱>] [--phone ..]
      需要登录时同样用 STAFF_PASSWORD 提供密码

  node scripts/provision.js script --name <剧本名> --players 6 --duration 4
      --type 推理|情感|欢乐 --difficulty 入门|进阶|困难 [--publisher ..] [--intro ..] [--cover 0]
`);
  process.exit(1);
}

function password() {
  const value = process.env.STAFF_PASSWORD || '';
  if (value.length < 8) fail('请在环境变量 STAFF_PASSWORD 中提供至少 8 位密码');
  return hashPassword(value);
}

function integerFlag(name, min, max, fallback) {
  const raw = flags[name];
  if (raw === undefined || raw === true) {
    if (fallback !== undefined) return fallback;
    fail(`缺少参数 --${name}`);
  }
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) fail(`参数 --${name} 必须是 ${min}～${max} 的整数`);
  return value;
}

const config = loadConfig();
const db = await openDatabase(config);

try {
  if (command === 'store') await createStore();
  else if (command === 'staff') await createStaff();
  else if (command === 'script') await createScript();
  else fail('未知命令');
} catch (error) {
  console.error('执行失败：' + (error.message || error));
  process.exitCode = 1;
} finally {
  await db.close();
}

async function createStore() {
  const storeName = required('name');
  const merchantName = optional('merchant', storeName);
  const city = optional('city', '青岛市');
  const adminName = required('admin-name');
  const email = required('email').toLowerCase();
  const passwordHash = password();

  const result = await db.transaction(async (tx) => {
    const existing = await tx.query('select id from public.users where lower(email) = $1', [email]);
    if (existing.rows[0]) throw new Error('该邮箱已有账号，请换一个邮箱');

    let merchant = await tx.query('select id from public.merchants where name = $1 order by created_at limit 1', [merchantName]);
    if (!merchant.rows[0]) {
      merchant = await tx.query(
        `insert into public.merchants (name, status, expires_on)
         values ($1, '正常', (current_date + interval '1 year')::date) returning id`,
        [merchantName],
      );
    }
    const merchantId = merchant.rows[0].id;

    const store = await tx.query(
      `insert into public.stores (merchant_id, name, city, address, hours, phone, intro, environment, rooms, activity)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning id`,
      [
        merchantId,
        storeName,
        city,
        optional('address'),
        optional('hours', '12:00–24:00'),
        optional('phone'),
        optional('intro', '欢迎来到我们的剧本杀店。'),
        optional('environment'),
        optional('rooms'),
        optional('activity'),
      ],
    );
    const storeId = store.rows[0].id;

    const admin = await tx.query(
      `insert into public.users (nickname, phone, email, password_hash, city)
       values ($1, $2, $3, $4, $5) returning id`,
      [adminName, optional('admin-phone'), email, passwordHash, city],
    );
    const adminId = admin.rows[0].id;
    await tx.query("insert into public.store_members (store_id, user_id, role) values ($1, $2, 'admin')", [
      storeId,
      adminId,
    ]);
    await tx.query(
      `insert into public.audit_logs (operator_id, store_id, action, target_type, target_id, after_data)
       values ($1, $2, '创建门店', 'stores', $2, $3::jsonb)`,
      [adminId, storeId, JSON.stringify({ name: storeName, merchant_id: merchantId })],
    );
    return { merchant_id: merchantId, store_id: storeId, admin_id: adminId, admin_email: email };
  });

  console.log('门店已创建：');
  console.log(JSON.stringify(result, null, 2));
  console.log('\n下一步：用该邮箱登录网页后台，添加 DM 与剧本；小程序玩家通过微信登录自动建号。');
}

async function createStaff() {
  const storeId = required('store');
  const name = required('name');
  const role = required('role');
  if (!['dm', 'admin'].includes(role)) fail('--role 只能是 dm 或 admin');
  const email = optional('email').toLowerCase();
  const passwordHash = email ? password() : null;

  const result = await db.transaction(async (tx) => {
    const store = await tx.query('select id, name from public.stores where id = $1', [storeId]);
    if (!store.rows[0]) throw new Error('门店不存在');
    if (email) {
      const existing = await tx.query('select id from public.users where lower(email) = $1', [email]);
      if (existing.rows[0]) throw new Error('该邮箱已有账号，请换一个邮箱');
    }
    const user = await tx.query(
      `insert into public.users (nickname, phone, email, password_hash, city)
       values ($1, $2, $3, $4, (select city from public.stores where id = $5)) returning id`,
      [name, optional('phone'), email || null, passwordHash, storeId],
    );
    const userId = user.rows[0].id;
    await tx.query('insert into public.store_members (store_id, user_id, role) values ($1, $2, $3)', [
      storeId,
      userId,
      role,
    ]);
    return { store_id: storeId, user_id: userId, role, email: email || null };
  });

  console.log('员工已添加：');
  console.log(JSON.stringify(result, null, 2));
  if (!email) console.log('\n未设置邮箱，该账号不能登录网页后台，仅作为业务用户存在。');
}

async function createScript() {
  const name = required('name');
  const type = required('type');
  const difficulty = required('difficulty');
  if (!['推理', '情感', '欢乐'].includes(type)) fail('--type 只能是 推理、情感、欢乐');
  if (!['入门', '进阶', '困难'].includes(difficulty)) fail('--difficulty 只能是 入门、进阶、困难');
  const players = integerFlag('players', 1, 30);
  const duration = integerFlag('duration', 1, 24);
  const cover = integerFlag('cover', 0, 3, 0);

  const result = await db.query(
    `insert into public.scripts (name, players, gender, duration, type, difficulty, publisher, intro, cover)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     returning id, name, players, duration, type, difficulty`,
    [
      name,
      players,
      optional('gender', '自由配置'),
      duration,
      type,
      difficulty,
      optional('publisher', '待补充'),
      optional('intro', '暂无简介，可在剧本管理中补充。'),
      cover,
    ],
  );
  console.log('公共剧本已添加：');
  console.log(JSON.stringify(result.rows[0], null, 2));
  console.log('\n下一步：门店管理员在“剧本管理”里添加到本店、设置价格与可开 DM。');
}
