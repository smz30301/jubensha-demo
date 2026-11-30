import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { openDatabase } from '../src/db.js';
import { prepareDatabase } from '../src/schema.js';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';

// 单店版验收：同一城市有两家店（s1 大学城店、s2 市南店）时，
// 场次、剧本报价、榜单、评论都不能串店。数据全部来自真实接口和数据库查询。

const config = loadConfig({
  NODE_ENV: 'test',
  JWT_SECRET: 'test-secret-for-store-scope',
  ALLOW_DEV_LOGIN: '1',
  WECHAT_APPID: 'wx-test-appid',
  WECHAT_SECRET: 'wx-test-secret',
});

const wechatFetch = async (url) => {
  const code = new URL(url).searchParams.get('js_code');
  return new Response(JSON.stringify({ openid: `openid-${code}`, session_key: 'k' }), {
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

test('公开聚合接口必须带门店参数，不再接受仅按城市取数', async () => {
  for (const path of ['/api/home?city=青岛市', '/api/recruitments?city=青岛市', '/api/scripts?city=青岛市', '/api/leaderboard?city=青岛市', '/api/comments?city=青岛市', '/api/activities?city=青岛市']) {
    const result = await request(path);
    assert.equal(result.status, 400, path);
    assert.match(result.data.message, /门店参数/);
  }
});

test('同城两店：首页、拼场、剧本库只返回目标门店', async () => {
  const home = await request('/api/home?store_id=s1');
  assert.equal(home.status, 200);
  assert.equal(home.data.store.id, 's1');
  assert.equal(home.data.stores.length, 1);
  assert.ok(home.data.recruitments.length >= 1);
  assert.ok(home.data.recruitments.every((row) => row.store_id === 's1'));
  assert.ok(home.data.new_scripts.every((row) => row.store_id === 's1'));
  assert.ok(home.data.new_scripts.every((row) => row.price === 12800));

  const other = await request('/api/home?store_id=s2');
  assert.equal(other.status, 200);
  assert.equal(other.data.store.id, 's2');
  assert.ok(other.data.recruitments.every((row) => row.store_id === 's2'));
  assert.ok(other.data.new_scripts.every((row) => row.store_id === 's2'));
  assert.ok(other.data.new_scripts.every((row) => row.price === 13800));

  const ownList = await request('/api/recruitments?store_id=s1');
  assert.ok(ownList.data.every((row) => row.store_id === 's1'));
  assert.ok(!ownList.data.some((row) => row.id === 'g2'), 's2 的拼场不能出现在 s1');
  const otherList = await request('/api/recruitments?store_id=s2');
  assert.ok(otherList.data.some((row) => row.id === 'g2'));
  assert.ok(otherList.data.every((row) => row.store_id === 's2'));

  const ownScripts = await request('/api/scripts?store_id=s1');
  assert.ok(ownScripts.data.every((row) => row.store_id === 's1' && row.price === 12800));
  const otherScripts = await request('/api/scripts?store_id=s2');
  assert.ok(otherScripts.data.every((row) => row.store_id === 's2' && row.price === 13800));

  const ownDetail = await request('/api/scripts/b1?store_id=s1');
  assert.equal(ownDetail.status, 200);
  assert.equal(ownDetail.data.offers.length, 1);
  assert.equal(ownDetail.data.offers[0].store_id, 's1');
  assert.equal(ownDetail.data.price, 12800);
  assert.ok(Array.isArray(ownDetail.data.tags) && ownDetail.data.tags.length > 0);

  const otherDetail = await request('/api/scripts/b1?store_id=s2');
  assert.equal(otherDetail.data.offers.length, 1);
  assert.equal(otherDetail.data.offers[0].store_id, 's2');
  assert.equal(otherDetail.data.price, 13800);
});

test('场次详情与报名校验门店归属，跨店请求不泄露也不落库', async () => {
  const crossDetail = await request('/api/recruitments/g2?store_id=s1');
  assert.equal(crossDetail.status, 404);
  const ownDetail = await request('/api/recruitments/g2?store_id=s2');
  assert.equal(ownDetail.status, 200);
  assert.equal(ownDetail.data.store_id, 's2');

  const before = await db.query("select count(*)::int as n from public.recruitment_applications where session_id = 'g2'");
  const player = await loginWechat('scope-player');
  const crossed = await request('/api/recruitments/g2/applications?store_id=s1', {
    method: 'POST',
    token: player.token,
    body: { nickname: '跨店测试', phone: '13900000000' },
  });
  assert.equal(crossed.status, 404);
  const after = await db.query("select count(*)::int as n from public.recruitment_applications where session_id = 'g2'");
  assert.equal(after.rows[0].n, before.rows[0].n, '跨店报名不能写入数据库');

  const accepted = await request('/api/recruitments/g2/applications?store_id=s2', {
    method: 'POST',
    token: player.token,
    body: { nickname: '跨店测试', phone: '13900000000' },
  });
  assert.equal(accepted.status, 200, JSON.stringify(accepted.data));
});

test('榜单只统计本店已完成场次，同一剧本玩两次计两场', async () => {
  const direct = await db.query(
    `select p.user_id, count(*)::int as played
     from public.session_participants p
     join public.sessions s on s.id = p.session_id
     where s.store_id = 's1' and s.status = 'completed'
     group by p.user_id order by played desc`,
  );
  const expected = new Map(direct.rows.map((row) => [row.user_id, row.played]));

  const result = await request('/api/leaderboard?store_id=s1');
  assert.equal(result.status, 200);
  assert.ok(result.data.length >= 1);
  for (const row of result.data) assert.equal(row.played, expected.get(row.user_id));
  for (let i = 1; i < result.data.length; i += 1) {
    assert.ok(result.data[i - 1].played >= result.data[i].played, '榜单按已玩场次降序');
  }
  assert.equal(result.data[0].rank, 1);

  const duplicate = await db.query(
    `select p.user_id, s.script_id, count(*)::int as n
     from public.session_participants p
     join public.sessions s on s.id = p.session_id
     where s.store_id = 's1' and s.status = 'completed'
     group by p.user_id, s.script_id
     having count(*) > 1
     order by n desc limit 1`,
  );
  assert.ok(duplicate.rows[0], '种子数据应有同一玩家重复参与同一剧本的记录');
  const dup = duplicate.rows[0];
  const twice = await db.query(
    `select count(*)::int as n
     from public.session_participants p
     join public.sessions s on s.id = p.session_id
     where s.store_id = 's1' and s.status = 'completed'
       and p.user_id = $1 and s.script_id = $2`,
    [dup.user_id, dup.script_id],
  );
  assert.equal(twice.rows[0].n, dup.n, '同一剧本的多次已完成场次应分别计数');
  const repeated = result.data.find((row) => row.user_id === dup.user_id);
  assert.ok(repeated, '重复参与的玩家应出现在本店榜单');
  assert.equal(repeated.played, expected.get(dup.user_id));
  assert.ok(repeated.played >= dup.n);

  // s2 没有已完成场次，榜单必须为空，不能借用 s1 的成绩。
  const other = await request('/api/leaderboard?store_id=s2');
  assert.equal(other.status, 200);
  assert.deepEqual(other.data, []);
});

test('评论只读：只返回本店未隐藏帖子的评论', async () => {
  const own = await request('/api/comments?store_id=s1');
  assert.equal(own.status, 200);
  assert.ok(own.data.length >= 3);
  for (const row of own.data) {
    assert.ok(row.body.includes('虚构'));
    assert.ok(row.post_title);
    assert.equal(typeof row.official, 'boolean');
  }

  await db.query(
    `insert into public.posts (id, user_id, store_id, type, title, body, hidden)
     values ('scope-hidden-post', 'p1', 's1', '剧本讨论', '隐藏帖子', '不应展示的测试内容', true)`,
  );
  await db.query(
    `insert into public.comments (id, post_id, user_id, body)
     values ('scope-hidden-comment', 'scope-hidden-post', 'p2', '隐藏帖子下的评论')`,
  );
  const filtered = await request('/api/comments?store_id=s1');
  assert.ok(!filtered.data.some((row) => row.id === 'scope-hidden-comment'));

  const other = await request('/api/comments?store_id=s2');
  assert.equal(other.status, 200);
  assert.deepEqual(other.data, []);
});

test('活动只返回目标门店已发布内容', async () => {
  const own = await request('/api/activities?store_id=s1');
  assert.equal(own.status, 200);
  assert.ok(own.data.length >= 4);
  assert.ok(own.data.every((row) => row.store_id === 's1'));
  assert.ok(own.data.some((row) => row.title.includes('新本首发')));
  assert.ok(own.data.some((row) => row.id === 'e4'));

  const other = await request('/api/activities?store_id=s2');
  assert.equal(other.status, 200);
  assert.ok(other.data.length >= 1);
  assert.ok(other.data.every((row) => row.store_id === 's2'));
  assert.ok(!other.data.some((row) => row.id === 'e1'));

  await db.query("update public.store_activities set published = false where id = 'e4'");
  const filtered = await request('/api/activities?store_id=s1');
  assert.ok(!filtered.data.some((row) => row.id === 'e4'), '未发布活动不应展示');
});

test('会员与报名记录可按门店收口', async () => {
  const player = await request('/api/auth/dev', { method: 'POST', body: { user_id: 'p1' } });
  assert.equal(player.status, 200);
  const scoped = await request('/api/me/memberships?store_id=s2', { token: player.data.token });
  assert.equal(scoped.status, 200);
  assert.ok(scoped.data.length >= 1);
  assert.ok(scoped.data.every((row) => row.store_id === 's2'));

  const all = await request('/api/me/memberships', { token: player.data.token });
  assert.ok(all.data.length > scoped.data.length, '不传门店时保留原有全部记录行为');

  const applications = await request('/api/me/applications?store_id=s2', { token: player.data.token });
  assert.equal(applications.status, 200);
  assert.ok(applications.data.every((row) => row.store_name === '半世推理社·市南店'));
});
