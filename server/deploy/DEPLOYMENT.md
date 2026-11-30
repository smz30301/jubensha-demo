# 部署手册（微信小程序 + 网页后台）

目标形态：一台国内云服务器，Nginx 同时提供网页后台和 `/api`，PostgreSQL 存业务数据。微信小程序请求同一个已备案 HTTPS 域名。

- 网页后台：`https://你的域名/`
- 小程序接口：`https://你的域名/api/...`
- 服务端进程：`127.0.0.1:8787`，只由 Nginx 反向代理暴露

> 微信要求小程序请求域名完成 ICP 备案，备案周期通常 1～3 周，建议先启动备案再并行部署。

## 0. 准备清单

| 项目 | 说明 |
| --- | --- |
| 云服务器 | Ubuntu 22.04/24.04，2C2G 起，建议青岛/北京地域 |
| 域名 | 已完成实名，准备做 ICP 备案 |
| 小程序 | AppID、AppSecret、服务类目；小程序后台可配置 request 合法域名 |
| 本地 | Node.js 20+，用于构建网页和小程序导入 |

## 1. 服务器初始化

以 root 登录后执行：

```bash
apt update && apt upgrade -y
apt install -y nginx postgresql postgresql-contrib curl git ufw
curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
apt install -y nodejs
adduser --system --group --home /opt/jubensha jubensha
mkdir -p /opt/jubensha
ufw allow OpenSSH
ufw allow 'Nginx Full'
ufw --force enable
```

确认版本：

```bash
node -v    # v20.x 或更高
psql --version
nginx -v
```

## 2. 建数据库

生成强密码并保存到密码管理器：

```bash
openssl rand -base64 24
sudo -u postgres psql
```

在 psql 中执行（把 `<密码>` 换成刚生成的值）：

```sql
create role jubensha login password '<密码>';
create database jubensha owner jubensha encoding 'UTF8';

-- RLS 授权依赖这两个角色，由管理员预创建；应用账号不授予 CREATEROLE。
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'create role anon nologin';
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'create role authenticated nologin';
  end if;
end $$;
\q
```

`anon` / `authenticated` 只需存在，不需要登录权限。漏建时服务会在建业务表前以 `ROLES_MISSING` 停止，并提示补建命令。

## 3. 部署代码

### 3.1 上传仓库

在本地项目根目录执行（或用 Git 拉取）：

```bash
scp -r "D:\Codex test\xcx\server" root@<服务器IP>:/opt/jubensha/
```

给运行用户权限：

```bash
chown -R jubensha:jubensha /opt/jubensha/server
```

### 3.2 安装服务端依赖

```bash
cd /opt/jubensha/server
sudo -u jubensha npm ci --omit=dev
```

### 3.3 构建网页后台

在本地项目根目录执行，把 API 地址写进构建产物：

```powershell
$env:VITE_API_URL='https://你的域名'
npm ci
npm run build
```

上传 `dist` 到服务器：

```bash
ssh root@<服务器IP> "rm -rf /opt/jubensha/web"
scp -r dist root@<服务器IP>:/opt/jubensha/web
```

`/opt/jubensha/web` 不存在时，scp 会把 `dist` 的内容直接放到该目录。更新网页时重复这两步即可。

### 3.4 生产环境变量

```bash
cd /opt/jubensha/server
cp .env.example .env
nano .env
```

必须修改的值：

```text
DATABASE_URL=postgres://jubensha:<密码>@127.0.0.1:5432/jubensha
SEED_DEMO=0
JWT_SECRET=<至少32位随机字符串>
HOST=127.0.0.1
PORT=8787
ALLOW_DEV_LOGIN=0
TRUST_PROXY=1
WECHAT_APPID=<小程序AppID>
WECHAT_SECRET=<小程序AppSecret>
CORS_ORIGIN=https://你的域名
NODE_ENV=production
```

`JWT_SECRET` 可用 `openssl rand -hex 32` 生成。设置文件权限：

```bash
chown jubensha:jubensha /opt/jubensha/server/.env
chmod 600 /opt/jubensha/server/.env
```

