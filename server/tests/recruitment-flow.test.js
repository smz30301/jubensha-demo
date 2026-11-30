import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { openDatabase } from '../src/db.js';
import { prepareDatabase } from '../src/schema.js';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';

// 玩家小程序报名，到门店后台确认/拒绝，再到结算与余额流水的真实接口闭环。
// 全部走 HTTP + 数据库事务，不经过演示数据层。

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
let adminToken;
let sessionId;
let price;
let player;
let secondPlayer;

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

async function readStore(role = 'admin', store = 's1', token = adminToken) {
  const result = await request('/api/rpc/demo_read', {
    method: 'POST',
    token,
    body: { p_role: role, p_store: store },
  });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  return result.data;
}

async function command(action, payload, { role = 'admin', store = 's1', token = adminToken } = {}) {
  return request('/api/rpc/demo_command', {
    method: 'POST',
    token,
    body: { p_role: role, p_store: store, p_action: action, p_payload: payload },
  });
}

async function loginWechat(code) {
  const result = await request('/api/auth/wechat', { method: 'POST', body: { code } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  return result.data;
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

test('门店处理玩家报名：确认后进入场次，拒绝后可重新报名', async () => {
  const dev = await request('/api/auth/dev', { method: 'POST', body: { user_id: 'a1' } });
  assert.equal(dev.status, 200);
  adminToken = dev.data.token;

  player = await loginWechat('flow-player');
  secondPlayer = await loginWechat('flow-player-2');

  // 选一个本店 DM 有提成规则、且该 DM 有开本权限的剧本，建一场干净的拼场。
  const pick = await db.query(
    `select ss.script_id, ss.price, m.user_id as dm_id
     from public.store_scripts ss
     join public.store_members m on m.store_id = ss.store_id and m.role = 'dm' and m.active and m.user_id = any(ss.dm_ids)
     join public.commission_rules cr on cr.store_id = ss.store_id and cr.dm_id = m.user_id
     where ss.store_id = 's1' and ss.visible
     order by ss.price limit 1`,
  );
  assert.ok(pick.rows[0], '种子数据应有门店 DM 与提成规则');
  price = Number(pick.rows[0].price);

  const created = await command('session', {
    store_id: 's1',
    script_id: pick.rows[0].script_id,
    dm_id: pick.rows[0].dm_id,
    date: '2026-12-20',
    time: '19:00',
    expected: 6,
    price,
    type: 'recruitment',
    status: 'recruiting',
    note: '闭环测试拼场',
  });
  assert.equal(created.status, 200, JSON.stringify(created.data));
  const store = await readStore();
  const session = store.sessions.find((row) => row.note === '闭环测试拼场');
  assert.ok(session, '新建的拼场应出现在门店后台');
  sessionId = session.id;
  assert.equal(session.status, 'recruiting');
  assert.equal(session.price, price);

  const applied = await request(`/api/recruitments/${sessionId}/applications`, {
    method: 'POST',
    token: player.token,
    body: { nickname: '闭环玩家', phone: '13900000001', note: '想玩这个本' },
  });
  assert.equal(applied.status, 200, JSON.stringify(applied.data));
  const applicationId = applied.data.id;

  // 店长在后台能看到这条待处理报名，且场次人数还没变。
  const pendingStore = await readStore();
  const pending = pendingStore.recruitment_applications.find((row) => row.id === applicationId);
  assert.ok(pending, '门店后台应看到玩家报名');
  assert.equal(pending.status, 'pending');
  assert.equal(pending.nickname, '闭环玩家');
  assert.equal(pending.phone, '13900000001');
  assert.equal(pendingStore.participant_counts[sessionId] ?? 0, 0);

  // 玩家身份不能替门店处理报名。
  const forbidden = await command('confirm_application', { id: applicationId }, {
    role: 'player',
    store: null,
    token: player.token,
  });
  assert.ok([400, 403].includes(forbidden.status), `玩家不应能处理报名：${forbidden.status}`);
  const stillPending = await readStore();
  assert.equal(
    stillPending.recruitment_applications.find((row) => row.id === applicationId).status,
    'pending',
  );

  const confirmed = await command('confirm_application', { id: applicationId });
  assert.equal(confirmed.status, 200, JSON.stringify(confirmed.data));

  const afterStore = await readStore();
  const afterApplication = afterStore.recruitment_applications.find((row) => row.id === applicationId);
  assert.equal(afterApplication.status, 'confirmed');
  const participants = afterStore.session_participants.filter((row) => row.session_id === sessionId);
  assert.equal(participants.length, 1, '确认报名后应生成场次玩家');
  assert.equal(participants[0].user_id, player.user.id);
  assert.equal(Number(participants[0].due), price, '应收金额取场次价格');
  assert.equal(participants[0].note, '想玩这个本');
  assert.equal(afterStore.participant_counts[sessionId], 1);

  // 玩家侧：我的报名已确认，详情不可重复报名。
  const mine = await request('/api/me/applications', { token: player.token });
  assert.equal(mine.status, 200);
  assert.equal(mine.data.find((row) => row.id === applicationId).status, 'confirmed');
  const detail = await request(`/api/recruitments/${sessionId}`, { token: player.token });
  assert.equal(detail.status, 200);
  assert.equal(detail.data.my_application.status, 'confirmed');
  assert.equal(detail.data.joined, 1);
  assert.equal(detail.data.can_apply, false);

  // 重复处理被拒绝，不会产生第二个玩家。
  const again = await command('confirm_application', { id: applicationId });
  assert.equal(again.status, 400);
  assert.match(again.data.message, /已处理|无权/);
  const afterAgain = await readStore();
  assert.equal(
    afterAgain.session_participants.filter((row) => row.session_id === sessionId).length,
    1,
  );

  // 第二名玩家报名后被拒绝：不生成玩家，本人可以重新报名。
  const secondApplied = await request(`/api/recruitments/${sessionId}/applications`, {
    method: 'POST',
    token: secondPlayer.token,
    body: { nickname: '被拒玩家', wechat: 'second-wx' },
  });
  assert.equal(secondApplied.status, 200, JSON.stringify(secondApplied.data));
  const rejected = await command('confirm_application', {
    id: secondApplied.data.id,
    reject: true,
  });
  assert.equal(rejected.status, 200, JSON.stringify(rejected.data));
  const rejectedStore = await readStore();
  assert.equal(
    rejectedStore.recruitment_applications.find((row) => row.id === secondApplied.data.id).status,
    'rejected',
  );
  assert.equal(
    rejectedStore.session_participants.filter((row) => row.session_id === sessionId).length,
    1,
  );
  const reapply = await request(`/api/recruitments/${sessionId}/applications`, {
    method: 'POST',
    token: secondPlayer.token,
    body: { nickname: '被拒玩家', wechat: 'second-wx' },
  });
  assert.equal(reapply.status, 200, JSON.stringify(reapply.data));

  // 跨店管理员不能处理本店报名。
  const crossStore = await command('confirm_application', { id: applicationId }, {
    role: 'admin',
    store: 's2',
  });
  assert.equal(crossStore.status, 403);
});

test('结算场次：余额扣款、流水、提成与重复结算拦截', async () => {
  const recharge = await command('balance', {
    store_id: 's1',
    user_id: player.user.id,
    amount: 20000,
    type: 'recharge',
    note: '闭环测试充值',
    payment_method: 'cash',
  });
  assert.equal(recharge.status, 200, JSON.stringify(recharge.data));

  const beforeStore = await readStore();
  const participant = beforeStore.session_participants.find((row) => row.session_id === sessionId);
  assert.ok(participant);

  // 优惠与实收对不上时整笔结算回滚。
  const mismatch = await command('settle', {
    store_id: 's1',
    session_id: sessionId,
    rows: [
      {
        id: participant.id,
        actual: Number(price) - 100,
        discount: 0,
        note: '',
        payments: [{ method: 'balance', amount: Number(price) }],
      },
    ],
  });
  assert.equal(mismatch.status, 400);
  assert.match(mismatch.data.message, /应收|优惠/);
  const unchanged = await readStore();
  assert.equal(unchanged.sessions.find((row) => row.id === sessionId).status, 'recruiting');
  assert.equal(
    Number(unchanged.session_participants.find((row) => row.id === participant.id).actual),
    0,
  );

  const settled = await command('settle', {
    store_id: 's1',
    session_id: sessionId,
    rows: [
      {
        id: participant.id,
        actual: price,
        discount: 0,
        note: '',
        payments: [{ method: 'balance', amount: price }],
      },
    ],
  });
  assert.equal(settled.status, 200, JSON.stringify(settled.data));

  const afterStore = await readStore();
  const settledSession = afterStore.sessions.find((row) => row.id === sessionId);
  assert.equal(settledSession.status, 'completed');
  const paid = afterStore.session_participants.find((row) => row.id === participant.id);
  assert.equal(Number(paid.actual), price);
  assert.equal(Number(paid.due), price);
  const payment = afterStore.session_payments.filter((row) => row.session_id === sessionId);
  assert.equal(payment.length, 1);
  assert.equal(payment[0].method, 'balance');
  assert.equal(Number(payment[0].amount), price);
  assert.equal(afterStore.commission_records.filter((row) => row.session_id === sessionId).length, 1);

  // 玩家余额扣减与流水一致。
  const memberships = await request('/api/me/memberships', { token: player.token });
  const membership = memberships.data.find((row) => row.store_id === 's1');
  assert.equal(Number(membership.balance), 20000 - Number(price));
  const ledger = await request(`/api/me/ledger?store_id=s1`, { token: player.token });
  const consume = ledger.data.find(
    (row) => row.session_id === sessionId && row.type === 'consume',
  );
  assert.ok(consume, '应有场次消费流水');
  assert.equal(Number(consume.delta), -Number(price));
  assert.equal(Number(consume.after_balance), 20000 - Number(price));

  // 已结算场次不能再次结算，余额不能重复扣。
  const repeat = await command('settle', {
    store_id: 's1',
    session_id: sessionId,
    rows: [
      {
        id: participant.id,
        actual: price,
        discount: 0,
        note: '',
        payments: [{ method: 'balance', amount: price }],
      },
    ],
  });
  assert.equal(repeat.status, 400);
  const finalStore = await readStore();
  assert.equal(finalStore.sessions.find((row) => row.id === sessionId).status, 'completed');
  assert.equal(
    finalStore.session_payments.filter((row) => row.session_id === sessionId).length,
    1,
  );
});

test('门店已手动入场的玩家，小程序不能重复报名', async () => {
  const third = await loginWechat('flow-player-3');
  const pick = await db.query(
    `select ss.script_id, ss.price, m.user_id as dm_id
     from public.store_scripts ss
     join public.store_members m on m.store_id = ss.store_id and m.role = 'dm' and m.active and m.user_id = any(ss.dm_ids)
     join public.commission_rules cr on cr.store_id = ss.store_id and cr.dm_id = m.user_id
     where ss.store_id = 's1' and ss.visible order by ss.price limit 1`,
  );
  const unit = Number(pick.rows[0].price);
  const makeSession = async (date, note) => {
    const created = await command('session', {
      store_id: 's1',
      script_id: pick.rows[0].script_id,
      dm_id: pick.rows[0].dm_id,
      date,
      time: '19:00',
      expected: 6,
      price: unit,
      type: 'recruitment',
      status: 'recruiting',
      note,
    });
    assert.equal(created.status, 200, JSON.stringify(created.data));
    const store = await readStore();
    const row = store.sessions.find((item) => item.note === note);
    assert.ok(row, `应创建场次 ${note}`);
    return row;
  };

  // 先通过一次正常报名确认，让该玩家成为本店客户。
  const first = await makeSession('2026-12-21', '建档场次');
  const firstApply = await request(`/api/recruitments/${first.id}/applications`, {
    method: 'POST',
    token: third.token,
    body: { nickname: '已入场玩家', phone: '13900000003' },
  });
  assert.equal(firstApply.status, 200, JSON.stringify(firstApply.data));
  const firstConfirm = await command('confirm_application', { id: firstApply.data.id });
  assert.equal(firstConfirm.status, 200, JSON.stringify(firstConfirm.data));

  // 店长在线下把这名玩家直接加进另一场（例如到店临时拼场）。
  const second = await makeSession('2026-12-22', '手动入场测试拼场');
  const seated = await command('participant', {
    store_id: 's1',
    session_id: second.id,
    user_id: third.user.id,
    due: unit,
    note: '线下到店',
  });
  assert.equal(seated.status, 200, JSON.stringify(seated.data));

  const duplicate = await request(`/api/recruitments/${second.id}/applications`, {
    method: 'POST',
    token: third.token,
    body: { nickname: '已入场玩家', phone: '13900000003' },
  });
  assert.equal(duplicate.status, 409);
  assert.match(duplicate.data.message, /已经在该场次/);
});

test('门店报名接口与后台数据在同一门店边界内', async () => {
  // 第二家门店只有 DM，没有管理员：用该店 DM 验证跨店数据不可见。
  const otherDm = await db.query(
    `select user_id from public.store_members where store_id = 's2' and role = 'dm' and active limit 1`,
  );
  assert.ok(otherDm.rows[0], '种子数据应有第二家门店 DM');
  const login = await request('/api/auth/dev', {
    method: 'POST',
    body: { user_id: otherDm.rows[0].user_id },
  });
  assert.equal(login.status, 200);
  const otherStore = await readStore('dm', 's2', login.data.token);
  assert.equal(otherStore.sessions.some((row) => row.id === sessionId), false);
  assert.equal(
    otherStore.recruitment_applications.some((row) => row.session_id === sessionId),
    false,
  );
});
