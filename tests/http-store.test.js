import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {normalizeConfig} from '../config.js';

const source = await readFile(new URL('../js/api.js', import.meta.url), 'utf8');
const apiConfig = {API_URL: 'https://api.fictional-store.example.invalid'};
let fixtureId = 0;

function response(status, data) {
  return {status, ok: status >= 200 && status < 300, text: async () => (data === undefined ? '' : JSON.stringify(data))};
}
function memory() {
  const values = new Map();
  return {getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)), removeItem: (key) => values.delete(key), values};
}
async function fixture(t, config = apiConfig) {
  const previous = {sessionStorage: globalThis.sessionStorage};
  const storage = memory();
  globalThis.sessionStorage = storage;
  t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('测试禁止真实网络请求');
  });
  t.after(() => {
    if (previous.sessionStorage === undefined) delete globalThis.sessionStorage;
    else globalThis.sessionStorage = previous.sessionStorage;
  });
  const configImport = "import {config,normalizeConfig} from '../config.js';";
  const storeImport = "import {DemoStore} from './store.js';";
  const configUrl =
    'data:text/javascript;base64,' +
    Buffer.from(`export {normalizeConfig} from '${new URL('../config.js', import.meta.url).href}';export const config=${JSON.stringify(config)};`).toString('base64');
  const isolated =
    source
      .replace(configImport, `import {config,normalizeConfig} from '${configUrl}';`)
      .replace(storeImport, `import {DemoStore} from '${new URL('../js/store.js', import.meta.url).href}';`) +
    `\n//# sourceURL=http-store-test-${++fixtureId}.js\n`;
  const module = await import('data:text/javascript;base64,' + Buffer.from(isolated).toString('base64'));
  return {...module, store: new module.HttpStore(), storage};
}

test('HTTP模式密码登录保存令牌，后续请求携带 Bearer', async (t) => {
  const {store, storage} = await fixture(t);
  const sent = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    sent.push({url, options});
    if (String(url).endsWith('/api/auth/password')) {
      return response(200, {token: 'fictional-jwt', user: {id: 'u1', nickname: '李店长'}});
    }
    return response(200, {current_user_id: 'u1', stores: []});
  });
  const user = await store.login('boss@example.invalid', 'fictional-password');
  assert.equal(user.id, 'u1');
  assert.equal(storage.getItem('script-api-token'), 'fictional-jwt');
  await store.load({role: 'admin', store_id: 's1'});
  assert.equal(sent[1].url, apiConfig.API_URL + '/api/rpc/demo_read');
  assert.equal(sent[1].options.headers.Authorization, 'Bearer fictional-jwt');
  assert.deepEqual(JSON.parse(sent[1].options.body), {p_role: 'admin', p_store: 's1'});
  store.logout();
  assert.equal(storage.values.size, 0);
});

test('HTTP模式写操作转发 action 与 payload', async (t) => {
  const {store} = await fixture(t);
  store.token = 'fictional-jwt';
  let sent;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    sent = {url, options};
    return response(200, {ok: true});
  });
  const payload = {store_id: 's1', user_id: 'p2', amount: 50000, type: 'recharge', note: '充值', payment_method: 'cash'};
  await store.command({role: 'admin', store_id: 's1'}, 'balance', payload);
  assert.equal(sent.url, apiConfig.API_URL + '/api/rpc/demo_command');
  const body = JSON.parse(sent.options.body);
  assert.equal(body.p_action, 'balance');
  assert.match(body.p_payload.request_id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(body.p_payload.amount, 50000);
  assert.equal(body.p_payload.note, '充值');

  await store.command({role: 'admin', store_id: 's1'}, 'customer', {store_id: 's1', user_id: 'p2', is_member: true});
  const ordinary = JSON.parse(sent.options.body);
  assert.equal(ordinary.p_payload.request_id, undefined);
});

test('HTTP模式 401 清除本地令牌并提示重新登录', async (t) => {
  const {store, storage} = await fixture(t);
  store.token = 'fictional-expired';
  storage.setItem('script-api-token', 'fictional-expired');
  t.mock.method(globalThis, 'fetch', async () => response(401, {message: '登录已失效，请重新登录'}));
  await assert.rejects(() => store.load(), /登录已失效/);
  assert.equal(store.token, '');
  assert.equal(storage.getItem('script-api-token'), null);
});

test('HTTP模式可读取当前身份，用于刷新后恢复登录', async (t) => {
  const {store} = await fixture(t);
  store.token = 'fictional-jwt';
  let sent;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    sent = {url, options};
    return response(200, {user: {id: 'u1'}, contexts: [{role: 'admin', store_id: 's1'}]});
  });
  const me = await store.me();
  assert.equal(me.contexts[0].role, 'admin');
  assert.equal(sent.options.method, 'GET');
  assert.equal(sent.options.body, undefined);
  assert.equal(sent.options.headers.Authorization, 'Bearer fictional-jwt');
});

test('HTTP模式批量导入上传原始字节、文件名与门店路径', async (t) => {
  const {store} = await fixture(t);
  store.token = 'fictional-jwt';
  let sent;
  let handler = async () => response(200, {can_commit: true, summary: {total: 1, errors: 0}});
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    sent = {url, options};
    return handler(url, options);
  });
  const file = {name: '剧本 表.xlsx', size: 4, arrayBuffer: async () => new Uint8Array([80, 75, 3, 4]).buffer};
  const result = await store.importFile('s1', 'sessions', file, true, 'settle');
  assert.equal(result.can_commit, true);
  assert.equal(sent.url, apiConfig.API_URL + '/api/stores/s1/import/sessions?dry_run=1&mode=settle');
  assert.equal(sent.options.method, 'POST');
  assert.equal(sent.options.headers['X-File-Name'], encodeURIComponent('剧本 表.xlsx'));
  assert.equal(sent.options.headers['Content-Type'], 'application/octet-stream');
  assert.equal(sent.options.headers.Authorization, 'Bearer fictional-jwt');
  assert.deepEqual([...new Uint8Array(sent.options.body)], [80, 75, 3, 4]);

  handler = async () => response(400, {message: '第 2 行：人数越界'});
  await assert.rejects(() => store.importFile('s1', 'scripts', file, false), /第 2 行：人数越界/);
});

test('HTTP模式模板下载返回二进制，401 清除登录状态', async (t) => {
  const {store} = await fixture(t);
  store.token = 'fictional-jwt';
  let sent;
  let handler = async () => ({ok: true, status: 200, headers: {get: () => 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}, blob: async () => new Blob(['template'])});
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    sent = {url, options};
    return handler(url, options);
  });
  const blob = await store.importTemplate('sessions');
  assert.equal(await blob.text(), 'template');
  assert.equal(sent.url, apiConfig.API_URL + '/api/import/template?kind=sessions');
  assert.equal(sent.options.headers.Authorization, 'Bearer fictional-jwt');

  handler = async () => ({ok: false, status: 401, json: async () => ({message: '登录已失效，请重新登录'})});
  await assert.rejects(() => store.importTemplate('scripts'), /登录已失效/);
  assert.equal(store.token, '');
});

test('API地址校验：生产必须HTTPS且不能与Supabase同时配置', () => {
  assert.equal(normalizeConfig({API_URL: 'https://api.example.invalid/'}).API_URL, 'https://api.example.invalid');
  assert.throws(() => normalizeConfig({API_URL: 'http://api.example.invalid'}, {production: true}), /必须使用HTTPS/);
  assert.throws(() => normalizeConfig({API_URL: 'https://api.example.invalid', SUPABASE_URL: 'https://x.example.invalid', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fictional'}), /不能同时填写/);
});
