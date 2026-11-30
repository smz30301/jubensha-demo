import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const file = (name) => readFile(new URL(`../deploy/${name}`, import.meta.url), 'utf8');
const envExample = readFile(new URL('../.env.example', import.meta.url), 'utf8');
const readme = readFile(new URL('../README.md', import.meta.url), 'utf8');

test('环境变量样例包含生产闸门所需项，且本地默认值安全', async () => {
  const text = await envExample;
  assert.match(text, /^NODE_ENV=development$/m);
  assert.match(text, /^JWT_SECRET=$/m);
  assert.match(text, /^ALLOW_DEV_LOGIN=0$/m);
  assert.match(text, /^SEED_DEMO=1$/m);
  assert.match(text, /^CORS_ORIGIN=\*$/m);
  assert.match(text, /生产必须/);
});

test('部署手册写明了生产变量、启动闸门与真实 IP 配置', async () => {
  const text = await file('DEPLOYMENT.md');
  assert.match(text, /NODE_ENV=production/);
  assert.match(text, /TRUST_PROXY=1/);
  assert.match(text, /CORS_ORIGIN=https:\/\//);
  assert.match(text, /ALLOW_DEV_LOGIN=0/);
  assert.match(text, /SEED_DEMO=0/);
  assert.match(text, /拒绝启动|启动失败/);
  assert.match(text, /X-Forwarded-For/);
});

test('Nginx 模板覆盖客户端 X-Forwarded-For，并启用 TLS 与 HSTS', async () => {
  const text = await file('nginx.conf.example');
  assert.match(text, /proxy_set_header X-Forwarded-For \$remote_addr;/);
  assert.doesNotMatch(text, /\$proxy_add_x_forwarded_for/);
  assert.match(text, /ssl_protocols TLSv1\.2 TLSv1\.3;/);
  assert.match(text, /Strict-Transport-Security/);
  assert.match(text, /server_tokens off;/);
  assert.match(text, /location \/api\//);
  assert.match(text, /proxy_pass http:\/\/127\.0\.0\.1:8787;/);
});

test('systemd 单元以非 root 运行并带基础加固', async () => {
  const text = await file('jubensha-api.service');
  assert.match(text, /^User=jubensha$/m);
  assert.match(text, /^EnvironmentFile=\/opt\/jubensha\/server\/\.env$/m);
  assert.match(text, /^NoNewPrivileges=true$/m);
  assert.match(text, /^ProtectSystem=full$/m);
  assert.match(text, /^UMask=0077$/m);
});

test('备份脚本从 .env 读取凭据、校验备份并支持保留天数', async () => {
  const text = await file('backup.sh');
  assert.match(text, /set -euo pipefail/);
  assert.match(text, /umask 077/);
  assert.match(text, /\. "\$ENV_FILE"/);
  assert.match(text, /pg_restore --list "\$TARGET"/);
  assert.match(text, /BACKUP_RETENTION_DAYS/);
  assert.doesNotMatch(text, /postgres:\/\//);
});

test('生产冒烟脚本会检查演示登录关闭与 CORS 非通配', async () => {
  const text = await file('smoke.sh');
  assert.match(text, /\/api\/auth\/dev/);
  assert.match(text, /"403"/);
  assert.match(text, /access-control-allow-origin/);
  assert.match(text, /CORS/);
});

test('部署手册为新库预创建 RLS 角色，避免应用账号需要 CREATEROLE', async () => {
  const text = await file('DEPLOYMENT.md');
  assert.match(text, /create role anon nologin/);
  assert.match(text, /create role authenticated nologin/);
  assert.match(text, /ROLES_MISSING/);
  const schema = await readFile(new URL('../src/schema.js', import.meta.url), 'utf8');
  assert.match(schema, /ROLES_MISSING/);
  assert.match(schema, /rolcreaterole/);
});

test('服务端说明与部署文档描述了同一套生产闸门', async () => {
  const [readmeText, deployment] = await Promise.all([readme, file('DEPLOYMENT.md')]);
  for (const text of [readmeText, deployment]) {
    assert.match(text, /DATABASE_URL/);
    assert.match(text, /32 位/);
    assert.match(text, /ALLOW_DEV_LOGIN/);
  }
});
