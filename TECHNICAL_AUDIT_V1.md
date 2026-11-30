# 剧本杀管理平台 V1.0 技术审查报告

审查对象：`D:\Codex test\xcx`（仓库 `https://github.com/smz30301/jubensha-demo`，线上 `https://smz30301.github.io/jubensha-demo/`）
审查日期：本轮会话当日
审查方式：全量读码 + 仓库/Git 状态核查 + 线上产物抓取比对 + 本地测试执行 + 实证探测（只读，未改任何业务代码）
审查结论性质：**只做审查，未修改业务代码、未建库、未装依赖、未动 Git、未创建任何云端项目**

---

## 0. 结论先行（一句话版）

> 现在公网能打开的这个网站，**是一个非常完整的「单机演示程序」**：界面、结算规则、提成算法、审计日志都写了，逻辑质量不差；但它**没有任何后端**，数据存在访问者自己手机的浏览器里，四个身份是写死在代码里的假身份，**所以任何人打开浏览器控制台都能给自己加钱**。数据库脚本（21 张表 + 事务化 RPC）写得相当认真，但**一次都没有在真实数据库上跑过**。下一阶段的关键不是"继续加功能"，而是**先定后端、先接一条真实数据链路**。

---

## 1. 当前项目真实技术架构

### 1.1 架构事实

| 项目 | 实际内容 | 证据 |
| --- | --- | --- |
| 应用类型 | 纯静态单页应用（SPA），**无任何服务端代码** | 全仓库可执行代码只有 `js/*.js`、`config.js`、`tools/*.js`；`tools/server.js` 已退役，只打印提示后退出 |
| 框架 | **无框架**（无 React/Vue/Svelte） | `package.json:14` 只有一个依赖 `vite` |
| 语言 | 原生 ES Modules | `index.html:2` `<script type="module" src="js/app.js">` |
| 构建 | Vite 8.3.2 | `package.json:14`；构建产物 3 个文件（见 1.3） |
| 视图 | 模板字符串 + `innerHTML` 全量重绘 | `js/app.js:32-33`、`js/pages.js:14-71` |
| 交互 | 单一全局事件委托（`data-action`） | `js/app.js:126` |
| 路由 | **无 URL 路由**，页面靠内存变量 `page` 切换 | `js/app.js:8` `page='dashboard'` |
| 状态 | 内存变量 `c`（身份）、`db`（整库）、`filters` | `js/app.js:8` |
| 代码规模 | 8 个业务 JS 模块，约 75 KB 源码；3 个 CSS | 见附录 A |
| 部署 | GitHub Actions → GitHub Pages | `.github/workflows/deploy-pages.yml` |

### 1.2 模块职责

```
index.html           容器骨架（#app / #modal / #toast / #pending）
config.js            读 VITE_SUPABASE_* 环境变量并强校验（只接受 sb_publishable_ 前缀）
js/api.js            双实现：CloudStore(Supabase REST) | DemoStore(本地)
js/store.js          DemoStore：localStorage 整库读写
js/domain.js         业务内核：apply()（28 种写操作）/ visible()（可见性投影）/ 权限判定
js/finance.js        财务与工资计算（前端纯函数）
js/auth.js           4 个写死的演示身份
js/demo-data.js      演示数据生成器（3 门店 / 20 玩家 / 6 DM / 26 场次）
js/pages.js          页面模板
js/app.js            登录、路由、表单、弹窗、事件分发
js/ui.js / js/utils.js  组件与工具（金额以"分"为整数）
```

### 1.3 线上产物实况（本次实测）

- 线上首页 `https://smz30301.github.io/jubensha-demo/` → **HTTP 200**
- 线上 index.html 引用 `/jubensha-demo/assets/index-DCXiB9eX.js`（**71,145 字节**）+ `index-C8_M9cwC.css`
- 本地 `dist/assets/index-C2Ks4grH.js`（80,648 字节）
- 两者哈希不同 → **线上是 Actions 重新构建的独立产物**，不是本地 dist 上传（`dist/` 已被 `.gitignore:2` 忽略）

---

## 2. 当前数据存储模式（含实证）

### 2.1 双模式开关

`js/api.js:3`

```js
export const cloud=Boolean(config.SUPABASE_URL?.trim()||config.SUPABASE_PUBLISHABLE_KEY?.trim()||config.SUPABASE_ANON_KEY?.trim());
```

`js/api.js:50`

```js
export const api=cloud?new CloudStore():new DemoStore();
```

即：**只要两个环境变量都为空 → 走 localStorage；有一项缺失 → 报错不回退**。

### 2.2 线上跑的是哪一个？（本次抓取线上 JS 实测）

对 `https://smz30301.github.io/jubensha-demo/assets/index-DCXiB9eX.js` 做静态检索：

| 检索项 | 结果 |
| --- | --- |
| `https://` 出现次数 | **0** |
| `supabase.co` 出现次数 | **0** |
| `SUPABASE_URL:` 字面量 | `SUPABASE_URL:''`（空串） |
| `SUPABASE_PUBLISHABLE_KEY:` 字面量 | `SUPABASE_PUBLISHABLE_KEY:''`（空串） |
| `script-store-demo-v1`（DemoStore 的 key） | 存在 |

**结论：线上 100% 运行在 localStorage 本地演示模式（`cloud=false`）。**
原因链：`deploy-pages.yml:49-50` 从 GitHub Actions Variables 读取两项配置；仓库 Variables 为空（`README.md:454` 亦自述"当前没有 Supabase 项目，保持两项 Actions Variables 为空"）。

### 2.3 逐条回答第二节的 7 个问题

| # | 问题 | 结论 | 证据 |
| --- | --- | --- | --- |
| 1 | 当前网页实际从哪里读取数据？ | **浏览器 localStorage**，key = `script-store-demo-v1`，整库一个 JSON 字符串 | `js/store.js:3,6-7` |
| 2 | 新增数据保存在哪里？ | 同一 localStorage 记录；每次写操作先深拷贝整库，改完整体回写 | `js/store.js:9`、`js/domain.js:15-46` |
| 3 | 刷新网页后数据是否保留？ | **保留**（同一浏览器同一 origin）。另：身份也缓存在 sessionStorage，刷新后仍停在原页面 | `js/store.js:5`、`js/app.js:9,136-138` |
| 4 | 不同浏览器之间能否共享？ | **不会共享**。每个浏览器有独立 localStorage | 存储层无任何网络调用（DemoStore 无 fetch） |
| 5 | 不同手机之间能否共享？ | **不会共享**。同上 | 同上；`js/app.js:24` 界面自述"数据仅存于本设备浏览器" |
| 6 | 当前是否存在真正的用户认证？ | **不存在**。演示模式点身份卡片即进入，无密码、无令牌、无会话校验 | `js/app.js:24`（4 张身份卡片）→ `js/app.js:27` `enter()` 直接构造身份 |
| 7 | 玩家/DM/管理员身份是否只是前端模拟切换？ | **是纯前端模拟**。身份对象由前端任意构造，业务层只按传入的 `role/user_id/store_id` 判定 | `js/auth.js:1-2`、`js/domain.js:5` |

