# jubensha-test 数据库首次部署手册

部署包仅用于首次初始化专用测试项目。现有系统的界面、Local Demo 和线上站点不随本包切换。应先审查 SQL 与 [部署审查报告](../../SUPABASE_DEPLOYMENT_AUDIT_V1.md)，再由项目所有者操作 Supabase。

## 执行步骤

1. 在 VS Code 或其他 UTF-8 编辑器打开项目文件夹 `D:\Codex test\xcx`，进入 `supabase/deploy`，先打开 `00_preflight_check.sql`。
2. 浏览器打开 [Supabase Dashboard](https://supabase.com/dashboard)，选择 **jubensha-test → SQL Editor → New query**。核对项目名称，使用有权限的项目所有者管理会话（通常是 `postgres`）。不要选择已有真实经营数据的库。
3. 复制一个 SQL 文件的**全部内容**到新查询，点 **Run**。一次只运行一个文件，不要只选中中间的 DDL 或 INSERT。含事务的文件已在本地 PostgreSQL 整段验证；目标 SQL Editor 的行为仍需按实际输出核对。
4. 看到表中对应结果且没有错误才继续。若 Dashboard 只显示状态或耗时，核对该文件最后的结果查询或按下面的验收步骤检查；**不要为了看到提示重复执行一次性文件**。

| 顺序 | 文件 | 预期结果 | 是否可重复 |
| --- | --- | --- | --- |
| 1 | `00_preflight_check.sql` | `PREFLIGHT_OK`；列出执行角色、版本、其他 public 关系及函数数量。发现冲突会报 `PREFLIGHT_BLOCKED` | 只读，可重复；建库后会报告已存在对象 |
| 2 | `01_schema.sql` | `SCHEMA_READY_RPC_CLOSED`；21 张业务表和 1 张私有请求记录表已建，RLS 开启，客户端尚无 RPC 权限 | **一次性**；失败回滚，不覆盖已有对象 |
| 3 | `02_permissions_rls.sql` | `PERMISSIONS_READY`；安装 22 条策略，只有 `authenticated` 获得两个业务 RPC 的执行权限 | **一次性**；重复策略会触发回滚 |
| 4 | `03_seed_reference_data.sql` | `REFERENCE_DATA_READY`；2 家商家、3 个门店、2 个剧本、9 个未关联业务用户、7 场演示场次、4 笔初始余额流水 | **一次性**；检测已有商家时拒绝，其他冲突也不会覆盖 |
| 5 | `05_verify_database.sql` | `DATABASE_VERIFY_OK`，`auth_slots_bound=0`。基线结构、权限目录和账本对账通过 | 只读，可重复 |
| 6 | `04_seed_auth_data.template.sql` 的**已替换副本** | `AUTH_BIND_READY`，`bound_slots=6`。原样运行、存在重复/未知 UID、角色异常或重新绑定时整批拒绝 | 相同绑定可重复；不允许改绑 |
| 7 | 再运行 `05_verify_database.sql` | `DATABASE_VERIFY_OK`，`auth_slots_bound=6`；随后做真实用户测试 | 只读，可重复 |

预检中的“空”指**不存在本包的业务对象和名称冲突**。空白 Supabase 项目本来就有 Auth 等系统对象。如果有其他 public 表或例程，请先确认来源和项目用途，不能因为无同名冲突就视为可覆盖。不要混用旧版 `database/schema.sql`、`database/seed.sql`。

## 绑定真实 Auth 用户

1. 在 **Authentication → Users → Add user** 创建六个彼此独立的测试用户：A 店管理员、A 店 DM、A 店玩家、B 店管理员、B 店 DM、B 店玩家。确保这些测试身份能完成邮箱密码登录；凭据由项目所有者自行管理。
2. 从该项目的用户列表复制各 **User UID**，按 [安全验收方案](DATABASE_SECURITY_TEST.md) 的映射替换六个 `REPLACE_AUTH_*` 字符串。保留 Git 中的模板原样。填写的副本存放在受控本地目录，禁止提交或共享截图；其中只需 UUID，无需密码。
3. 在新的 SQL Editor 查询中运行完整副本。模板验证槽位的业务角色与店铺、UUID 合法且互异、存在于该项目 Auth 表，且没有被其他槽位占用。它不能知道某个填写合法的 UID 对应的是哪位运营人员，执行前逐项人工核对映射。
4. 执行 `05` 并核对六个绑定。A2 作为同商家跨店对照，不绑定账号。模板不会授予任何账号平台管理员权限。

本环节仅更新 `public.users.auth_id`，不将虚构用户写入 `auth.users`，不修改 `auth`、`storage` 或平台系统角色。新建 Auth 用户成功也不会自动成为员工或管理员。

## 错误处理

| 现象 | 处理 |
| --- | --- |
| `PREFLIGHT_BLOCKED` 或 `SCHEMA_BLOCKED` | 核对目标项目与冲突对象。已经完成的初始化不重复运行；已有旧版业务数据时应另做迁移计划 |
| `relation … already exists`、`policy … already exists` | 放弃本次执行，按错误位置确认哪些步骤已经成功。不要删除表、策略或数据来强行重跑 |
| `current transaction is aborted` | 在同一仍打开事务的会话中执行 `ROLLBACK;` 或换新查询；修复首条错误后，仅重跑确认未成功的整份文件 |
| `AUTH_BIND_BLOCKED` 或登录后“请登录并绑定业务用户” | 检查六个用户是否已由 Auth 创建、是否用同一项目、UID 与槽位是否相符；不得用修改前端角色或去除鉴权解决 |
| 管理员可在 SQL Editor 查表，真实用户 REST 查询业务表失败 | 正常。表访问关闭，真实页面仅走受检 RPC。不要补表 GRANT |
| 已认证 RPC 报找不到函数或 `PGRST202` | 核对第 02 步；检查 Data API 已启用，**Exposed schemas** 含 `public`，不含 `app_private`；确认函数签名与参数名不变。若只是缓存未更新，可在 SQL Editor 手工运行 `NOTIFY pgrst, 'reload schema';` 后重试 |
| `VERIFY_FAILED` | 停止客户端切换，按错误项目检查对象、授权或对账；先保留证据，不清库或重复导入 |

包内没有破坏性清库命令。执行前若发现数据库已有业务数据，请保留已有库并另定迁移方案。运行工具和输出应避免复制账号凭据、完整会话头或真实玩家记录。

## 验收与后续接入

- 表结构验收：运行 `05` 并核对业务表 21、私有表 1、函数 10、可调用 RPC 2、触发器 13、RLS 策略 22、显式索引 21、外键 42。该结果不等同于真实用户通过。
- 用户验收：按 [DATABASE_SECURITY_TEST.md](DATABASE_SECURITY_TEST.md) 以六个真实用户分别登录，记录授权与拒绝、两个连接的扣款结果、请求重放和退款复核。只使用虚构账单。
- 页面接入另行执行：在 `D:\Codex test\xcx` 的本地开发环境设置 `VITE_SUPABASE_URL`、`VITE_SUPABASE_PUBLISHABLE_KEY` 后运行 `npm run dev`。看到邮箱登录页、登录后仅列已授权工作区属正常。两项为空时仍为 Local Demo。只使用公开客户端配置；真实测试表和账户的权限未通过前，不修改 GitHub Pages 的部署变量。

参考：[Supabase 数据表与 SQL Editor](https://supabase.com/docs/guides/database/tables)、[Data API 权限和 Schema](https://supabase.com/docs/guides/api/securing-your-api)、[PostgREST Schema Cache](https://docs.postgrest.org/en/stable/references/schema_cache.html)。