服务端启动时会再次校验。`NODE_ENV=production` 下只要出现缺 `DATABASE_URL`、`JWT_SECRET` 少于 32 位或为示例值/重复字符、`ALLOW_DEV_LOGIN=1`、`SEED_DEMO=1`、`CORS_ORIGIN=*` 中的任意一项，进程会打印 `[启动失败]` 并以非零码退出，不会带病上线。

### 3.5 建表并创建第一家门店

```bash
cd /opt/jubensha/server
sudo -u jubensha node src/migrate.js --no-seed
```

创建商家、门店和店长账号（密码通过环境变量传入）：

```bash
sudo -u jubensha env STAFF_PASSWORD='至少8位密码' node scripts/provision.js store \
  --name "XX剧本杀·大学城店" --merchant "XX剧本杀" --city 青岛市 \
  --admin-name 李店长 --email boss@example.com \
  --address "实际地址" --hours "12:00–24:00" --phone "联系电话"
```

记下输出的 `store_id`、`admin_id`。继续添加 DM 和公共剧本：

```bash
sudo -u jubensha env STAFF_PASSWORD='至少8位密码' node scripts/provision.js staff \
  --store <store_id> --name 小王 --role dm --email dm@example.com

sudo -u jubensha node scripts/provision.js script \
  --name 年轮 --players 5 --duration 4 --type 推理 --difficulty 入门 \
  --publisher 发行方 --intro "剧本简介"
```

之后店长登录网页后台，把剧本“添加到本店”、设置价格和可开 DM。

## 4. 启动服务

```bash
cp /opt/jubensha/server/deploy/jubensha-api.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now jubensha-api
systemctl status jubensha-api --no-pager
```

查看日志：

```bash
journalctl -u jubensha-api -f
```

本机健康检查：

```bash
chmod +x /opt/jubensha/server/deploy/smoke.sh
/opt/jubensha/server/deploy/smoke.sh http://127.0.0.1:8787
```

## 5. Nginx 与 HTTPS

```bash
cp /opt/jubensha/server/deploy/nginx.conf.example /etc/nginx/sites-available/jubensha
ln -s /etc/nginx/sites-available/jubensha /etc/nginx/sites-enabled/jubensha
rm -f /etc/nginx/sites-enabled/default
```

编辑配置，把 `__DOMAIN__` 换成你的域名。先申请证书（需要域名已解析到服务器）：

```bash
apt install -y certbot python3-certbot-nginx
certbot --nginx -d 你的域名
nginx -t && systemctl reload nginx
```

模板会把 `X-Forwarded-For` 覆盖为 `$remote_addr`，配合 `TRUST_PROXY=1` 让登录限流读取真实访客 IP。只有这一层反向代理时不要改成 `$proxy_add_x_forwarded_for`，否则客户端可以伪造 IP 绕过限流。以后在前面再加 CDN 或负载均衡时，需要同时调整这里和服务端的信任范围。

浏览器打开 `https://你的域名/`，应出现登录页。

## 6. 备份

```bash
chmod +x /opt/jubensha/server/deploy/backup.sh
chmod 600 /opt/jubensha/server/.env
mkdir -p /var/backups/jubensha
chown jubensha:jubensha /var/backups/jubensha
touch /var/backups/jubensha/backup.log
chown jubensha:jubensha /var/backups/jubensha/backup.log
```

`backup.sh` 默认从 `/opt/jubensha/server/.env` 读取 `DATABASE_URL`，因此 crontab 里不需要再写数据库密码。每天 3:30 备份，保留 14 天：

```bash
crontab -u jubensha -e
```

加入：

```cron
30 3 * * * BACKUP_DIR=/var/backups/jubensha /opt/jubensha/server/deploy/backup.sh >> /var/backups/jubensha/backup.log 2>&1
```

脚本会在生成后立即用 `pg_restore --list` 校验备份可读，只保留 14 天。需要改保留天数时设置 `BACKUP_RETENTION_DAYS`。

恢复演练建议先恢复到临时库，确认数据完整后再决定是否覆盖生产库。恢复时用交互式密码或 `~/.pgpass`，不要把密码写进命令行：