### 2.4 各类存储的使用清单（无遗漏）

| 介质 | 是否使用 | 用途与位置 |
| --- | --- | --- |
| localStorage | **是（当前线上唯一数据源）** | `js/store.js:3,5,7` 整库 |
| sessionStorage | 是 | ① 演示身份缓存 `script-store-identity-v1`（`js/app.js:9,22,136`）；② 云模式登录会话 `script-auth-session`（`js/api.js:6,18,48`） |
| IndexedDB | 否 | 全仓库无引用（实测检索） |
| Supabase | 代码已写，**从未运行** | `js/api.js:4-49`；无 `.env.local`、无项目、无构建变量 |
| 其他数据库连接 | 否 | 无 `pg`/`mysql`/`mongodb` 等依赖（`package.json` 仅 vite） |
| Mock 数据 | **是（当前线上真实数据源）** | `js/demo-data.js`（代码生成，非 JSON 文件） |
| 静态 JSON 数据 | 否 | 仓库无数据 JSON；`_artifacts/*.json` 是审查日志，已被 `.gitignore:4` 忽略 |

---

## 3. 当前用户身份认证情况

| 项目 | 演示模式（=当前线上） | 云模式（=代码存在但未运行） |
| --- | --- | --- |
| 账号来源 | 硬编码 4 个：`p1/d1/a1/root` | Supabase Auth 邮箱密码 |
| 凭据校验 | **无** | `/auth/v1/token?grant_type=password`（`js/api.js:45`） |
| 令牌 | 无 | access/refresh token 存 sessionStorage（`js/api.js:18`），401 刷新一次（`js/api.js:36`） |
| 身份可信度 | 完全不可信（前端自报） | 服务端 `app_private.actor()` 用 `auth.uid()` 反查业务用户（`schema.sql:47`） |
| 角色来源 | `js/auth.js:1` 常量 | `store_members` + `users.is_platform`（`schema.sql:13,48-49`） |
| 手机号/微信登录 | 无 | 无（只有邮箱密码） |
| 注册/找回密码 | 无 | 无（须在 Supabase 后台手工建号，`README.md:171-199`） |

**关键事实**：`js/auth.js:3-7` 的 `cloudIdentity()`（"只能选择数据库授予的身份"）**在运行时从未被调用**——`js/app.js:2` 只导入了 `roles,demoIdentity`。云端身份合法性实际由 RPC 内的 `check_role` 保证（`schema.sql:51-54`），这个函数只被测试使用（`tests/api.test.js:101-107`）。

---

## 4. 数据库文件完整性

| 检查项 | 结论 | 证据 |
| --- | --- | --- |
| `database/schema.sql` | **存在**，249 行 / 43 KB，含 21 张表、14 个索引、约 10 个函数、6 条 RLS 策略 | 见 4.1 |
| `database/seed.sql` | **存在**，20 行 / 85 KB，由 `tools/seed.js` 从 `js/demo-data.js` 生成 | `tools/seed.js:2,11-12` |
| seed 与演示数据一致性 | **有自动校验**（`node tools/seed.js --check`），本次未执行写入，只读核对通过的历史记录 | `tools/seed.js:5-7,14` |
| Supabase 客户端初始化 | **手写 REST 调用，未用 supabase-js SDK** | `js/api.js:29-47` |
| `.env.local` | **不存在**（仓库只有空值模板 `.env.example`） | 实测目录扫描 |
| `migrations/` | **不存在**。`schema.sql` 不是可重复执行的迁移文件（无 `IF NOT EXISTS`、无版本表） | `schema.sql:5-31`；`README.md:148` 亦自认 |
| RPC 函数 | **2 个**：`demo_read(text,text)` 读、`demo_command(text,text,text,jsonb)` 写（28 个动作分支） | `schema.sql:79,111` |
| RLS Policies | **6 条**（`catalog_read`/`stores_read`/`own_membership_read`/`own_ledger_read`/`commission_read`/`commission_rule_read`） | `schema.sql:72-77` |
| 是否被执行过 | **从未**。仓库无 psql/supabase CLI 配置、无 `supabase/` 目录、无执行日志 | 全仓库检索；`README.md:234` 自述"不表示当前项目已在真实 Supabase 上执行过" |
| 本地测试对 schema 的覆盖 | **0 覆盖**。45 个测试全部针对 `js/domain.js` 与 `js/api.js`（fetch 全部 mock） | `tests/*.test.js`；本次实跑 45/45 通过 |

### 4.1 schema.sql 结构总览

21 张表：`users, merchants, stores, store_members, store_customers, scripts, store_scripts, sessions, session_participants, session_payments, recruitment_applications, balance_transactions, commission_rules, commission_records, wage_adjustments, audit_logs, posts, comments, favorites, likes, reports`。

值得肯定的设计（不是空话，有硬约束支撑）：

- 金额全部 `bigint` 存"分"，并有范围 CHECK（`schema.sql:14,16-19`）。
- 余额流水强制 `check(after_balance = before_balance + delta)`（`schema.sql:22`）——从数据库层杜绝"余额与流水对不上"。
- 提成记录 `session_id unique`（`schema.sql:24`）——从数据库层杜绝重复计薪。
- 同一 DM 同一时刻只能有一个待开场次：部分唯一索引 `sessions_dm_start_active`（`schema.sql:34`）。
- 收藏表用 `check` 保证 `post_id/script_id` 与 `target_id` 一致（`schema.sql:29`）。
- 所有写操作收口到 `SECURITY DEFINER` 函数，并对全表 `revoke all ... from anon, authenticated`（`schema.sql:64-70`）。

---

## 5. 数据库表结构问题

### 5.1 19 项业务能力的支持度（逐条）

图例：✅ 完整　🟡 部分/有缺口　❌ 未实现

