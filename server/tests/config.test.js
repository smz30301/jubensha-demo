import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { loadConfig } from '../src/config.js';
import { startServer } from '../src/start.js';
import { createApp } from '../src/app.js';

const JWT = '9f2c1e7a4b8d6c3f0a5e9d2b7c4f1a8e6b3d0c5f2a9e7d4b1c8f6a3e0d5b2c9f';

function productionEnv(overrides = {}) {
  return {
    NODE_ENV: 'production',
    DATABASE_URL: 'postgres://test-user@127.0.0.1:5432/test-db',
    JWT_SECRET: JWT,
    ALLOW_DEV_LOGIN: '0',
    SEED_DEMO: '0',
    CORS_ORIGIN: 'https://admin.jubensha.example',
    TRUST_PROXY: '1',
    WECHAT_APPID: 'wx-test-only-appid',
    WECHAT_SECRET: 'wechat-test-secret',
    ...overrides,
  };
}

test('生产环境使用完整安全配置时可以加载', () => {
  const config = loadConfig(productionEnv());
  assert.equal(config.production, true);
  assert.equal(config.port, 8787);
  assert.equal(config.corsOrigin, 'https://admin.jubensha.example');
  assert.deepEqual(config.warnings, []);
});

test('生产环境缺 DATABASE_URL 拒绝启动', () => {
  assert.throws(
    () => loadConfig(productionEnv({ DATABASE_URL: '' })),
    /生产环境必须设置 DATABASE_URL/,
  );
});

test('生产环境拒绝空、过短、占位和低随机性 JWT_SECRET', () => {
  for (const secret of ['', 'short-secret', 'dev-insecure-secret-change-me-123456', 'a'.repeat(64)]) {
    assert.throws(
      () => loadConfig(productionEnv({ JWT_SECRET: secret })),
      /JWT_SECRET/,
      `应拒绝 JWT_SECRET=${secret}`,
    );
  }
  assert.throws(
    () => loadConfig(productionEnv({ JWT_SECRET: 'leak-me-1234' })),
    (error) => {
      assert.match(error.message, /JWT_SECRET/);
      assert.doesNotMatch(String(error.message), /leak-me-1234/);
      return true;
    },
  );
});

test('生产环境拒绝 ALLOW_DEV_LOGIN=1 和 SEED_DEMO=1', () => {
  assert.throws(
    () => loadConfig(productionEnv({ ALLOW_DEV_LOGIN: '1' })),
    /ALLOW_DEV_LOGIN/,
  );
  assert.throws(
    () => loadConfig(productionEnv({ SEED_DEMO: '1' })),
    /SEED_DEMO/,
  );
});

test('生产环境拒绝 CORS_ORIGIN=*，但允许具体地址', () => {
  assert.throws(
    () => loadConfig(productionEnv({ CORS_ORIGIN: '*' })),
    /CORS_ORIGIN/,
  );
  assert.throws(
    () => loadConfig(productionEnv({ CORS_ORIGIN: 'admin.example.com' })),
    /CORS_ORIGIN/,
  );
  assert.equal(
    loadConfig(productionEnv({ CORS_ORIGIN: 'https://admin.example.com/' })).corsOrigin,
    'https://admin.example.com',
  );
});

test('生产环境对缺失的代理与微信配置给出提醒而不是泄露密钥', () => {
  const config = loadConfig(
    productionEnv({ TRUST_PROXY: '0', WECHAT_APPID: '', WECHAT_SECRET: '' }),
  );
  assert.equal(config.warnings.length, 2);
  assert.ok(config.warnings.some((item) => item.includes('TRUST_PROXY')));
  assert.ok(config.warnings.some((item) => item.includes('WECHAT_APPID')));
  for (const warning of config.warnings) assert.doesNotMatch(warning, new RegExp(JWT));
});

test('开发环境不填 DATABASE_URL 可以照常启动', () => {
  const config = loadConfig({ NODE_ENV: 'development' });
  assert.equal(config.production, false);
  assert.equal(config.corsOrigin, '*');
  assert.equal(config.databaseUrl, '');
  assert.equal(config.jwtSecret, 'dev-insecure-secret-change-me');
});

test('非法端口与 JWT 有效期拒绝启动', () => {
  assert.throws(() => loadConfig({ PORT: 'abc' }), /PORT/);
  assert.throws(() => loadConfig({ PORT: '70000' }), /PORT/);
  assert.throws(() => loadConfig({ JWT_TTL_SECONDS: '0' }), /JWT_TTL_SECONDS/);
  assert.throws(() => loadConfig({ JWT_TTL_SECONDS: '1.5' }), /JWT_TTL_SECONDS/);
});

test('启动函数在危险生产配置下拒绝，不连接数据库', async () => {
  await assert.rejects(
    () => startServer(productionEnv({ DATABASE_URL: '' })),
    /生产环境必须设置 DATABASE_URL/,
  );
  await assert.rejects(
    () => startServer(productionEnv({ ALLOW_DEV_LOGIN: '1' })),
    /ALLOW_DEV_LOGIN/,
  );
});

test('生产模式即使误开 ALLOW_DEV_LOGIN，演示登录接口仍返回 403', async () => {
  const config = {
    production: true,
    allowDevLogin: true,
    jwtSecret: JWT,
    jwtTtlSeconds: 3600,
    corsOrigin: 'https://admin.example.com',
    trustProxy: false,
    wechatAppId: '',
    wechatSecret: '',
    code2sessionUrl: '',
  };
  const db = {
    async query() {
      throw new Error('危险配置下不应访问数据库');
    },
  };
  const server = http.createServer(createApp({ db, config }));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const response = await fetch(`${base}/api/auth/dev`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ user_id: 'a1' }),
    });
    assert.equal(response.status, 403);
    assert.equal(response.headers.get('access-control-allow-origin'), 'https://admin.example.com');
    assert.equal(response.headers.get('vary'), 'Origin');

    const options = await fetch(`${base}/api/auth/dev`, { method: 'OPTIONS' });
    assert.equal(options.status, 204);
    assert.equal(options.headers.get('access-control-allow-origin'), 'https://admin.example.com');

    const missing = await fetch(`${base}/api/does-not-exist`);
    assert.equal(missing.status, 404);
    assert.equal(missing.headers.get('x-content-type-options'), 'nosniff');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