```bash
sudo -u postgres createdb -O jubensha jubensha_restore_test
pg_restore --clean --if-exists --no-owner -h 127.0.0.1 -U jubensha -d jubensha_restore_test \
  /var/backups/jubensha/jubensha-<时间>.dump
psql -h 127.0.0.1 -U jubensha -d jubensha_restore_test -c 'select count(*) from public.users;'
```

确认无误后删除临时库：

```bash
sudo -u postgres dropdb jubensha_restore_test
```

建议每周把备份目录同步到对象存储或另一台机器。

## 7. 小程序

1. 打开 `miniprogram/config.js`，把 `MOCK` 改为 `false`，`API_BASE` 填 `https://你的域名`。
2. 微信公众平台 → 开发管理 → 开发设置 → 服务器域名：把 `https://你的域名` 加入 **request 合法域名**。
3. 微信开发者工具导入 `miniprogram/`，填写 AppID，关闭“不校验合法域名”后真机预览。
4. 用微信登录 → 首页 → 拼场报名 → 我的，确认数据来自服务器。
5. 小程序后台提交审核，服务类目按实际经营选择。

## 8. 上线检查

- [ ] `https://域名/api/health` 返回 `{"ok":true}`
- [ ] 网页后台用店长账号登录，能看到本店数据
- [ ] 新建玩家、充值、开一场、结算、作废全流程通过
- [ ] 小程序真机微信登录成功，报名后门店后台能看到待确认报名
- [ ] 未登录访问 `/api/me/memberships` 返回 401
- [ ] `POST /api/auth/dev` 返回 403
- [ ] 响应头 `Access-Control-Allow-Origin` 不是 `*`
- [ ] `.env` 中 `NODE_ENV=production`、`ALLOW_DEV_LOGIN=0`、`SEED_DEMO=0`
- [ ] 启动日志没有 `[启动失败]`；如有 `[配置提醒]` 已逐条确认
- [ ] `deploy/smoke.sh https://域名` 全部通过
- [ ] `systemctl status jubensha-api` 为 active，重启服务器后自动恢复
- [ ] 备份文件已生成，且做过一次恢复演练
- [ ] 域名备案完成，小程序 request 合法域名已配置

## 9. 常见问题

**服务起不来**：先看 `journalctl -u jubensha-api -n 100`。常见原因：

- `[启动失败] 生产环境必须设置 DATABASE_URL`：`.env` 没被读到，或漏了这项。
- `[启动失败] ... JWT_SECRET 必须是至少 32 位的随机字符串`：改用 `openssl rand -hex 32` 重新生成。
- `[启动失败] 生产环境的 JWT_SECRET 不能使用示例值、占位值或重复字符`：不要提交示例密钥，重新生成随机值。
- `[启动失败] 生产环境必须关闭 ALLOW_DEV_LOGIN / SEED_DEMO`：把对应值改回 `0`。
- `[启动失败] 生产环境必须把 CORS_ORIGIN 设为网页后台的具体地址`：填 `https://你的域名`。
- `ROLES_MISSING: 数据库角色 anon 不存在`：回到第 2 节，用 `postgres` 管理员补建 `anon` / `authenticated`。
- `.env` 的 `DATABASE_URL` 密码错误，或 PostgreSQL 未启动。

**启动日志有 `[配置提醒]`**：`TRUST_PROXY=0` 会让所有访客共用同一个限流 IP；`WECHAT_APPID/WECHAT_SECRET` 为空会让小程序登录返回 503。按提示补齐后重启。

**网页能开但接口 502**：Nginx 的 `proxy_pass` 端口与 `PORT` 不一致，或服务未启动。

**小程序报“不在合法域名列表”**：公众平台域名未保存成功，或 `API_BASE` 仍指向示例地址。

**小程序报“登录凭证无效”**：`WECHAT_APPID`/`WECHAT_SECRET` 与当前小程序不一致，或 code 被重复使用。

**忘记店长密码**：在服务器执行：

```bash
cd /opt/jubensha/server
sudo -u jubensha env STAFF_PASSWORD='新密码' node scripts/set-password.js <用户ID> <邮箱>
```