| # | 能力 | 判定 | 依据与缺口 |
| --- | --- | --- | --- |
| 1 | 多商家 | 🟡 | `merchants` + `stores.merchant_id`（`schema.sql:11-12`）✅；但 `merchants` 只有 name/status/expires_on，**无商家账号、无商家管理员表**；商家老板看不了旗下多店汇总（只能被加进每个店再切换） |
| 2 | 多门店 | ✅ | `stores`（`schema.sql:12`） |
| 3 | 门店独立管理 | 🟡 | `store_members(store_id,user_id,role)` 有唯一约束 ✅；但**没有任何写入口能新增门店/新增员工**（见 5.2 第 1 条） |
| 4 | 玩家账号 | 🟡 | `users.auth_id → auth.users`（`schema.sql:6`）✅；须人工 SQL 绑定；无手机号登录、无自助注册、无微信登录 |
| 5 | DM账号 | 🟡 | 靠 `store_members.role='dm'` + `auth_id`；DM 无入驻流程，无排班、无档期 |
| 6 | 管理者账号 | 🟡 | `store_members.role='admin'` + `users.is_platform` 单布尔；无权限变更审计（因为根本没有"设为管理员"这个操作） |
| 7 | 玩家会员状态 | 🟡 | `is_member boolean + expires_on date`；**无会员等级、无开卡记录、无会员费收入流水** → 卖会员卡的钱进不了账 |
| 8 | 玩家余额 | 🟡 | `store_customers.balance`（`schema.sql:14`）✅；但余额是**按门店隔离**的，跨店不通用——这是业务决策点，必须确认（同一个玩家在青岛两家店要不要共用一份余额） |
| 9 | 余额变动流水 | ✅ | `balance_transactions`，含 before/after/operator/type/note + 强 CHECK（`schema.sql:22`） |
| 10 | 剧本信息 | 🟡 | `scripts`（全局公共库）+ `store_scripts`（门店价格/可开 DM）✅；**无门店私有本**、无封面图片字段（`cover` 是 0-3 的整数占位） |
| 11 | 拼场招募 | 🟡 | `sessions.type='recruitment'` + `recruitment_applications`；**无报名截止时间、无最低成团人数、无自动流局** |
| 12 | 场次记录 | ✅ | 6 态状态机 `draft/recruiting/confirmed/completed/cancelled/voided`（`schema.sql:17`）；缺房间/座位与实际开场结束时间 |
| 13 | 玩家报名 | 🟡 | `session_participants` + 报名审核 ✅；**玩家不会撤回报名**（`schema.sql:125-241` 的 28 个动作里没有 cancel_application） |
| 14 | 玩家支付记录 | 🟡 | `session_payments(method,amount)` 支持组合支付 ✅；**无第三方交易号/商户订单号** → 对不上微信支付账单；余额支付与线下支付混在一张表 |
| 15 | DM提成规则 | ✅ | 4 种模板 + 结算时写 `snapshot`（`schema.sql:23-24,187-189`），历史不受规则变更影响 |
| 16 | DM工资记录 | 🟡 | 只有 `wage_adjustments`（补贴/扣款）；工资是**前端实时算**（`js/finance.js:11`），**无工资单表、无"已发放"状态、无发放凭证** |
| 17 | 门店财务统计 | 🟡 | 全部在浏览器算（`js/finance.js:3-10`）；**服务端无统计函数/物化视图**，靠 `demo_read` 一次性把整库 JSON 发给客户端 |
| 18 | 店铺宣传信息 | ✅ | `stores` 有 name/city/address/hours/phone/intro/environment/rooms/activity（`schema.sql:12`）+ 编辑动作（`schema.sql:222-223`）；无图片/相册 |
| 19 | 店铺帖子与评价 | 🟡 | `posts/comments/likes/favorites/reports` ✅；**没有结构化评分（星级）、没有"已消费才能评价"的验证、评价与场次无关联**——现在的"评价"只是自由文本帖子 |

### 5.2 关系设计与冗余问题（按严重度）

1. **【高】门店/员工/商家没有写入口。** 实测检索 `schema.sql` 全文：`insert into public.store_members`、`insert into public.stores`、`insert into public.merchants` **均不存在**；只有 `dm_permission` 改 `active`（`schema.sql:214-216`）、`store` 改文案（`222-223`）、`merchant` 改订阅（`238-239`）。
   → 后果：**开第二家店、招聘第一个 DM，都必须进 Supabase/psql 手写 SQL**。这是"平台化"最硬的功能缺口，比任何界面问题都优先。

2. **【高】`store_scripts.dm_ids text[]` 建不了外键**（`schema.sql:16`）。DM 与剧本的开本授权用数组反规范化存储，引用完整性只能靠 RPC 校验（`schema.sql:220`）。DM 离职/换店后容易留下脏 id。

3. **【高】`sessions.dm_id` 只外键到 `users`，不约束"该 DM 属于该门店"**（`schema.sql:17`）。数据库层允许出现"青岛店的场次由济南店的 DM 主持"，只靠 `demo_command` 的 `exists(select 1 from store_members ...)`（`schema.sql:153`）拦。正确做法：`foreign key (store_id, dm_id) references store_members(store_id, user_id)` 或加触发器。

4. **【中】`store_members` 唯一键是 `(store_id,user_id,role)`**（`schema.sql:13`）→ 同一个人在同一门店可以同时存在 admin 和 dm 两行，权限语义歧义（`canAdmin` 看 admin 行，`canDM` 看 dm 行）。应改为 `(store_id,user_id)` 唯一 + 单一 role。

5. **【中】资金写入没有幂等键。** `balance_transactions` / `session_payments` / `wage_adjustments` 都没有 `request_id` 或业务唯一键：
   - `balance_transactions` 无 `(session_id,user_id,type)` 唯一约束 → 同一场次同一玩家的 consume 理论上可多条（当前只靠"结算一次"的 status 守卫）。
   - `wage_adjustments` 无任何唯一约束 → 网络重发或双击可重复计薪。
   - `session_payments` 无外部交易号。
   当前防线是：前端"结果未知就不重试 + 锁定表单"（`js/api.js:35-36`、`js/app.js:21`）+ 服务端 `pg_advisory_xact_lock(20261004)`（`schema.sql:117`）。这是**缓解**，不是**根治**。

6. **【中】审计覆盖不全。** 有审计：余额、结算、作废、提成规则、DM 权限、会员变更、玩家资料、场次修改、举报处理（`schema.sql:131,139,148,169,189,194,213,216,237`）。无审计：门店资料修改、商家订阅、场次取消/草稿删除（物理删除）、发帖/评论、工资补贴扣款（只有行内 `operator_id`）。`audit_logs.action` 无枚举约束。

7. **【低】草稿删除是物理删除**（`schema.sql:197` 删 participants/applications/sessions），无软删除、无归档 → 误删不可恢复。

