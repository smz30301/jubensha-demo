# 剧本杀服务端 v1

面向网页门店后台与微信小程序的独立后端：Node.js + PostgreSQL，复用 `supabase/deploy/01_schema.sql` 的 21 张表、事务化 RPC 与资金约束。

- 业务写操作仍由一个数据库事务完成，余额、支付、提成、作废不会出现半成功。
- 微信登录的 `AppSecret` 只存在于服务端，不进小程序包。
- 网页后台通过 `demo_read` / `demo_command` 复用现有全部业务逻辑，前端只换数据入口。

## 快速开始（本地）

```powershell
cd D:\Codex test\xcx\server
npm install
Copy-Item .env.example .env
# 本地演示可先不填 JWT_SECRET；接入真实数据库前必须填至少 32 位随机值
npm run migrate
npm start
```

默认使用 PGlite 文件库（`server/.pglite/`），无需安装 PostgreSQL，适合本机演示与验收。`.env.example` 默认 `NODE_ENV=development`，只有在 `NODE_ENV=production` 时才会启用生产启动闸门。启动后：

- 健康检查：`GET http://127.0.0.1:8787/api/health`
- 演示账号登录：`POST /api/auth/dev`，body `{"user_id":"a1"}`（仅 `ALLOW_DEV_LOGIN=1`）

本机想免密体验时，在 `server/.env` 把 `ALLOW_DEV_LOGIN` 改为 `1` 并重启；生产环境保持 `0`。

网页后台接入：在项目根目录创建 `.env.local`：

```text
VITE_API_URL=http://127.0.0.1:8787
```

然后 `npm run dev`。登录页会改为账号密码登录；门店账号由 `server/scripts/set-password.js` 设置。

```powershell
$env:STAFF_PASSWORD='至少8位密码'
node scripts/set-password.js a1 boss@example.com
```

## 小程序接口

完整契约见根目录 `API_CONTRACT.md`，均已实现并有集成测试：

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/auth/wechat` | `wx.login` 的 code 换 openid，首次自动建号，签发 7 天 JWT |
| GET | `/api/home?city=` | 城市、拼场、门店、新本 |
| GET | `/api/recruitments?city=` | 拼场列表 |
| GET | `/api/recruitments/:id` | 拼场详情、我的报名、可否报名 |
| POST | `/api/recruitments/:id/applications` | 报名（昵称必填、电话/微信至少一项、满员与重复拦截） |
| GET | `/api/scripts` | 剧本库 |
| GET | `/api/scripts/:id` | 剧本详情与门店报价、收藏状态 |
| POST | `/api/me/favorites` | 收藏切换 |
| GET | `/api/me/memberships` | 我的会员与余额 |
| GET | `/api/me/ledger?store_id=` | 我的余额流水 |
| GET | `/api/me/applications` | 我的报名 |

网页后台另有：

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/auth/password` | 门店员工邮箱密码登录 |
| GET | `/api/auth/me` | 当前用户、角色、可切换门店 |
| POST | `/api/rpc/demo_read` | 现有后台读取接口 |
| POST | `/api/rpc/demo_command` | 现有后台写接口（含 request_id 幂等） |

金额一律为整数分；时间 `YYYY-MM-DD` / `HH:mm`；失败返回 `{ "message": "中文提示" }`。

## 数据库

- 结构：`supabase/deploy/01_schema.sql` + `02_permissions_rls.sql`
- 增量：`database/migrations/*.sql`（可重复执行）
- 演示数据：`database/seed.sql`（由 `tools/seed.js` 生成，`SEED_DEMO=1` 且用户表为空时写入）

`npm run migrate` 会依次补齐结构、权限、增量迁移与演示数据，可重复执行。需要强制写入演示数据时用 `npm run migrate -- --seed`；只建结构用 `--no-seed`。

## 开店与员工

部署后不需要手写 SQL，用 `scripts/provision.js` 完成第一家店的开通：

```powershell
# 商家 + 门店 + 店长账号
$env:STAFF_PASSWORD='至少8位密码'
node scripts/provision.js store --name "XX剧本杀·大学城店" --merchant "XX剧本杀" `
  --city 青岛市 --admin-name 李店长 --email boss@example.com --address "实际地址"

