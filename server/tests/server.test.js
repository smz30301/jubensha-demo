import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { openDatabase } from '../src/db.js';
import { prepareDatabase } from '../src/schema.js';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';

const config = loadConfig({
  NODE_ENV: 'test',
  JWT_SECRET: 'test-secret-for-server-tests',
  ALLOW_DEV_LOGIN: '1',
  WECHAT_APPID: 'wx-test-appid',
  WECHAT_SECRET: 'wx-test-secret',
});

const wechatFetch = async (url) => {
  const code = new URL(url).searchParams.get('js_code');
  const payload =
    code === 'bad'
      ? { errcode: 40029, errmsg: 'invalid code' }
      : { openid: `openid-${code}`, session_key: 'session-key' };
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
};

let db;
let server;
let base;

async function request(path, { method = 'GET', token, body } = {}) {
  const headers = {};
  if (body) headers['content-type'] = 'application/json';
  if (token) headers.authorization = `Bearer ${token}`;
  const response = await fetch(`${base}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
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

async function loginWechat(code) {
  const result = await request('/api/auth/wechat', { method: 'POST', body: { code } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  return result.data;
}

async function loginDev(userId) {
  const result = await request('/api/auth/dev', { method: 'POST', body: { user_id: userId } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  return result.data.token;
}

before(async () => {
  db = await openDatabase(config, { inMemory: true });
  await prepareDatabase(db, { seedDemo: true });
  server = http.createServer(createApp({ db, config, fetchImpl: wechatFetch }));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await db.close();
});

test('健康检查返回数据库状态', async () => {
  const result = await request('/api/health');
  assert.equal(result.status, 200);
  assert.equal(result.data.ok, true);
});

test('微信登录首次建号，再次登录复用同一用户', async () => {
  const first = await loginWechat('alpha');
  assert.ok(first.token);
  assert.equal(first.user.nickname, '微信玩家');
  const second = await loginWechat('alpha');
  assert.equal(second.user.id, first.user.id);
  const other = await loginWechat('beta');
  assert.notEqual(other.user.id, first.user.id);
});

test('无效微信 code 返回可读提示', async () => {
  const result = await request('/api/auth/wechat', { method: 'POST', body: { code: 'bad' } });
  assert.equal(result.status, 401);
  assert.match(result.data.message, /登录凭证/);
});

test('演示登录返回身份与可切换门店', async () => {
  const token = await loginDev('a1');
  const me = await request('/api/auth/me', { token });
  assert.equal(me.status, 200);
  assert.equal(me.data.user.id, 'a1');
  assert.ok(me.data.roles.includes('admin'));
  assert.ok(me.data.contexts.some((item) => item.store_id === 's1' && item.role === 'admin'));
});

test('首页按门店返回拼场、门店、新本、榜单与本店评论', async () => {
  const result = await request('/api/home?store_id=s1');
  assert.equal(result.status, 200);
  assert.equal(result.data.store.id, 's1');
  assert.equal(result.data.stores.length, 1);
  assert.ok(result.data.recruitments.length >= 1);
  for (const session of result.data.recruitments) {
    assert.equal(session.status, 'recruiting');
    assert.equal(session.store_id, 's1');
    assert.equal(session.city, '青岛市');
    assert.equal(typeof session.joined, 'number');
  }
  assert.ok(result.data.new_scripts.length >= 1);
  for (const row of result.data.new_scripts) {
    assert.equal(row.store_id, 's1');
    assert.equal(typeof row.price, 'number');
    assert.ok(['盒装', '城限', '独家', '实景'].includes(row.format));
    assert.ok(Array.isArray(row.tags));
  }
  assert.ok(result.data.leaderboard.length >= 1);
  assert.equal(result.data.leaderboard[0].rank, 1);
  assert.equal(typeof result.data.leaderboard[0].played, 'number');
  assert.ok(Array.isArray(result.data.comments));
  assert.ok(result.data.dms.length >= 1, '首页应带本店 DM');
  assert.ok(result.data.dms.every((row) => row.nickname));
  assert.deepEqual(result.data.images, [], '没有真实门店图片时不返回外网图片');
});

test('缺少门店参数时，公开聚合接口明确报错', async () => {
  for (const path of ['/api/home', '/api/recruitments', '/api/scripts', '/api/leaderboard', '/api/comments']) {
    const result = await request(path);
    assert.equal(result.status, 400, path);
    assert.match(result.data.message, /门店参数/);
  }
});

test('报名：提交后待确认、不可重复，报名出现在我的报名', async () => {
  const list = await request('/api/recruitments?store_id=s1');
  assert.equal(list.status, 200);
  const target = list.data.find((item) => item.joined < item.expected);
  assert.ok(target, '种子数据应至少有一个未满拼场');
  const { token, user } = await loginWechat('apply-user');

  const before = await request(`/api/recruitments/${target.id}`, { token });
  assert.equal(before.status, 200);
  assert.equal(before.data.my_application, null);
  assert.equal(before.data.can_apply, true);

  const applied = await request(`/api/recruitments/${target.id}/applications`, {
    method: 'POST',
    token,
    body: { nickname: '测试玩家', phone: '13800000000', note: '新手' },
  });
  assert.equal(applied.status, 200, JSON.stringify(applied.data));
  assert.equal(applied.data.ok, true);

  const detail = await request(`/api/recruitments/${target.id}`, { token });
  assert.equal(detail.data.my_application.status, 'pending');
  assert.equal(detail.data.my_application.nickname, '测试玩家');
  assert.equal(detail.data.can_apply, false);

  const duplicate = await request(`/api/recruitments/${target.id}/applications`, {
    method: 'POST',
    token,
    body: { nickname: '测试玩家', wechat: 'test-wx' },
  });
  assert.equal(duplicate.status, 409);

  const mine = await request('/api/me/applications', { token });
  assert.equal(mine.status, 200);
  assert.ok(mine.data.some((item) => item.session_id === target.id && item.status === 'pending'));
  assert.equal(user.id.length > 0, true);
});

test('报名校验：缺昵称、缺联系方式、场次已满都会被拒绝', async () => {
  const list = await request('/api/recruitments?store_id=s1');
  const target = list.data[0];
  const { token } = await loginWechat('validation-user');

  const noNickname = await request(`/api/recruitments/${target.id}/applications`, {
    method: 'POST',
    token,
    body: { phone: '13800000000' },
  });
  assert.equal(noNickname.status, 400);
  assert.match(noNickname.data.message, /昵称/);

  const noContact = await request(`/api/recruitments/${target.id}/applications`, {
    method: 'POST',
    token,
    body: { nickname: '玩家' },
  });
  assert.equal(noContact.status, 400);
  assert.match(noContact.data.message, /电话|微信/);

  const full = await db.query(
    `insert into public.sessions (store_id, script_id, dm_id, date, time, expected, price, type, status, note)
     select store_id, script_id, dm_id, date + 30, time, 1, price, 'recruitment', 'recruiting', '满员测试'
     from public.sessions where type = 'recruitment' limit 1 returning id`,
  );
  const fullId = full.rows[0].id;
  await db.transaction(async (tx) => {
    await tx.query(
      `insert into public.session_participants (session_id, user_id, due, actual)
       values ($1, 'p1', 12800, 12800)`,
      [fullId],
    );
  });
  const fullResult = await request(`/api/recruitments/${fullId}/applications`, {
    method: 'POST',
    token,
    body: { nickname: '玩家', phone: '13800000000' },
  });
  assert.equal(fullResult.status, 409);
  assert.match(fullResult.data.message, /满员/);
});

test('剧本库与收藏切换（本店价格、规格、标签）', async () => {
  const list = await request('/api/scripts?store_id=s1');
  assert.equal(list.status, 200);
  assert.ok(list.data.length >= 10);
  for (const row of list.data) {
    assert.equal(row.store_id, 's1');
    assert.equal(typeof row.price, 'number');
    assert.ok(['盒装', '城限', '独家', '实景'].includes(row.format));
    assert.ok(Array.isArray(row.tags));
  }
  const target = list.data[0];

  const { token } = await loginWechat('favorite-user');
  const detail = await request(`/api/scripts/${target.id}?store_id=s1`, { token });
  assert.equal(detail.status, 200);
  assert.ok(detail.data.offers.length >= 1);
  assert.equal(detail.data.offers.every((offer) => offer.store_id === 's1'), true);
  assert.equal(detail.data.favorite, false);

  const on = await request('/api/me/favorites', {
    method: 'POST',
    token,
    body: { target_type: 'script', target_id: target.id },
  });
  assert.equal(on.status, 200);
  assert.equal(on.data.favorite, true);

  const again = await request(`/api/scripts/${target.id}?store_id=s1`, { token });
  assert.equal(again.data.favorite, true);

  const off = await request('/api/me/favorites', {
    method: 'POST',
    token,
    body: { target_type: 'script', target_id: target.id },
  });
  assert.equal(off.data.favorite, false);
});

test('会员余额与流水只返回本人数据', async () => {
  const player = await loginDev('p1');
  const memberships = await request('/api/me/memberships', { token: player });
  assert.equal(memberships.status, 200);
  assert.ok(memberships.data.length >= 3);
  const firstStore = memberships.data.find((item) => item.store_id === 's1');
  assert.equal(firstStore.balance, 37200);

  const ledger = await request('/api/me/ledger?store_id=s1', { token: player });
  assert.equal(ledger.status, 200);
  assert.ok(ledger.data.length >= 1);
  for (const row of ledger.data) assert.equal(row.store_id, 's1');

  const stranger = await loginWechat('no-membership');
  const empty = await request('/api/me/memberships', { token: stranger.token });
  assert.deepEqual(empty.data, []);
  const emptyLedger = await request('/api/me/ledger', { token: stranger.token });
  assert.deepEqual(emptyLedger.data, []);
});

test('网页后台读接口按门店授权，跨店被拒绝', async () => {
  const admin = await loginDev('a1');
  const own = await request('/api/rpc/demo_read', {
    method: 'POST',
    token: admin,
    body: { p_role: 'admin', p_store: 's1' },
  });
  assert.equal(own.status, 200, JSON.stringify(own.data));
  assert.equal(own.data.current_user_id, 'a1');
  assert.ok(own.data.store_customers.length >= 20);
  assert.ok(own.data.sessions.every((row) => row.store_id === 's1'));

  const cross = await request('/api/rpc/demo_read', {
    method: 'POST',
    token: admin,
    body: { p_role: 'admin', p_store: 's2' },
  });
  assert.equal(cross.status, 403);
  assert.match(cross.data.message, /没有该身份或门店权限/);
});

test('充值 request_id 幂等：重发不重复入账，改内容重用被拒绝', async () => {
  const admin = await loginDev('a1');
  const storeBefore = await request('/api/rpc/demo_read', {
    method: 'POST',
    token: admin,
    body: { p_role: 'admin', p_store: 's1' },
  });
  const balanceBefore = Number(
    storeBefore.data.store_customers.find((row) => row.user_id === 'p2').balance,
  );
  const requestId = '11111111-2222-4333-8444-555555555555';
  const payload = {
    store_id: 's1',
    user_id: 'p2',
    amount: 12345,
    type: 'recharge',
    note: '幂等测试充值',
    payment_method: 'cash',
    request_id: requestId,
  };
  const first = await request('/api/rpc/demo_command', {
    method: 'POST',
    token: admin,
    body: { p_role: 'admin', p_store: 's1', p_action: 'balance', p_payload: payload },
  });
  assert.equal(first.status, 200, JSON.stringify(first.data));
  const replay = await request('/api/rpc/demo_command', {
    method: 'POST',
    token: admin,
    body: { p_role: 'admin', p_store: 's1', p_action: 'balance', p_payload: payload },
  });
  assert.equal(replay.status, 200, JSON.stringify(replay.data));

  const storeAfter = await request('/api/rpc/demo_read', {
    method: 'POST',
    token: admin,
    body: { p_role: 'admin', p_store: 's1' },
  });
  const balanceAfter = Number(
    storeAfter.data.store_customers.find((row) => row.user_id === 'p2').balance,
  );
  assert.equal(balanceAfter - balanceBefore, 12345);

  const tampered = await request('/api/rpc/demo_command', {
    method: 'POST',
    token: admin,
    body: {
      p_role: 'admin',
      p_store: 's1',
      p_action: 'balance',
      p_payload: { ...payload, amount: 99999 },
    },
  });
  assert.equal(tampered.status, 400);
  assert.match(tampered.data.message, /request_id/);
});

test('未登录访问个人接口返回 401', async () => {
  const result = await request('/api/me/memberships');
  assert.equal(result.status, 401);
  assert.match(result.data.message, /登录/);
});

test('密码登录连续失败会被限流', async () => {
  let last;
  for (let i = 0; i < 11; i += 1) {
    last = await request('/api/auth/password', {
      method: 'POST',
      body: { email: 'nobody@example.invalid', password: 'wrong-password' },
    });
  }
  assert.equal(last.status, 429);
  assert.match(last.data.message, /尝试次数/);
});