8. **【低】`posts.store_id` 可空**（`schema.sql:27`）→ 无门店归属的帖子拿不到门店"官方回复"（`schema.sql:227` 要求 `post.store_id=p_store`）。

9. **【低】时区硬编码。** 无 `timezone` 字段，全项目写死 `Asia/Shanghai`（`js/utils.js:3,9`、`js/finance.js:2`）；`sessions` 用 `date + time`（无时区），其余用 `timestamptz`。跨时区扩张时会有坑。

10. **【低】`users` 一张表混装玩家/DM/管理员/平台**，无角色表、无权限变更历史。

---

## 6. 多门店隔离能力

### 6.1 设计意图（云端路径）

`demo_read` 与 `demo_command` 都以客户端传来的 `(p_role, p_store)` 为输入，**第一步必定执行 `check_role`**（`schema.sql:114`）：

```sql
create function app_private.check_role(r text,s text) ...
  perform app_private.assert(r='player' or (r='platform' and app_private.platform())
    or exists(select 1 from public.store_members where user_id=app_private.actor() and store_id=s and role=r and active),'没有该身份或门店权限');
```

即：除了 player/platform，其它角色都必须在该门店有 active 成员记录。**这个思路是对的**——门店不是靠前端参数信任，而是靠服务端反查成员表。

### 6.2 但存在两处越界泄露（代码级，非猜测）

| 泄露 | 位置 | 说明 |
| --- | --- | --- |
| 全平台 DM 花名册 | `schema.sql:88` | `where plat or x.user_id=u or a and x.store_id=p_store or x.role='dm' and x.active`——最后一个分支没有限定 `store_id`，**任何登录用户都能拿到所有商家的全部在职 DM 记录**（含 store_id） |
| 全平台 DM 场次统计 | `schema.sql:107` | `dm_counts` 对 `sessions where status='completed'` 全表聚合，不分门店，任何角色可见 |
| 全平台商家订阅状态 | `schema.sql:85-86` | `merchants` 全表返回（服务到期日、营业状态）；`stores` 全表返回（这个是对的，门店要公开） |

### 6.3 演示模式（=当前线上）的同类泄露（已实测）

用 Node 直接调用 `visible()` 做实证（种子数据：3 门店 / 1 admin / 6 DM）：

```
player 可见 store_members 行数: 7   角色分布: {"admin":1,"dm":6}
player 可见门店集合: s1,s2,s3
player 可见 store_scripts 行数: 28  （未按门店过滤；本次种子 visible 全为 true，故未观察到隐藏价目泄露）
player 可见 merchants: XX剧本杀:正常 | YY剧本杀:正常
```

原因：`js/domain.js:47-66` 的 `visible()` 过滤了 `store_customers/balance_transactions/sessions/session_payments/session_participants/recruitment_applications/commission_*/wage_adjustments/audit_logs/reports/favorites/posts/comments/users`，但**完全没过滤 `store_members`、`merchants`、`store_scripts`、`likes`、`scripts`**。

### 6.4 隔离结论

- **有效**：跨店读写业务数据（余额、场次、提成、工资、客户）在演示层与云端 SQL 层都被拦截——本次实测 `s1 管理员改 s2 余额` 被拒（"仅本店管理员可执行此操作"）。
- **无效**：门店员工/商家组织关系对所有人可见；跨店 DM 名单可枚举。对"多商家"定位的 SaaS 来说，这属于**竞争者情报泄露**，上线前必须修。

---

## 7. 用户权限问题（逐角色核对）

先说结论：**云端路径有真正的后端权限控制；当前线上（演示路径）没有任何后端，权限等同于"谁打开控制台谁说了算"。**

### 7.1 管理者

| 能力 | 是否可做 | 服务端校验位置 |
| --- | --- | --- |
| 管理自己门店的玩家 | ✅ | `schema.sql:119-120`（`store_id` 必须等于 `p_store` + `is_admin`）+ `142-148` |
| 修改会员状态 | ✅ | `schema.sql:126-131` |
| 修改玩家余额 | ✅ 但只能"生成流水" | `schema.sql:132-139` → `app_private.ledger`（`56-61`），不允许直接 UPDATE balance |
| 管理剧本 | ✅ | `schema.sql:219-221` |
| 管理场次 | ✅ | `schema.sql:149-169,195-203` |
| 查看财务 | ✅ | `demo_read` 中 `a and store_id=p_store` 分支（`schema.sql:94-96`） |
| 设置 DM 提成 | ✅ | `schema.sql:211-213` |
| **越界到别家门店** | ❌ | 实测被拒 + `schema.sql:119` 强制 `p->>'store_id'=p_store` |
| **创建门店 / 招聘员工** | ❌ **完全无接口** | 见 5.2 第 1 条 |

### 7.2 DM

| 期望 | 实际 | 证据 |
| --- | --- | --- |
| 只看有权限门店的信息 | ✅ 只看本人场次 | `schema.sql:90`（`p_role='dm' and s.dm_id=u and s.store_id=p_store`）；`js/domain.js:55` |
| 记录已开场次 | ✅ 可创建/编辑自己场次、加玩家 | `schema.sql:150-151,157-169,170-171` |
| 看必要场次信息 | ✅ | 同上 |
| 不会改余额 | ✅ 被拒 | `schema.sql:120`（`balance` 在 `is_admin` 门禁列表内）；实测报错"仅本店管理员可执行此操作" |
| 不会改会员状态 | ✅ 被拒 | 同上（`customer` 在列表内） |
| 不会改财务 | ✅ 被拒 | `settle`/`void` 需 `is_admin`（`schema.sql:118` + `172,190`）；`commission_*` 走 `rule` 的 admin 门禁 |
| 不会改管理员权限 | ✅ 被拒 | `dm_permission` 在 admin 门禁列表内 |
| **越界：改别家店 DM 的场次** | ✅ 被拒 | `schema.sql:123`（`s.dm_id=u`） |

### 7.3 玩家

| 期望 | 实际 | 证据 |
| --- | --- | --- |
| 看公开门店信息 | ✅ | `demo_read` 无条件返回 `stores/scripts`（`schema.sql:85-87`） |
| 看自己参加的场次 | ✅ | `schema.sql:90` |
| 看自己余额 | ✅ | `schema.sql:94-96`（`$4='player' and user_id=$5`） |
| 看自己消费流水 | ✅ | 同上 |
| 管理自己的报名 | 🟡 **只能提交，不会撤回** | `apply`（`schema.sql:204-206`）存在；无撤回动作 |
| 看别人余额/流水 | ❌ 被拒 | 同上过滤器；`tests/domain.test.js` 有覆盖 |
| 看别人手机号 | ❌ 被拒（他人信息被裁剪成 id/nickname/city/bio/specialties） | `schema.sql:84`、`js/domain.js:64` |