# 添加 DM（需要登录网页后台时提供邮箱和密码）
node scripts/provision.js staff --store <store_id> --name 小王 --role dm --email dm@example.com

# 录入公共剧本
node scripts/provision.js script --name 年轮 --players 5 --duration 4 `
  --type 推理 --difficulty 入门 --publisher 发行方
```

之后店长登录网页后台，把剧本“添加到本店”、设置价格与可开 DM。

重置员工密码：

```powershell
$env:STAFF_PASSWORD='新密码'
node scripts/set-password.js <用户ID> <邮箱>
```

## 生产部署

完整步骤见 [`deploy/DEPLOYMENT.md`](deploy/DEPLOYMENT.md)，包含服务器初始化、PostgreSQL、systemd、Nginx/HTTPS、备份、小程序域名与上线检查。仓库同时提供：

- `deploy/jubensha-api.service`：systemd 单元
- `deploy/nginx.conf.example`：网页 + `/api` 同域反向代理
- `deploy/backup.sh`：每日 `pg_dump`，保留 14 天
- `deploy/smoke.sh`：部署后健康检查与未登录拦截检查

要点：

1. 一台国内云服务器（2C2G 起），PostgreSQL 16 + Node.js 20 以上。
2. 域名完成 ICP 备案，Nginx 配 HTTPS 反代到 `127.0.0.1:8787`。
3. 环境变量使用 `server/.env.example`，必须修改：
   - `NODE_ENV=production`
   - `DATABASE_URL` 指向真实 PostgreSQL
   - `JWT_SECRET` 使用 32 位以上随机值
   - `ALLOW_DEV_LOGIN=0`、`SEED_DEMO=0`、`TRUST_PROXY=1`
   - `WECHAT_APPID` / `WECHAT_SECRET` 填小程序后台的正式值
   - `CORS_ORIGIN` 填网页后台域名
4. `npm ci --omit=dev`（PGlite 是开发依赖，生产不需要）。
5. 用 systemd 守护进程；每日备份并定期做恢复演练。
6. 在小程序后台把 `https://你的域名` 加入 request 合法域名。

生产环境使用危险配置时会直接拒绝启动：缺 `DATABASE_URL`、`JWT_SECRET` 为空/少于 32 位/为示例值或重复字符、`ALLOW_DEV_LOGIN=1`、`SEED_DEMO=1`、`CORS_ORIGIN=*`。只有全部通过校验，进程才会监听端口。

## 安全边界

- 所有业务 SQL 只通过 `demo_read` / `demo_command` 执行，表级 RLS 拒绝直接读写。
- 服务端在事务内设置 `app.user_id`，再由 `app_private.actor()` 反查业务用户，客户端无法自报身份。
- 资金接口支持 `request_id` 幂等：同一编号重发只入账一次，换内容重用会被拒绝。
- 密码与微信登录按访客 IP 限流；Nginx 反代时设 `TRUST_PROXY=1`，并由模板用 `$remote_addr` 覆盖 `X-Forwarded-For`，避免伪造 IP 绕过限流。
- 演示登录在生产环境不仅默认关闭：`loadConfig` 会拒绝 `ALLOW_DEV_LOGIN=1`，且 `/api/auth/dev` 在 `production` 下始终返回 403，两层都拦住。
- 生产模式会拒绝缺数据库地址、弱/占位 JWT、演示数据、通配 CORS 等危险配置；错误日志只记录错误类型与消息，不打印请求体或凭据。
- `deploy/backup.sh` 从 `.env` 读取数据库连接，crontab 与恢复命令不需要重复保存明文密码；备份生成后立即用 `pg_restore --list` 校验可读。

## 验证状态

`npm test`（在 `server/` 下）使用 PGlite 跑真实 PostgreSQL 引擎，36 项全部通过：18 项原有集成测试，加 10 项生产配置闸门测试（缺数据库、弱/占位/低随机 JWT、演示登录、演示数据、通配 CORS、非法端口/有效期、启动函数拒绝、生产模式接口双保险等），加 8 项部署模板一致性检查（环境变量样例、Nginx、systemd、备份、冒烟脚本、新库角色、文档）。

尚未验证：真实云服务器上的 PostgreSQL 16、真实小程序 AppID 的 `code2session`、微信开发者工具与真机。以上需要在部署环境补齐。
