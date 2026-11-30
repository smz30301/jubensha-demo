import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { openDatabase } from '../src/db.js';
import { prepareDatabase } from '../src/schema.js';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { buildWorkbook, readWorkbook } from '../src/spreadsheet.js';

// 门店后台 Excel 批量导入：HTTP + PostgreSQL(PGlite) + 真实业务事务。
// 预览不落库；确认后整批写入；任何一行有错都不得产生半批数据。

const config = loadConfig({
  NODE_ENV: 'test',
  JWT_SECRET: 'test-secret-for-server-tests',
  ALLOW_DEV_LOGIN: '1',
  WECHAT_APPID: 'wx-test-appid',
  WECHAT_SECRET: 'wx-test-secret',
});

const stamp = Date.now().toString(36);
function monthDate(offset, day) {
  const shanghai = new Date(Date.now() + 8 * 3600 * 1000);
  return new Date(Date.UTC(shanghai.getUTCFullYear(), shanghai.getUTCMonth() + offset, day))
    .toISOString().slice(0, 10);
}
let db;
let server;
let base;
let adminToken;
let dmToken;
let fixture;
let players;

async function request(path, { method = 'GET', token, body } = {}) {
  const headers = {};
  if (body) headers['content-type'] = 'application/json';
  if (token) headers.authorization = `Bearer ${token}`;
  const response = await fetch(`${base}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const raw = await response.text();
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    data = raw;
  }
  return { status: response.status, data, headers: response.headers };
}

async function upload(path, { token, buffer, name = '测试表格.xlsx' } = {}) {
  const response = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/octet-stream',
      'x-file-name': encodeURIComponent(name),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: buffer,
  });
  const raw = await response.text();
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    data = raw;
  }
  return { status: response.status, data };
}

async function devToken(userId) {
  const result = await request('/api/auth/dev', { method: 'POST', body: { user_id: userId } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  return result.data.token;
}

async function readStore(role = 'admin', store = 's1', token = adminToken) {
  const result = await request('/api/rpc/demo_read', { method: 'POST', token, body: { p_role: role, p_store: store } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  return result.data;
}

function scriptWorkbook(rows) {
  const headers = ['剧本名称', '人数', '时长（小时）', '类型', '难度', '性别配置', '发行方', '简介', '门店价格（元）', '是否展示', '是否新本', '可开DM'];
  return buildWorkbook([{ name: '本店剧本', rows: [headers, ...rows] }]);
}

function sessionWorkbook(mainRows, detailRows = null) {
  const mainHeaders = ['日期', '时间', '剧本', 'DM', '预计人数', '价格（元）', '类型', '状态', '备注'];
  const sheets = [{ name: '开本记录', rows: [mainHeaders, ...mainRows] }];
  if (detailRows) {
    const detailHeaders = ['日期', '时间', '剧本', 'DM', '玩家昵称', '手机号', '应收（元）', '实收（元）', '优惠（元）', '支付方式', '备注'];
    sheets.push({ name: '玩家明细', rows: [detailHeaders, ...detailRows] });
  }
  return buildWorkbook(sheets);
}

before(async () => {
  db = await openDatabase(config, { inMemory: true });
  await prepareDatabase(db, { seedDemo: true });
  server = http.createServer(createApp({ db, config }));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  adminToken = await devToken('a1');
  dmToken = await devToken('d1');
  const pick = await db.query(
    `select b.id, b.name, ss.price, m.user_id as dm_id, u.nickname as dm_name
     from public.store_scripts ss
     join public.scripts b on b.id = ss.script_id
     join public.store_members m on m.store_id = ss.store_id and m.role = 'dm' and m.active and m.user_id = any(ss.dm_ids)
     join public.users u on u.id = m.user_id
     where ss.store_id = 's1'
       and exists (select 1 from public.commission_rules r where r.store_id = 's1' and r.dm_id = m.user_id)
     order by b.name limit 1`,
  );
  fixture = pick.rows[0];
  assert.ok(fixture, '种子数据应有可开本且设置了提成的 DM');
  const rows = await db.query(
    `select u.id, u.nickname, c.balance from public.store_customers c
     join public.users u on u.id = c.user_id
     where c.store_id = 's1' and u.id in ('p1', 'p3') order by u.id`,
  );
  players = new Map(rows.rows.map((row) => [row.id, row]));
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await db.close();
});

test('剧本导入：预览不落库，确认后新增；同名再次导入只更新', async () => {
  const name = `批量测试本-${stamp}`;
  const first = scriptWorkbook([[name, '6', '5', '推理', '进阶', '不限', '自动测试', '初版简介', '168', '是', '否', fixture.dm_name], ['合计', '', '', '', '', '', '', '', '', '', '', '']]);
  const preview = await upload('/api/stores/s1/import/scripts?dry_run=1', { token: adminToken, buffer: first, name: '剧本.xlsx' });
  assert.equal(preview.status, 200, JSON.stringify(preview.data));
  assert.equal(preview.data.can_commit, true);
  assert.equal(preview.data.summary.create, 1);
  assert.equal(preview.data.summary.ignored, 1);
  const beforeCount = await db.query('select count(*)::int as n from public.scripts where name = $1', [name]);
  assert.equal(beforeCount.rows[0].n, 0, '预览阶段不能写库');

  const commit = await upload('/api/stores/s1/import/scripts?dry_run=0', { token: adminToken, buffer: first, name: '剧本.xlsx' });
  assert.equal(commit.status, 200, JSON.stringify(commit.data));
  assert.equal(commit.data.applied.created, 1);
  const created = await db.query(
    `select b.id, b.name, b.players, b.intro, ss.price, ss.dm_ids
     from public.scripts b join public.store_scripts ss on ss.script_id = b.id
     where ss.store_id = 's1' and b.name = $1`,
    [name],
  );
  assert.equal(created.rows.length, 1);
  assert.equal(Number(created.rows[0].price), 16800);
  assert.equal(created.rows[0].intro, '初版简介');
  assert.deepEqual(created.rows[0].dm_ids, [fixture.dm_id]);

  const second = scriptWorkbook([[name, '6', '5', '推理', '进阶', '不限', '自动测试', '更新后的简介', '188', '是', '否', fixture.dm_name]]);
  const again = await upload('/api/stores/s1/import/scripts?dry_run=1', { token: adminToken, buffer: second });
  assert.equal(again.data.can_commit, true);
  assert.equal(again.data.summary.update, 1);
  assert.equal(again.data.summary.create, 0);
  const update = await upload('/api/stores/s1/import/scripts?dry_run=0', { token: adminToken, buffer: second });
  assert.equal(update.status, 200, JSON.stringify(update.data));
  const updated = await db.query(
    `select b.intro, ss.price from public.scripts b join public.store_scripts ss on ss.script_id = b.id
     where ss.store_id = 's1' and b.name = $1`,
    [name],
  );
  assert.equal(updated.rows.length, 1, '同名剧本不能重复创建');
  assert.equal(updated.rows[0].intro, '更新后的简介');
  assert.equal(Number(updated.rows[0].price), 18800);
  const audit = await db.query(
    `select target_type, target_id from public.audit_logs
     where store_id = 's1' and action = '批量导入剧本' order by created_at desc limit 1`,
  );
  assert.equal(audit.rows[0].target_type, '导入批次');
  assert.match(audit.rows[0].target_id, /剧本导入/);

  // 老剧本只改价格/介绍时，人数、时长、类型可以留空，保留原值。
  const priceOnly = scriptWorkbook([[name, '', '', '', '', '', '', '', '199', '', '', '']]);
  const onlyPreview = await upload('/api/stores/s1/import/scripts?dry_run=1', { token: adminToken, buffer: priceOnly });
  assert.equal(onlyPreview.status, 200, JSON.stringify(onlyPreview.data));
  assert.equal(onlyPreview.data.can_commit, true, JSON.stringify(onlyPreview.data));
  assert.equal(onlyPreview.data.summary.update, 1);
  const onlyCommit = await upload('/api/stores/s1/import/scripts?dry_run=0', { token: adminToken, buffer: priceOnly });
  assert.equal(onlyCommit.status, 200, JSON.stringify(onlyCommit.data));
  const unchanged = await db.query(
    `select b.players, b.duration, b.type, b.intro, ss.price from public.scripts b
     join public.store_scripts ss on ss.script_id = b.id
     where ss.store_id = 's1' and b.name = $1`,
    [name],
  );
  assert.equal(unchanged.rows[0].players, 6);
  assert.equal(unchanged.rows[0].duration, 5);
  assert.equal(unchanged.rows[0].type, '推理');
  assert.equal(unchanged.rows[0].intro, '更新后的简介');
  assert.equal(Number(unchanged.rows[0].price), 19900);

  // 网页后台读接口（店长实际看到的数据）也应立即包含这家店的新剧本和价格。
  const web = await readStore();
  const webScript = web.scripts.find((item) => item.name === name);
  assert.ok(webScript, '导入的剧本应出现在后台公共剧本库');
  const webListing = web.store_scripts.find((item) => item.script_id === webScript.id && item.store_id === 's1');
  assert.ok(webListing, '导入的剧本应出现在本店剧本列表');
  assert.equal(Number(webListing.price), 19900);
});

test('CSV 文件也能走同一套导入流程', async () => {
  const name = `CSV测试本-${stamp}`;
  const csv = `剧本名称,人数,时长（小时）,类型,难度,性别配置,发行方,简介,门店价格（元）,是否展示,是否新本,可开DM\r\n${name},6,5,推理,进阶,不限,自动测试,CSV简介,128,是,否,${fixture.dm_name}\r\n`;
  const buffer = Buffer.from(`\uFEFF${csv}`, 'utf8');
  const preview = await upload('/api/stores/s1/import/scripts?dry_run=1', { token: adminToken, buffer, name: '剧本.csv' });
  assert.equal(preview.status, 200, JSON.stringify(preview.data));
  assert.equal(preview.data.format, 'csv');
  assert.equal(preview.data.can_commit, true);
  const commit = await upload('/api/stores/s1/import/scripts?dry_run=0', { token: adminToken, buffer, name: '剧本.csv' });
  assert.equal(commit.status, 200, JSON.stringify(commit.data));
  const created = await db.query('select count(*)::int as n from public.scripts where name = $1', [name]);
  assert.equal(created.rows[0].n, 1);
});

test('共享剧本只能更新本店设置，不能覆盖其他门店看到的公共资料', async () => {
  const name = `跨店共享本-${stamp}`;
  const inserted = await db.query(
    `insert into public.scripts (name, players, duration, type, difficulty, gender, publisher, intro)
     values ($1, 6, 5, '推理', '进阶', '不限', '测试发行', '原简介') returning id`,
    [name],
  );
  const scriptId = inserted.rows[0].id;
  await db.query('insert into public.store_scripts (store_id, script_id, price) values ($1, $2, $3)', ['s2', scriptId, 16800]);

  const changed = scriptWorkbook([[name, '', '', '', '', '', '', '改写公共简介', '188', '', '', '']]);
  const preview = await upload('/api/stores/s1/import/scripts?dry_run=1', { token: adminToken, buffer: changed });
  assert.equal(preview.status, 200, JSON.stringify(preview.data));
  assert.equal(preview.data.can_commit, false);
  assert.match(preview.data.rows[0].errors[0], /其他门店/);
  const rejected = await upload('/api/stores/s1/import/scripts?dry_run=0', { token: adminToken, buffer: changed });
  assert.equal(rejected.status, 400);

  const localOnly = scriptWorkbook([[name, '', '', '', '', '', '', '', '188', '否', '是', '']]);
  const accepted = await upload('/api/stores/s1/import/scripts?dry_run=0', { token: adminToken, buffer: localOnly });
  assert.equal(accepted.status, 200, JSON.stringify(accepted.data));
  const result = await db.query(
    `select b.intro, ss.store_id, ss.price, ss.visible, ss.is_new
     from public.scripts b join public.store_scripts ss on ss.script_id = b.id
     where b.id = $1 order by ss.store_id`,
    [scriptId],
  );
  assert.deepEqual(result.rows.map((row) => [row.store_id, Number(row.price), row.visible, row.is_new]), [
    ['s1', 18800, false, true], ['s2', 16800, true, false],
  ]);
  assert.ok(result.rows.every((row) => row.intro === '原简介'));
});

test('剧本导入：一行有错时整批不写', async () => {
  const good = `整批测试本-${stamp}`;
  const bad = `坏数据本-${stamp}`;
  const buffer = scriptWorkbook([
    [good, '6', '5', '推理', '进阶', '不限', '自动测试', '有效行', '128', '是', '否', fixture.dm_name],
    [bad, '99', '5', '推理', '进阶', '不限', '自动测试', '人数越界', '128', '是', '否', fixture.dm_name],
  ]);
  const preview = await upload('/api/stores/s1/import/scripts?dry_run=1', { token: adminToken, buffer });
  assert.equal(preview.status, 200, JSON.stringify(preview.data));
  assert.equal(preview.data.can_commit, false);
  assert.equal(preview.data.summary.errors, 1);
  const commit = await upload('/api/stores/s1/import/scripts?dry_run=0', { token: adminToken, buffer });
  assert.equal(commit.status, 400);
  const result = await db.query('select count(*)::int as n from public.scripts where name = any($1)', [[good, bad]]);
  assert.equal(result.rows[0].n, 0, '整批失败时有效行也不能写入');
});

test('剧本导入：DM 不是管理员时返回 403', async () => {
  const buffer = scriptWorkbook([[`越权测试本-${stamp}`, '6', '5', '推理', '进阶', '不限', '自动测试', '', '128', '是', '否', fixture.dm_name]]);
  const result = await upload('/api/stores/s1/import/scripts?dry_run=1', { token: dmToken, buffer });
  assert.equal(result.status, 403);
  assert.match(result.data.message, /管理员/);
});

test('开本记录：待开场场次可批量新增，同一 DM 同一时间再次导入变为更新', async () => {
  const date = monthDate(0, 10);
  const time = '19:30';
  const first = sessionWorkbook([[date, time, fixture.name, fixture.dm_name, '6', '128', '普通场次', '待开场', '批量导入'], ['合计', '', '', '', '', '', '', '', '']]);
  const preview = await upload('/api/stores/s1/import/sessions?mode=settle&dry_run=1', { token: adminToken, buffer: first });
  assert.equal(preview.status, 200, JSON.stringify(preview.data));
  assert.equal(preview.data.can_commit, true);
  assert.equal(preview.data.summary.create, 1);
  assert.equal(preview.data.summary.ignored, 1);
  const commit = await upload('/api/stores/s1/import/sessions?mode=settle&dry_run=0', { token: adminToken, buffer: first });
  assert.equal(commit.status, 200, JSON.stringify(commit.data));
  const created = await db.query(
    `select id, status, expected, price, note from public.sessions
     where store_id = 's1' and dm_id = $1 and date = $2::date and time = $3::time`,
    [fixture.dm_id, date, time],
  );
  assert.equal(created.rows.length, 1);
  assert.equal(created.rows[0].status, 'confirmed');
  assert.equal(created.rows[0].expected, 6);
  assert.equal(Number(created.rows[0].price), 12800);
  assert.equal(created.rows[0].note, '批量导入');

  const second = sessionWorkbook([[date, time, fixture.name, fixture.dm_name, '7', '128', '普通场次', '待开场', '更新人数']]);
  const again = await upload('/api/stores/s1/import/sessions?mode=settle&dry_run=1', { token: adminToken, buffer: second });
  assert.equal(again.data.can_commit, true);
  assert.equal(again.data.summary.update, 1);
  const update = await upload('/api/stores/s1/import/sessions?mode=settle&dry_run=0', { token: adminToken, buffer: second });
  assert.equal(update.status, 200, JSON.stringify(update.data));
  const updated = await db.query(
    `select id, status, expected, note from public.sessions
     where store_id = 's1' and dm_id = $1 and date = $2::date and time = $3::time`,
    [fixture.dm_id, date, time],
  );
  assert.equal(updated.rows.length, 1, '同一时段不能重复创建');
  assert.equal(updated.rows[0].expected, 7);
  assert.equal(updated.rows[0].note, '更新人数');
});

test('开本记录：有错整批回滚，不产生有效场次', async () => {
  const date = monthDate(0, 12);
  const time = '14:00';
  const buffer = sessionWorkbook([
    [date, time, fixture.name, fixture.dm_name, '6', '128', '普通场次', '待开场', '有效行'],
    [date, '16:00', `不存在的剧本-${stamp}`, fixture.dm_name, '6', '128', '普通场次', '待开场', '无效行'],
  ]);
  const preview = await upload('/api/stores/s1/import/sessions?mode=settle&dry_run=1', { token: adminToken, buffer });
  assert.equal(preview.status, 200, JSON.stringify(preview.data));
  assert.equal(preview.data.can_commit, false);
  assert.equal(preview.data.summary.errors, 1);
  const commit = await upload('/api/stores/s1/import/sessions?mode=settle&dry_run=0', { token: adminToken, buffer });
  assert.equal(commit.status, 400);
  const result = await db.query(
    `select count(*)::int as n from public.sessions where store_id = 's1' and dm_id = $1 and date = $2::date`,
    [fixture.dm_id, date],
  );
  assert.equal(result.rows[0].n, 0);
});

test('已完成场次：按玩家明细生成支付、余额流水和 DM 提成', async () => {
  const date = monthDate(0, 11);
  const time = '19:00';
  const player = players.get('p1');
  const newPlayer = `新玩家-${stamp}`;
  const before = await db.query(
    'select balance from public.store_customers where store_id = $1 and user_id = $2',
    ['s1', player.id],
  );
  const buffer = sessionWorkbook(
    [[date, time, fixture.name, fixture.dm_name, '6', '128', '普通场次', '已完成', '历史开本']],
    [
      [date, time, fixture.name, fixture.dm_name, player.nickname, '', '128', '128', '0', '余额', '会员储值'],
      [date, time, fixture.name, fixture.dm_name, newPlayer, '13800000000', '128', '128', '0', '现金', '散客'],
    ],
  );
  const preview = await upload('/api/stores/s1/import/sessions?mode=settle&dry_run=1', { token: adminToken, buffer });
  assert.equal(preview.status, 200, JSON.stringify(preview.data));
  assert.equal(preview.data.can_commit, true, JSON.stringify(preview.data));
  assert.equal(preview.data.summary.complete, 1);
  assert.equal(preview.data.summary.players, 2);
  assert.equal(preview.data.summary.playersNew, 1);

  const commit = await upload('/api/stores/s1/import/sessions?mode=settle&dry_run=0', { token: adminToken, buffer });
  assert.equal(commit.status, 200, JSON.stringify(commit.data));
  assert.equal(commit.data.applied.completed, 1);
  assert.equal(commit.data.applied.players_created, 1);

  const session = await db.query(
    `select id, status from public.sessions
     where store_id = 's1' and dm_id = $1 and date = $2::date and time = $3::time`,
    [fixture.dm_id, date, time],
  );
  assert.equal(session.rows.length, 1);
  assert.equal(session.rows[0].status, 'completed');
  const sessionId = session.rows[0].id;

  const participants = await db.query('select user_id, due, actual, discount from public.session_participants where session_id = $1 order by due', [sessionId]);
  assert.equal(participants.rows.length, 2);
  assert.ok(participants.rows.every((row) => Number(row.due) === 12800 && Number(row.actual) === 12800 && Number(row.discount) === 0));

  const payments = await db.query('select method, amount from public.session_payments where session_id = $1 order by method', [sessionId]);
  assert.deepEqual(payments.rows.map((row) => [row.method, Number(row.amount)]), [['balance', 12800], ['cash', 12800]]);

  const after = await db.query(
    'select balance from public.store_customers where store_id = $1 and user_id = $2',
    ['s1', player.id],
  );
  assert.equal(Number(after.rows[0].balance), Number(before.rows[0].balance) - 12800);
  const ledger = await db.query(
    `select delta, after_balance from public.balance_transactions
     where session_id = $1 and user_id = $2 and type = 'consume'`,
    [sessionId, player.id],
  );
  assert.equal(ledger.rows.length, 1);
  assert.equal(Number(ledger.rows[0].delta), -12800);
  assert.equal(Number(ledger.rows[0].after_balance), Number(after.rows[0].balance));

  const commission = await db.query('select amount from public.commission_records where session_id = $1 and not voided', [sessionId]);
  assert.equal(commission.rows.length, 1);
  assert.equal(Number(commission.rows[0].amount), 10000);

  const createdPlayer = await db.query(
    `select u.id from public.users u join public.store_customers c on c.user_id = u.id
     where c.store_id = 's1' and u.nickname = $1`,
    [newPlayer],
  );
  assert.equal(createdPlayer.rows.length, 1, '玩家明细里的新玩家应写入门店客户');

  // 后台读接口（店长页面数据）必须同时看到场次、玩家、支付、流水和提成。
  const web = await readStore();
  const webSession = web.sessions.find((item) => item.id === sessionId);
  assert.ok(webSession, '导入的已完成场次应出现在后台场次列表');
  assert.equal(webSession.status, 'completed');
  assert.equal(web.session_participants.filter((item) => item.session_id === sessionId).length, 2);
  assert.equal(web.session_payments.filter((item) => item.session_id === sessionId).length, 2);
  assert.equal(web.commission_records.filter((item) => item.session_id === sessionId && !item.voided).length, 1);
  assert.ok(
    web.balance_transactions.some(
      (item) => item.session_id === sessionId && item.user_id === player.id && item.type === 'consume' && Number(item.delta) === -12800,
    ),
    '余额支付应出现在后台流水',
  );
});

test('已完成场次：余额不足与重复导入都会拦住', async () => {
  const date = monthDate(0, 13);
  const time = '19:00';
  const player = players.get('p3');
  const insufficient = sessionWorkbook(
    [[date, time, fixture.name, fixture.dm_name, '6', '128', '普通场次', '已完成', '余额不足']],
    [[date, time, fixture.name, fixture.dm_name, player.nickname, '', '600', '600', '0', '余额', '测试']],
  );
  const preview = await upload('/api/stores/s1/import/sessions?mode=settle&dry_run=1', { token: adminToken, buffer: insufficient });
  assert.equal(preview.status, 200, JSON.stringify(preview.data));
  assert.equal(preview.data.can_commit, false);
  assert.ok(preview.data.rows.some((row) => row.errors.some((message) => /余额不足/.test(message))));
  const rejected = await upload('/api/stores/s1/import/sessions?mode=settle&dry_run=0', { token: adminToken, buffer: insufficient });
  assert.equal(rejected.status, 400);
  const none = await db.query(
    `select count(*)::int as n from public.sessions where store_id = 's1' and date = $1::date and time = $2::time`,
    [date, time],
  );
  assert.equal(none.rows[0].n, 0);

  const duplicate = sessionWorkbook(
    [[monthDate(0, 11), '19:00', fixture.name, fixture.dm_name, '6', '128', '普通场次', '已完成', '重复']],
    [[monthDate(0, 11), '19:00', fixture.name, fixture.dm_name, player.nickname, '', '128', '128', '0', '现金', '重复']],
  );
  const repeated = await upload('/api/stores/s1/import/sessions?mode=settle&dry_run=1', { token: adminToken, buffer: duplicate });
  assert.equal(repeated.status, 200, JSON.stringify(repeated.data));
  assert.equal(repeated.data.can_commit, false);
  assert.ok(repeated.data.rows.some((row) => row.errors.some((message) => /已有场次/.test(message))));
});

test('同一新玩家出现在多场时只创建一次账号', async () => {
  const nickname = `回头客-${stamp}`;
  const dates = [monthDate(0, 14), monthDate(0, 15)];
  const buffer = sessionWorkbook(
    dates.map((date) => [date, '19:00', fixture.name, fixture.dm_name, '6', '128', '普通场次', '已完成', '跨场玩家']),
    dates.map((date) => [date, '19:00', fixture.name, fixture.dm_name, nickname, '', '128', '128', '0', '现金', '']),
  );
  const preview = await upload('/api/stores/s1/import/sessions?mode=settle&dry_run=1', { token: adminToken, buffer });
  assert.equal(preview.status, 200, JSON.stringify(preview.data));
  assert.equal(preview.data.can_commit, true, JSON.stringify(preview.data));
  const commit = await upload('/api/stores/s1/import/sessions?mode=settle&dry_run=0', { token: adminToken, buffer });
  assert.equal(commit.status, 200, JSON.stringify(commit.data));
  assert.equal(commit.data.applied.players_created, 1);
  const users = await db.query('select id from public.users where nickname = $1', [nickname]);
  assert.equal(users.rows.length, 1);
  const sessions = await db.query(
    `select count(*)::int as n from public.sessions where store_id = 's1' and date = any($1::date[]) and status = 'completed'`,
    [dates],
  );
  assert.equal(sessions.rows[0].n, 2);
});

test('同一场次重复填写同一玩家会被拦住', async () => {
  const date = monthDate(0, 16);
  const nickname = `重复玩家-${stamp}`;
  const buffer = sessionWorkbook(
    [[date, '19:00', fixture.name, fixture.dm_name, '6', '128', '普通场次', '已完成', '重复玩家']],
    [
      [date, '19:00', fixture.name, fixture.dm_name, nickname, '', '128', '128', '0', '现金', ''],
      [date, '19:00', fixture.name, fixture.dm_name, nickname, '', '128', '128', '0', '现金', ''],
    ],
  );
  const preview = await upload('/api/stores/s1/import/sessions?mode=settle&dry_run=1', { token: adminToken, buffer });
  assert.equal(preview.status, 200, JSON.stringify(preview.data));
  assert.equal(preview.data.can_commit, false);
  assert.ok(preview.data.rows.some((row) => row.errors.some((message) => /重复出现/.test(message))));
  const commit = await upload('/api/stores/s1/import/sessions?mode=settle&dry_run=0', { token: adminToken, buffer });
  assert.equal(commit.status, 400);
  const sessions = await db.query(
    `select count(*)::int as n from public.sessions where store_id = 's1' and date = $1::date and time = '19:00'`,
    [date],
  );
  assert.equal(sessions.rows[0].n, 0);
});

test('有优惠但不写原因时提前拦住，避免结算时整批失败', async () => {
  const date = monthDate(0, 17);
  const player = players.get('p3');
  const buffer = sessionWorkbook(
    [[date, '19:00', fixture.name, fixture.dm_name, '6', '128', '普通场次', '已完成', '优惠']],
    [[date, '19:00', fixture.name, fixture.dm_name, player.nickname, '', '128', '100', '28', '现金', '']],
  );
  const preview = await upload('/api/stores/s1/import/sessions?mode=settle&dry_run=1', { token: adminToken, buffer });
  assert.equal(preview.status, 200, JSON.stringify(preview.data));
  assert.equal(preview.data.can_commit, false);
  assert.ok(preview.data.rows.some((row) => row.errors.some((message) => /优惠原因/.test(message))));
  const commit = await upload('/api/stores/s1/import/sessions?mode=settle&dry_run=0', { token: adminToken, buffer });
  assert.equal(commit.status, 400);
});

test('本月结算拒绝其他月份，避免旧账误扣款和计提成', async () => {
  for (const date of [monthDate(-1, 18), monthDate(1, 18)]) {
    const buffer = sessionWorkbook([[date, '13:00', fixture.name, fixture.dm_name, '6', '128', '普通场次', '待开场', '月份限制']]);
    const preview = await upload('/api/stores/s1/import/sessions?mode=settle&dry_run=1', { token: adminToken, buffer });
    assert.equal(preview.status, 200, JSON.stringify(preview.data));
    assert.equal(preview.data.can_commit, false);
    assert.ok(preview.data.rows[0].errors.some((message) => /只接受本月日期/.test(message)));
    const rejected = await upload('/api/stores/s1/import/sessions?mode=settle&dry_run=0', { token: adminToken, buffer });
    assert.equal(rejected.status, 400);
  }
});

test('历史记录：无玩家明细也能补录，且不生成收款、流水和提成', async () => {
  const date = monthDate(-1, 10);
  const time = '13:00';
  const buffer = sessionWorkbook([[date, time, fixture.name, fixture.dm_name, '6', '128', '普通场次', '已完成', '历史补录']]);
  const preview = await upload('/api/stores/s1/import/sessions?mode=history&dry_run=1', { token: adminToken, buffer });
  assert.equal(preview.status, 200, JSON.stringify(preview.data));
  assert.equal(preview.data.can_commit, true, JSON.stringify(preview.data));
  assert.equal(preview.data.mode, 'history');
  assert.equal(preview.data.summary.record, 1);
  assert.equal(preview.data.summary.complete, 0);
  assert.equal(preview.data.rows[0].action, 'record');
  const before = await db.query(
    `select count(*)::int as n from public.sessions where store_id = 's1' and date = $1::date and time = $2::time`,
    [date, time],
  );
  assert.equal(before.rows[0].n, 0, '预览阶段不能写库');

  const commit = await upload('/api/stores/s1/import/sessions?mode=history&dry_run=0', { token: adminToken, buffer });
  assert.equal(commit.status, 200, JSON.stringify(commit.data));
  assert.equal(commit.data.applied.recorded, 1);
  assert.equal(commit.data.applied.completed, 0);
  assert.equal(commit.data.applied.participants, 0);

  const session = await db.query(
    `select id, status, record_only from public.sessions where store_id = 's1' and date = $1::date and time = $2::time`,
    [date, time],
  );
  assert.equal(session.rows.length, 1);
  assert.equal(session.rows[0].status, 'completed');
  assert.equal(session.rows[0].record_only, true);
  const sessionId = session.rows[0].id;
  for (const table of ['session_payments', 'commission_records']) {
    const rows = await db.query(`select count(*)::int as n from public.${table} where session_id = $1`, [sessionId]);
    assert.equal(rows.rows[0].n, 0, `历史补录不能生成 ${table}`);
  }
});

test('历史记录：玩家明细只填昵称也能存档，不扣余额', async () => {
  const date = monthDate(-1, 11);
  const time = '19:00';
  const player = players.get('p1');
  const newPlayer = `历史新玩家-${stamp}`;
  const before = await db.query(
    'select balance from public.store_customers where store_id = $1 and user_id = $2',
    ['s1', player.id],
  );
  const buffer = sessionWorkbook(
    [[date, time, fixture.name, fixture.dm_name, '6', '128', '普通场次', '已完成', '历史名单']],
    [
      [date, time, fixture.name, fixture.dm_name, player.nickname, '', '', '', '', '', '老玩家'],
      [date, time, fixture.name, fixture.dm_name, newPlayer, '', '', '', '', '', '新玩家'],
    ],
  );
  const preview = await upload('/api/stores/s1/import/sessions?mode=history&dry_run=1', { token: adminToken, buffer });
  assert.equal(preview.status, 200, JSON.stringify(preview.data));
  assert.equal(preview.data.can_commit, true, JSON.stringify(preview.data));
  assert.equal(preview.data.summary.players, 2);
  assert.equal(preview.data.summary.playersNew, 1);

  const commit = await upload('/api/stores/s1/import/sessions?mode=history&dry_run=0', { token: adminToken, buffer });
  assert.equal(commit.status, 200, JSON.stringify(commit.data));
  assert.equal(commit.data.applied.participants, 2);
  assert.equal(commit.data.applied.players_created, 1);

  const session = await db.query(
    `select id, record_only from public.sessions where store_id = 's1' and date = $1::date and time = $2::time`,
    [date, time],
  );
  assert.equal(session.rows.length, 1);
  assert.equal(session.rows[0].record_only, true);
  const sessionId = session.rows[0].id;
  const participants = await db.query(
    'select user_id, due, actual, discount from public.session_participants where session_id = $1 order by due, user_id',
    [sessionId],
  );
  assert.equal(participants.rows.length, 2);
  assert.ok(participants.rows.every((row) => Number(row.due) === 12800 && Number(row.actual) === 12800 && Number(row.discount) === 0));

  const after = await db.query(
    'select balance from public.store_customers where store_id = $1 and user_id = $2',
    ['s1', player.id],
  );
  assert.equal(Number(after.rows[0].balance), Number(before.rows[0].balance), '历史补录不能扣余额');
  const payments = await db.query('select count(*)::int as n from public.session_payments where session_id = $1', [sessionId]);
  assert.equal(payments.rows[0].n, 0);
  const ledger = await db.query('select count(*)::int as n from public.balance_transactions where session_id = $1', [sessionId]);
  assert.equal(ledger.rows[0].n, 0);
  const commission = await db.query('select count(*)::int as n from public.commission_records where session_id = $1', [sessionId]);
  assert.equal(commission.rows[0].n, 0);

  const web = await readStore();
  const webSession = web.sessions.find((item) => item.id === sessionId);
  assert.ok(webSession, '历史场次应出现在后台场次列表');
  assert.equal(webSession.record_only, true);
  assert.equal(web.balance_transactions.filter((item) => item.session_id === sessionId).length, 0);
  assert.equal(web.commission_records.filter((item) => item.session_id === sessionId).length, 0);
});

test('历史记录：日期晚于今天直接拦住，提示改用本月记录', async () => {
  const buffer = sessionWorkbook([[monthDate(1, 1), '19:00', fixture.name, fixture.dm_name, '6', '128', '普通场次', '已完成', '未来日期']]);
  const preview = await upload('/api/stores/s1/import/sessions?mode=history&dry_run=1', { token: adminToken, buffer });
  assert.equal(preview.status, 200, JSON.stringify(preview.data));
  assert.equal(preview.data.can_commit, false);
  assert.ok(preview.data.rows.some((row) => row.errors.some((message) => /不能晚于今天/.test(message))));
});

test('开本记录：未指定模式时默认走历史补录，不产生财务记录', async () => {
  const date = monthDate(-1, 12);
  const buffer = sessionWorkbook([[date, '15:00', fixture.name, fixture.dm_name, '6', '128', '普通场次', '已完成', '默认模式']]);
  const preview = await upload('/api/stores/s1/import/sessions?dry_run=1', { token: adminToken, buffer });
  assert.equal(preview.status, 200, JSON.stringify(preview.data));
  assert.equal(preview.data.mode, 'history');
  assert.equal(preview.data.can_commit, true, JSON.stringify(preview.data));
  const commit = await upload('/api/stores/s1/import/sessions?dry_run=0', { token: adminToken, buffer });
  assert.equal(commit.status, 200, JSON.stringify(commit.data));
  const session = await db.query(
    `select id, record_only from public.sessions where store_id = 's1' and date = $1::date and time = '15:00'`,
    [date],
  );
  assert.equal(session.rows[0].record_only, true);
  const payments = await db.query('select count(*)::int as n from public.session_payments where session_id = $1', [session.rows[0].id]);
  assert.equal(payments.rows[0].n, 0);
});

test('导入模式只能是 history 或 settle', async () => {
  const buffer = sessionWorkbook([[monthDate(-1, 13), '19:00', fixture.name, fixture.dm_name, '6', '128', '普通场次', '已完成', '非法模式']]);
  const result = await upload('/api/stores/s1/import/sessions?mode=pay&dry_run=1', { token: adminToken, buffer });
  assert.equal(result.status, 400);
  assert.match(result.data.message, /history|settle/);
});

test('模板下载：返回可再次解析的 xlsx，未登录被拒绝', async () => {
  const response = await fetch(`${base}/api/import/template?kind=sessions`, { headers: { authorization: `Bearer ${adminToken}` } });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') || '', /spreadsheetml\.sheet/);
  const buffer = Buffer.from(await response.arrayBuffer());
  const workbook = readWorkbook(buffer, '模板.xlsx');
  assert.deepEqual(workbook.sheets.map((sheet) => sheet.name), ['开本记录', '玩家明细', '填写说明']);
  assert.equal(workbook.sheets[0].rows.length, 1, '数据表只放表头，避免示例行被误导入');
  assert.equal(workbook.sheets[1].rows.length, 1);

  const denied = await request('/api/import/template?kind=scripts');
  assert.equal(denied.status, 401);
});

test('导入接口未登录返回 401，空文件返回可读错误', async () => {
  const empty = buildWorkbook([{ name: '本店剧本', rows: [['剧本名称']] }]);
  const denied = await upload('/api/stores/s1/import/scripts?dry_run=1', { buffer: empty });
  assert.equal(denied.status, 401);

  const tooEmpty = Buffer.from('');
  const result = await upload('/api/stores/s1/import/scripts?dry_run=1', { token: adminToken, buffer: tooEmpty, name: '空.csv' });
  assert.equal(result.status, 400);
  assert.match(result.data.message, /空/);
});