### 7.4 "只是隐藏前端按钮"还是"真后端控制"？

- **云端路径：真后端控制**。28 个写动作全部在 `demo_command` 内做 `assert`（`schema.sql:113-241`），前端隐藏按钮只是体验优化。
- **当前线上（演示路径）：等价于没有控制**。`js/domain.js:19` 的 `admin(p.store_id)` 依赖传入的 `c`；`c` 由前端构造。本次实证：

```
演示模式伪造 platform 身份改余额: 50000 -> 1049900
```

任何人打开控制台执行一次即可给任意玩家加 9999 元。**这是当前线上的真实风险等级：0 防护。**

### 7.5 RLS 的真实状态（重要，与直觉不同）

`schema.sql:64-70` 对 21 张表执行了：

```sql
alter table public.%I enable row level security;
revoke all on public.%I from anon, authenticated;
```

随后 `72-77` 建了 6 条 policy。但是：

- **`revoke all` 之后没有任何 `grant select`**，所以 authenticated 角色连 SELECT 权限都没有；
- PostgreSQL 里 **policy 只是"行过滤"，替代不了表级 GRANT**；
- 结论：**这 6 条 policy 目前不会生效，属于"备而不用的防御层"；真正的权限全部由 `SECURITY DEFINER` 两个 RPC 内部逻辑承担。**

这有好有坏：
- 好：攻击面小（没有直接的 PostgREST 表访问，必须经过 RPC）。
- 坏：**只有一道防线**。`demo_command` 是 130 行的巨型 `case`，任何一次改动写错一个 `assert`，就直接是资金漏洞；而且新增任何 RPC 都必须手工复刻全部校验。

---

## 8. 资金与财务逻辑风险

### 8.1 事务保障

| 层 | 保障方式 | 评价 |
| --- | --- | --- |
| 云端 | 整个写动作在一个 `SECURITY DEFINER` 函数 = 一个数据库事务；`pg_advisory_xact_lock(20261004)`（`schema.sql:117`）把**全平台写操作串行化**；场次行锁 `for update`（`122`）、余额行锁 `for update`（`57`） | **强**。代价：所有门店的写操作互相排队（单门店几百人没事，全国铺开前必须换成按 store 加锁） |
| 演示模式 | 整库深拷贝 → 改 → 比对 localStorage 原串是否变化 → 整体写回（`js/store.js:9`），并用 `navigator.locks` 串行 | 单浏览器内近似原子；多标签页有兜底；**跨设备无意义** |

### 8.2 逐项检查

| 检查项 | 结论 | 依据 |
| --- | --- | --- |
| 余额增加 | ✅ 生成 `recharge/gift/refund/correction+` 流水 + 更新 balance | `schema.sql:132-139`、`js/domain.js:19` |
| 余额扣除 | ✅ 余额不足直接抛错，整笔事务回滚 | `schema.sql:58`、`tests/domain.test.js`（"余额不足时完整回滚"通过） |
| 消费流水 | ✅ 有 before/after + 操作人 + 关联 session_id | `schema.sql:22,59` |
| 场次结算 | ✅ 逐玩家校验 `应收=实际+优惠`、`实际=各支付方式之和`；余额支付当场扣款并写流水；最后写提成快照并把场次改 `completed` | `schema.sql:172-189` |
| 场次作废 | ✅ 只允许 `completed → voided`；逐条把 `consume` 冲正为 `refund`；提成 `voided=true` | `schema.sql:190-194`、`js/domain.js:28` |
| 退款 | 🟡 **只自动退"余额支付"部分**；微信/支付宝/现金靠线下（UI 已明示 `js/app.js:94`）。**无部分退款、无退款单** | 同上 |
| DM 提成 | ✅ 4 模板、结算时 snapshot、`session_id unique` 防重 | `schema.sql:24,187-189`、`js/domain.js:13` |
| 工资统计 | 🟡 实时计算，无工资单冻结、无发放记录 | `js/finance.js:11` |

### 8.3 五个"是否会出事"的直答

| 问题 | 回答 | 说明 |
| --- | --- | --- |
| 同一笔消费是否可能重复扣款？ | **正常入口不会，异常重发会** | 同一场次不会再结算一次（`s.status` 守卫 + 行锁 + `commission_records.session_id unique`，测试"重复结算被拒绝"通过）。但 `balance` 单动作**没有服务端幂等键**：若移动网络层重发请求，会生成两条充值流水。前端"结果未知即锁定表单"（`js/app.js:21`）能挡住用户手动重试，挡不住网络层重发 |
| 场次作废是否可能只删场次不退余额？ | **不会** | 作废不是删除，是 `status='voided'` + 逐条 refund（`schema.sql:192-193`）；原 `consume` 流水保留可追溯 |
| 余额修改是否有完整操作记录？ | **有** | 每次变动都写 `balance_transactions`（before/after/operator/note）+ 关键动作另写 `audit_logs` |
| DM 提成是否可能重复计算？ | **不会** | `commission_records.session_id` 唯一索引是数据库级硬约束 |
| 有没有"账实不符"的隐患？ | **有两处口径风险** | ① 作废后 `session_participants.actual` 保留原值，报表靠 `status` 过滤——如果有人写原生 SQL 统计而忘了过滤 `status`，数字会重复；② 充值/赠送/退款只统计 `type='recharge'`（`js/finance.js:9`），"赠送金额"永远不进任何收入口径，需在财务制度里写明 |

---

## 9. 微信小程序迁移难度

### 9.1 逐问回答

| # | 问题 | 结论 |
| --- | --- | --- |
| 1 | 是否标准 Web 前端架构？ | **是**。ESM + Vite，无框架、无 SSR、无特殊运行时 |
| 2 | 是否大量依赖浏览器专属 API？ | **是，且集中在视图层**（见 9.2） |
| 3 | 是否依赖 localStorage？ | **是**——演示模式下它是唯一数据源（`js/store.js:3`） |
| 4 | 是否存在不便迁移的组件？ | **有**：① `innerHTML` 字符串视图层（`js/app.js:32-33`、`js/pages.js` 全部）；② 原生 `<dialog>.showModal()`（`js/app.js:20`、`index.html:2`）；③ `<table>` + `data-label` 的移动端表格方案（`js/ui.js:9`）；④ 抽屉焦点管理/inert（`js/app.js:18,129`） |
| 5 | 能否保留现有业务逻辑，单独重构前端？ | **能，而且应该这样做**。`js/domain.js`（apply/visible/权限/提成）与 `js/finance.js` 是**纯函数、零 DOM 依赖**，可以 1:1 搬到服务端或小程序 utils |
| 6 | 是否适合未来采用原生小程序前端？ | **适合**。页面总数可控：玩家 5 页、商家 10 页、DM 3 页、平台 5 页（`js/pages.js:4-7`） |
| 7 | 是否需要独立后端 API？ | **必须要**。三条硬理由见 9.3 |
| 8 | 是否需要把微信登录与现有用户体系关联？ | **需要**。现有模型是 `users.auth_id(uuid) → Supabase Auth`，小程序应改为 `users.wx_openid / wx_unionid + 自有会话`，并保留手机号作为跨端账号合并键 |

