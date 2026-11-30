import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openDatabase } from '../src/db.js';
import { prepareDatabase } from '../src/schema.js';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';

const miniRoot = fileURLToPath(new URL('../../miniprogram/', import.meta.url));

const config = loadConfig({
  NODE_ENV: 'test',
  JWT_SECRET: 'test-secret-for-miniprogram-contract',
  ALLOW_DEV_LOGIN: '0',
  WECHAT_APPID: 'wx-mini-appid',
  WECHAT_SECRET: 'wx-mini-secret',
});

const wechatFetch = async (url) => {
  const code = new URL(url).searchParams.get('js_code');
  return new Response(JSON.stringify({ openid: `openid-${code}`, session_key: 'k' }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
};

function loadMiniProgram(apiBase, storage, events) {
  const cache = new Map();
  const configFile = path.resolve(miniRoot, 'config.js');
  const override = { MOCK: false, API_BASE: apiBase, TIMEOUT: 5000, STORE_ID: 's1' };
  const loaded = {};

  globalThis.wx = {
    getStorageSync: (key) => storage.get(key) ?? '',
    setStorageSync: (key, value) => storage.set(key, value),
    removeStorageSync: (key) => storage.delete(key),
    login: ({ success }) => success({ code: 'mini-contract' }),
    reLaunch: (options) => events.push({ type: 'reLaunch', url: options.url }),
    request: ({ url, method = 'GET', data, header, success, fail }) => {
      const options = { method, headers: header };
      const body = method === 'GET' || method === 'HEAD' ? undefined : JSON.stringify(data ?? {});
      if (body) options.body = body;
      fetch(url, options)
        .then(async (response) => {
          const raw = await response.text();
          let parsed = raw;
          try {
            parsed = raw ? JSON.parse(raw) : null;
          } catch {
            // Keep the raw body for the error message.
          }
          success({ statusCode: response.status, data: parsed });
        })
        .catch(() => fail({ errMsg: 'request:fail' }));
    },
  };

  function load(file) {
    const full = path.resolve(file);
    if (full === configFile) return override;
    if (loaded[full]) return loaded[full].exports;
    const module = { exports: {} };
    loaded[full] = module;
    const code = readFileSync(full, 'utf8');
    const localRequire = (specifier) => {
      if (!specifier.startsWith('.')) throw new Error(`Unexpected mini program dependency: ${specifier}`);
      let target = path.resolve(path.dirname(full), specifier);
      if (!target.endsWith('.js')) target += '.js';
      return load(target);
    };
    new Function('require', 'module', 'exports', '__filename', '__dirname', code)(
      localRequire,
      module,
      module.exports,
      full,
      path.dirname(full),
    );
    return module.exports;
  }

  return {...load(path.join(miniRoot, 'services/api.js')), load};
}

let db;
let server;
let base;
let storage;
let events;
let mini;

before(async () => {
  db = await openDatabase(config, { inMemory: true });
  await prepareDatabase(db, { seedDemo: true });
  server = http.createServer(createApp({ db, config, fetchImpl: wechatFetch }));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  storage = new Map();
  events = [];
  mini = loadMiniProgram(base, storage, events);
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await db.close();
});

test('小程序远程模式：微信登录换取 token 并写入本地会话', async () => {
  assert.equal(mini.api.currentSession(), null);
  const session = await mini.api.login();
  assert.equal(session.user.nickname, '微信玩家');
  assert.ok(session.token.length > 20);
  assert.equal(mini.api.currentSession().token, session.token);
  assert.equal(storage.has(mini.SESSION_KEY), true);
});

test('小程序远程模式：首页、拼场、详情字段与页面渲染一致', async () => {
  const home = await mini.api.home();
  assert.equal(home.store.id, 's1');
  assert.equal(home.stores.length, 1);
  assert.ok(home.recruitments.length >= 1);
  assert.ok(home.leaderboard.length >= 1);
  assert.ok(Array.isArray(home.comments));
  assert.ok(home.dms.length >= 1);
  const row = home.recruitments[0];
  for (const key of ['id', 'script_name', 'store_name', 'city', 'date', 'time', 'joined', 'expected', 'price', 'cover', 'status']) {
    assert.ok(key in row, `首页缺少字段 ${key}`);
  }
  assert.equal(typeof row.joined, 'number');

  const list = await mini.api.recruitments();
  assert.equal(list.length, home.recruitments.length);

  const detail = await mini.api.session(row.id);
  assert.equal(detail.my_application, null);
  assert.equal(detail.can_apply, true);
  assert.equal(detail.left, undefined, 'left 应由小程序 present 层计算');

  const present = mini.load(path.join(miniRoot, 'utils/present.js'));
  const rendered = present.session(detail);
  assert.equal(rendered.left, detail.expected - detail.joined);
  assert.ok(rendered.date_label);
  assert.ok(rendered.price_label);
});

test('小程序远程模式：报名、重复报名拦截、我的报名可见', async () => {
  const list = await mini.api.recruitments();
  const target = list.find((row) => row.joined < row.expected);
  assert.ok(target);
  const result = await mini.api.apply(target.id, {
    nickname: '小程序玩家',
    phone: '13900000000',
    note: '契约测试',
  });
  assert.equal(result.ok, true);

  const detail = await mini.api.session(target.id);
  assert.equal(detail.my_application.status, 'pending');
  assert.equal(detail.can_apply, false);

  await assert.rejects(
    () => mini.api.apply(target.id, { nickname: '小程序玩家', wechat: 'wx-test' }),
    /已经报名/,
  );

  const applications = await mini.api.applications();
  assert.ok(applications.some((row) => row.session_id === target.id && row.script_name));
});

test('小程序远程模式：剧本库、收藏切换、会员与流水', async () => {
  const scripts = await mini.api.scripts();
  assert.ok(scripts.length >= 10);
  const detail = await mini.api.script(scripts[0].id);
  assert.ok(detail.offers.length >= 1);
  assert.equal(detail.favorite, false);

  const on = await mini.api.toggleFavorite(scripts[0].id);
  assert.equal(on.favorite, true);
  const afterOn = await mini.api.script(scripts[0].id);
  assert.equal(afterOn.favorite, true);
  const off = await mini.api.toggleFavorite(scripts[0].id);
  assert.equal(off.favorite, false);

  const memberships = await mini.api.memberships();
  assert.deepEqual(memberships, []);
  const ledger = await mini.api.ledger('s1');
  assert.deepEqual(ledger, []);
});

test('小程序远程模式：401 清除会话并回到登录页', async () => {
  storage.set(mini.SESSION_KEY, { token: 'forged-token', user: { id: 'x' } });
  await assert.rejects(() => mini.api.memberships(), /登录已失效/);
  assert.equal(storage.has(mini.SESSION_KEY), false);
  assert.ok(events.some((event) => event.type === 'reLaunch' && event.url === '/pages/login/login'));
});