### 9.2 浏览器 API 清单（迁移工作量评估依据）

| API | 位置 | 小程序替代 |
| --- | --- | --- |
| `document.*` / `innerHTML` / `addEventListener` | `js/app.js` 全篇 | WXML + `setData`（视图层整体重写） |
| `<dialog>.showModal()` | `js/app.js:20`、`index.html:2` | 自定义弹层组件 |
| `localStorage` / `sessionStorage` | `js/store.js:3,5,7`；`js/app.js:9,22,88,136`；`js/api.js:6,18,48` | `wx.setStorageSync`（且应改为服务端存储） |
| `FormData` | `js/app.js:21,40-123` | 手写取值 |
| `Blob` / `URL.createObjectURL` | `js/app.js:121`（导出） | `wx.getFileSystemManager().writeFile` + `wx.shareFileMessage` |
| `navigator.locks` | `js/store.js:9` | 无（本来也不需要，服务端解决） |
| `matchMedia` / `element.inert` / `scrollTo` | `js/app.js:18,84,130` | 布局用 rpx、无 inert |
| `crypto.randomUUID()` | `js/utils.js:1` | 服务端生成 ID（更好） |
| `Intl.DateTimeFormat` | `js/utils.js:3,9`、`js/finance.js:2` | 自写格式化（小程序对 Intl 支持不全） |
| `structuredClone` | `js/domain.js:10,48` 等 | 手写深拷贝 |
| `import.meta.env` | `config.js:33` | 构建期常量或后端下发 |

**量化判断**：视图层（`app.js`+`pages.js`+`ui.js`，约 56 KB）≈ **需重写 90%**；业务层（`domain.js`+`finance.js`+`utils.js`，约 22 KB）≈ **可复用 80%**；接入层（`api.js`，3.6 KB）≈ **需重写 60%**。

### 9.3 三条"必须独立后端"的硬理由

1. **小程序连不上 Supabase。** 微信官方文档明确：小程序 `wx.request` 的服务器域名**必须经过 ICP 备案**（["域名必须经过 ICP 备案"](https://developers.weixin.qq.com/miniprogram/dev/framework/ability/network.html)；同理 web-view 的业务域名要求["业务域名需经过 ICP 备案"](https://developers.weixin.qq.com/miniprogram/dev/framework/ability/domain.html)）。`xxx.supabase.co` 做不到大陆备案 → **技术路径直接堵死**。
2. **余额与结算必须服务端事务。** 现有 `demo_command` 的事务设计恰好可以搬迁，但不该把"扣余额"放在小程序端。
3. **微信登录必须服务端换 openid。** `wx.login` 拿到的 `code` 要用 `AppSecret` 去 `code2session`，`AppSecret` 绝不该进小程序包 → 必须有后端。

---

## 10. 三种后端方案比较

> 费用为公开报价量级（Supabase 依据[官方定价页](https://supabase.com/pricing)，轻量服务器依据[腾讯云价格总览](https://cloud.tencent.com/document/buy-guide/1207/73452)）；CloudBase 与云数据库按量报价波动大，标注为**估算/待核实**。

| 维度 | A. Supabase | B. 腾讯云 CloudBase（云开发） | C. 国内云服务器 + PostgreSQL |
| --- | --- | --- | --- |
| 初期费用 | **¥0**（Free：500 MB 库、2 项目、闲置 1 周自动暂停） | 估算 ¥0~50/月（按量：云函数调用、数据库读写、存储；**待核实**） | 服务器 ¥35~45/月起（锐驰型 2C2G 40G **¥45/月**无限流量；入门型 2C2G 40G **¥35/月**含 100 GB 流量）+ 域名约 ¥30~60/年 + 备案免费 |
| 后期费用 | Pro **$25/月起**（≈¥180/月，含 8 GB 库、7 天备份）；PITR 另加 $100/月 | 随调用量线性上涨，中小规模通常 <¥200/月（**待核实**） | 2C4G 约 ¥65~75/月；数据库同机可省；涨到多店时升配 |
| 国内访问稳定性 | **差**（无大陆节点，跨境链路抖动，商家收银场景不可接受） | **好**（腾讯云大陆节点） | **最好**（可选青岛/北京/上海地域，延迟 <30 ms） |
| 微信小程序适配 | ❌ **不可直连**（域名完成不了备案）；微信登录需自建 OIDC | ✅ 最好（`wx.cloud.callFunction` 不走 request 域名白名单——**待小程序后台确认**；登录/订阅消息/支付一体） | ✅ 需备案域名（本方案自然满足）+ 自建 `code2session` |
| 数据库能力 | ✅ PG 15，关系模型、事务、窗口函数、JSONB 全有 | ⚠️ **文档型（MongoDB 类）**，与现有 21 张关系表 + 强事务资金逻辑**不匹配**，迁移=重写 schema | ✅ PG 原生，现有 `schema.sql` 几乎可直接用 |
| 用户认证 | ✅ Auth 完整（邮箱/OAuth/RLS JWT），但**无微信登录** | ✅ 微信登录原生（openid 直接可得） | 🟡 自建（JWT + `code2session`），工作量中等但最可控 |
| 多门店权限隔离 | ✅ RLS + SECURITY DEFINER（现有设计可直接用） | 🟡 安全规则（security rules）能力弱于 RLS，复杂多店判定难写 | ✅ 完全可控（可直接沿用现有 SQL 层校验） |
| 事务支持 | ✅ 强（现有 `demo_command` 就是单事务） | ⚠️ 有限（文档型事务有跨集合/时长限制） | ✅ 强（原生，可保留 advisory lock 或换成按门店行锁） |
| 数据备份 | Free 无自动备份；Pro 7 天 | 需自行配置（云数据库有备份能力） | 需自建（`pg_dump` + 异地/对象存储，约 20 行 cron） |
| 后期维护难度 | **最低**（托管） | 低（托管，但文档型建模要重新学） | **最高**（系统补丁、PG 升级、监控、证书续期） |
| 结论 | 只能做**开发/内测**环境 | 适合"完全不想运维 + 只要小程序" | **最适合本项目的长期形态** |

### 10.1 方案选择的关键判断

1. **Supabase 出局的唯一原因是"小程序连不上"**，不是它不好。它的 schema/RPC 设计与本项目高度契合，所以**别删它**——留作内测与 SQL 设计验证环境最划算（免费）。
2. **CloudBase 的诱人之处是"免运维 + 微信原生"，代价是放弃关系模型**。本项目 80% 的复杂度都在资金一致性上（余额/流水/提成/作废/对账），把这块搬到文档数据库是**用最贵的代价换最省的运维**。
3. **国内服务器方案的隐形成本只有一个：运维**。但对"首批一两家门店、老板自己就是运营"的阶段，一台 2C4G + 每日 `pg_dump` 到对象存储，运维工作量约每月 1 小时。

### 10.2 给青岛首店的成本预估（首年）

| 项目 | 金额 | 说明 |
| --- | --- | --- |
| 轻量应用服务器 2C2G（青岛/北京） | ¥420~540/年 | 锐驰型 ¥45/月 或 入门型 ¥35/月；年付常有折扣 |
| 域名 `.com`/`.cn` | ¥30~60/年 | 需实名 |
| ICP 备案 | ¥0 | 免费，周期约 1~3 周（**关键路径**） |
| HTTPS 证书 | ¥0 | Let's Encrypt / 云厂商免费 DV |
| 短信（可选，登录验证码） | ¥0.04/条 | 也可先用微信登录省掉 |
| **合计** | **≈ ¥450~600/年** | 不含人力 |

对比：Supabase Pro（若强行上生产）≈ ¥2,160/年，且大陆访问仍不稳。

---

## 11. 推荐的下一阶段架构

### 11.1 推荐路线：**"两次落地"，不要一次到位**

```
【阶段 0 · 现在】GitHub Pages = 纯演示（保持，但要标注）
        ↓
【阶段 1 · 1 周】Supabase Free = 云端联调验证场（只为验证 schema/RPC/事务假设，不对外）
        ↓
【阶段 2 · 2~3 周】国内轻量服务器 + PostgreSQL + Node API = 真实门店可用（Web 端先上）
        ↓
【阶段 3 · 2~3 周】微信小程序原生前端（玩家端优先）→ 同一套 API
        ↓
【阶段 4】微信支付 / 对账 / 退款（取决于商户号资质）
```

### 11.2 目标架构（阶段 2~3）

```
微信小程序（原生 WXML）        商家 Web 后台（保留现有前端，改接 API）
        │                              │
        └──────── HTTPS(备案域名) ──────┘
                       │
              Nginx（TLS 终止）
                       │
        ┌──────────────┴──────────────┐
        │  Node API（Fastify/Hono）    │  ← 直接搬 js/domain.js 的 28 个动作
        │  · JWT 会话（小程序 openid）  │
        │  · 权限中间件（check_role）   │
        │  · 幂等键 request_id          │
        └──────────────┬──────────────┘
                       │
              PostgreSQL 16（沿用现有 schema.sql）
                       │
              每日 pg_dump → 对象存储
```

### 11.3 明确的"不做什么"

- ❌ 不为了小程序现在重写全部业务代码（`js/domain.js` 可以整块搬）。
- ❌ 不把 CloudBase 文档数据库硬套现有关系模型。
- ❌ 不在没有真实交易对账能力前接微信支付。
- ❌ 不在架构升级前给真实门店开账号（会让脏数据进入正式库）。

---

## 12. 需要优先解决的问题（按"不解决会怎样"排序）

### P0 — 现在就必须处理

| # | 问题 | 风险 | 建议动作 |
| --- | --- | --- | --- |
| 1 | 线上是纯演示模式，**任何人可在控制台改余额/财务**（已实证 50000→1049900） | 若被当成"能用的系统"发给门店，第一天就会产生假账 | 立刻在页面顶部加不可关闭的"演示数据，不可用于真实经营"横幅；或在明文告知前不对外发链接 |
| 2 | `schema.sql` **从未在任何 PostgreSQL 上执行过** | 上线当天才发现建库失败/函数报错，工期不可控 | 建一个 Supabase Free 项目，跑 `schema.sql` + `seed.sql`，逐条验证 `README.md:224-232` 的 7 项验收，产出实测记录 |
| 3 | 全平台 DM 花名册/商家订阅泄露（`schema.sql:88,107`；`js/domain.js:47-66`） | 多商家 SaaS 的竞争者情报泄露 | 云端：`store_members` 与 `dm_counts` 加 `store_id` 收敛；演示：`visible()` 补过滤 `store_members/merchants/store_scripts` |
| 4 | 资金写入无服务端幂等键 | 网络重发 → 重复充值/重复计薪 | `demo_command` 增加 `p_request_id`，在 `balance/wage/settle` 前查重（建 `request_log` 表） |

### P1 — 上线前必须完成

| # | 问题 | 说明 |
| --- | --- | --- |
| 5 | 微信登录与 `users` 绑定 | 新增 `wx_openid/wx_unionid`，手机号作为跨端合并键 |
| 6 | 门店/员工/商家的开通接口 | 现在只能进 SQL Editor；至少做一套"平台管理员开店 + 店长加 DM"的接口 |
| 7 | 工资单（月结冻结 + 发放状态） | 现在工资永远实时变，做不到"确认发放" |
| 8 | 支付外部交易号 + 退款单 + 对账字段 | 没有 `out_trade_no` 就永远对不上微信支付账单 |
| 9 | 迁移机制 | `database/migrations/NNN_*.sql` + `schema_migrations` 表；`schema.sql` 改为基线快照 |

### P2 — 随迭代处理

| # | 问题 |
| --- | --- |
| 10 | 服务端财务统计函数/视图，替换"前端拿整库 JSON 算账" |
| 11 | 评价体系（星级 + 已消费验证 + 与场次关联） |
| 12 | 拼场规则（报名截止、最低成团、自动流局） |
| 13 | 会员卡（等级、开卡流水、会员费收入） |
| 14 | 清理死代码 `cloudIdentity()`（`js/auth.js:3-7`）或接入实际调用 |
| 15 | 把 `pg_advisory_xact_lock(20261004)` 全局串行锁改为按门店加锁（全国铺开前必做） |

---

## 13. 建议开发顺序（含验收标准）

| 阶段 | 时长 | 内容 | 验收标准 |
| --- | --- | --- | --- |
| **A. 止损 + 云端验证** | 3~5 天 | ① 演示横幅；② Supabase Free 建库跑 schema+seed；③ 按 `README.md:224-232` 做 7 项云端验收 | 7 项全部实机通过，输出《云端验收记录 V1》；发现 schema 报错即修（只在测试项目改） |
| **B. schema 修订** | 3~5 天 | 泄露收敛、幂等键、`store_members (store_id,user_id)` 唯一、`sessions` 门店-DM 外键、迁移目录 | 新增 `tests/schema.test.js` 思路的 SQL 断言脚本；旧测试 45/45 仍通过 |
| **C. 国内后端骨架** | 2~3 周 | 备案域名（**最先启动，1~3 周周期**）+ 轻量服务器 + PG + Node API（搬 `domain.js` 28 个动作）+ 前端把 `CloudStore` 换 `HttpStore` | 商家 Web 端在真实手机上完成：建场→报名→结算→作废→查财务 全链路；余额并发扣减压测无错账；`pg_dump` 备份可恢复演练通过 |
| **D. 小程序前端** | 2~3 周 | 玩家端优先（首页/拼场/剧本/我的/报名）；`wx.login` → 后端换 openid | 真机（iOS+Android）跑通注册→报名→查看余额→查看流水；无跨店数据泄露（用两个账号交叉验证） |
| **E. 支付与对账** | 取决于资质 | 微信支付商户号、下单/回调/退款、日对账 | 一笔真实 0.01 元支付 + 退款 + 对账差异为 0 |

**并行建议**：阶段 C 一开始就启动 ICP 备案（这是唯一不可压缩的外部等待项）；阶段 D 与 C 的后半段可并行（前端只依赖 API 契约，可先用 mock 契约开发）。

---

## 附录 A · 关键代码位置索引

| 结论 | 文件:行 |
| --- | --- |
| 双模式开关 | `js/api.js:3,50` |
| 当前线上数据源 localStorage | `js/store.js:3,5,7,9` |
| 演示身份硬编码 | `js/auth.js:1-2`；`js/app.js:24,27` |
| 身份缓存 | `js/app.js:9,22,136-138` |
| 业务写操作全部入口（28 动作） | `js/domain.js:15-46` |
| 权限判定 | `js/domain.js:5-7`（演示）/ `database/schema.sql:47-54,117-124`（云端） |
| 可见性投影（含泄露） | `js/domain.js:47-66` |
| 财务/工资计算 | `js/finance.js:3-11` |
| 结算与作废 | `js/domain.js:26-28` / `database/schema.sql:172-194` |
| 提成公式 | `js/domain.js:13` / `database/schema.sql:188` |
| 表定义 | `database/schema.sql:5-31` |
| 索引 | `database/schema.sql:32-45` |
| RLS 与 revoke | `database/schema.sql:64-77` |
| 读 RPC | `database/schema.sql:79-109` |
| 写 RPC | `database/schema.sql:111-242` |
| 函数权限收口 | `database/schema.sql:243-248` |
| 环境变量白名单与强校验 | `config.js:1,14-31`；`vite.config.js:11` |
| 部署工作流 | `.github/workflows/deploy-pages.yml:33-56,58-71` |
| 忽略规则 | `.gitignore:1-8` |

## 附录 B · 未实现 / 待验证清单

**明确未实现（有代码可证）**

1. 任何服务端认证（演示模式）。
2. 微信登录、手机号登录、注册、找回密码。
3. 门店/员工/商家的开通与邀请接口。
4. 工资单冻结与发放记录。
5. 微信/支付宝在线支付、退款单、对账。
6. 玩家撤回报名。
7. 结构化评分（星级）与"已消费验证"评价。
8. 拼场截止时间/最低成团/自动流局。
9. 会员卡（等级/开卡流水/会员费收入）。
10. 任何迁移脚本机制。
11. 服务端财务统计（全部在前端算）。

**待验证（本次未能用代码或环境确认）**

1. `schema.sql` 在真实 PostgreSQL/Supabase 上能否一次执行成功（**从未执行过**）。
2. RLS 策略的实际行为（静态推理为"不生效"，需实测确认）。
3. `demo_read` 中 `store_members`/`dm_counts` 越界在真实数据下的可见范围（SQL 逻辑成立，需实测）。
4. CloudBase 云函数/数据库调用是否完全不受 request 域名白名单限制（需在小程序后台确认）。
5. 云开发、云数据库 PostgreSQL 的具体计费（标注为估算）。
6. 真实 iPhone/Android/微信内置浏览器的表现（`README.md:483` 自述未实测；本次亦未做真机测试）。
7. GitHub Actions 每次运行的日志（本机读不到 Actions API；仅以线上产物哈希与本地不同，间接证明 Actions 构建过）。

## 附录 C · 本次审查执行的命令与实测输出

```text
# 1. 仓库与文件清点
git log --oneline -15          → 4 个提交，main 与 origin/main 同步，工作区干净
git ls-files | count           → 37 个受版本控制文件

# 2. 线上产物抓取
GET https://smz30301.github.io/jubensha-demo/                        → 200
GET .../assets/index-DCXiB9eX.js                                     → 71,145 bytes
  检索 "https://"        → 0 次
  检索 "supabase.co"     → 0 次
  SUPABASE_URL:'', SUPABASE_PUBLISHABLE_KEY:''                       → 空串 → cloud=false

# 3. 本地测试基线
npm test                       → 45 tests / 45 pass / 0 fail （全部为本地逻辑 + mock fetch）

# 4. 敏感信息扫描（37 个受版本控制文件）
sb_secret_ / service_role / eyJhbGciOi / AKID / BEGIN PRIVATE / sk-*
  → 仅命中 tests/api.test.js:80、tests/config.test.js:50,54（虚构字符串）
  → 无真实密钥；仓库无 .env 实体文件（仅 .env.example）

# 5. 权限与隔离实证（Node 直接调用 js/domain.js + js/demo-data.js，只读）
player 可见 store_members: 7 行，覆盖 s1,s2,s3（1 admin + 6 DM）
跨店写入（s1 管理员改 s2 余额）: 被拦截 → "仅本店管理员可执行此操作"
DM 改余额:                    被拦截 → "仅本店管理员可执行此操作"
伪造 platform 身份改余额:      50000 → 1049900（未被拦截）
```

---

**报告结束。** 本文件为审查交付物，未修改任何业务代码、数据库结构、依赖或 Git 历史。
