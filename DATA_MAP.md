# 数据关系与统计口径

来源：`js/demo-data.js`、`js/domain.js`、`js/store.js`、`js/finance.js`、原基线 `database/schema.sql` 和 V1 部署结构 `supabase/deploy/01_schema.sql`。本地以同名集合模拟业务表；云端使用 PostgreSQL 表与事务 RPC，沿用 `api.load / api.command` 适配器。

## 自有服务端的数据边界（2026-11-21）

`server/` 复用 21 张业务表与资金事务 RPC；`database/migrations/001_server_auth.sql` 为业务用户增加微信标识和员工登录字段。网页后台通过 `VITE_API_URL` 使用自有 API，小程序真实模式通过 `API_BASE` 使用同一 API。小程序当前仍使用本机演示配置，真实模式已在本地 Node API 上通过登录、报名、店长确认或拒绝、结算、余额、流水与 401 重新登录测试。报名列表保留每条记录的创建时间；详情返回最近一次报名（含已拒绝），拒绝后仍允许再次报名。手工入场玩家重复报名由服务端以 409 拦截。

小程序展示层只消费上述接口返回的数据。2026-11-23 的界面重做（Apple HIG 风格、8 个页面、4 个 tab、服务协议/隐私政策页）不改变数据模型、字段、演示数据版本（v2）或结算口径；报名、会员余额与流水仍以“玩家 × 门店”为边界。

2026-11-25 单店演示数据升级为 v4：`stores` 只含虚构样例店 `s1`，剧本报价、场次、会员、流水与报名均对应 `s1`；旧缓存会重建。剧本新增 `format`、`tags`，本店报价来自 `store_scripts.price`。`/api/home` 返回本店资料、在职 DM、图片位、榜单和只读评论；榜单按本店已完成场次的参与记录逐条计数，同本玩两次计两场，接口保留但首页不展示；评论只来自本店未隐藏帖子。首页四张图片来自 `miniprogram/assets/store/` 本地资源，不依赖接口的 `images` 字段；活动页读取 `/api/home` 返回的本店 `stores.activity` 文字，按换行显示，暂无独立活动表。正式公开接口要求 `store_id`，按门店过滤并校验详情和报名归属，不再按城市聚合；`store_id` 和资金结算模型保留。生产库需执行 `database/migrations/003_store_catalog.sql`。

网页 API 层为余额、工资、结算和作废命令生成 `request_id`；数据库同事务记录成功请求，重发同一编号不会重复入账，改内容复用编号会被拒绝。生产配置拒绝缺数据库地址、弱 JWT、演示登录或演示种子、通配 CORS；数据库连接、迁移及备份恢复仍需在实际服务器验证。小程序包不能包含 AppSecret，微信 `code2session` 只由服务端执行。

## 关系图

```mermaid
erDiagram
  merchants ||--o{ stores : 拥有
  users ||--o{ store_members : 员工身份
  stores ||--o{ store_members : 授权
  users ||--o{ store_customers : 玩家账户
  stores ||--o{ store_customers : 门店账户
  scripts ||--o{ store_scripts : 本店剧本
  stores ||--o{ store_scripts : 销售配置
  stores ||--o{ sessions : 场次
  store_scripts ||--o{ sessions : 同店剧本开本
  users ||--o{ sessions : DM主持
  sessions ||--o{ session_participants : 玩家
  users ||--o{ session_participants : 参加
  session_participants ||--o{ session_payments : 多次支付
  sessions ||--o{ recruitment_applications : 报名
  stores ||--o{ balance_transactions : 余额流水
  users ||--o{ balance_transactions : 玩家及操作人
  users ||--o{ commission_rules : DM规则
  sessions ||--o| commission_records : 提成快照
  users ||--o{ wage_adjustments : 补贴扣款
  users ||--o{ posts : 发帖
  posts ||--o{ comments : 评论
  posts ||--o{ reports : 举报
```

`store_scripts.dm_ids` 保存可开 DM 的业务用户 ID 数组；业务命令校验其门店员工资格。收藏同时支持帖子与剧本，云端使用目标类型及相应外键约束。审计记录关联操作人和对象，财务历史外键以限制删除为主。

## 表与集合

| 表 / 集合 | 用途与关键字段 |
| --- | --- |
| `users` | 业务用户；昵称、城市、虚构联系方式、简介。云端 `auth_id` 唯一绑定 `auth.users.id`；原生服务端增加 `wx_openid`/`wx_unionid`（微信登录）、`email`/`password_hash`（员工登录），`is_platform` 仅由受信任管理环境设置 |
| `merchants` | 品牌、服务状态、订阅到期日 |
| `stores` | 品牌所属门店、城市、介绍、地址、营业时间、环境和房间 |
| `store_members` | 用户与门店的 admin / dm 角色及启用状态；不等于玩家会员 |
| `store_customers` | 玩家 × 门店唯一账户；会员、到期日、余额缓存；V1 的本店昵称、电话、微信覆盖值 |
| `scripts` | 唯一公共剧本资料；人数、配置、时长、类型、难度、发行方、简介。被其他门店使用时，本店批量导入不得改这些公共字段 |
| `store_scripts` | 门店 × 剧本配置；价格、可开 DM、展示、新本 |
| `sessions` | 门店、剧本、DM、日期时间、人数、价格、类型、状态及作废原因；`record_only` 标记只存档、不计财务和提成的历史补录场次。本月结算导入只接受中国时间当月日期 |
| `session_participants` | 场次 × 玩家唯一记录；应收、消费、优惠、原因 |
| `session_payments` | 一个场次玩家的多条支付；方式和金额；必须归属同一个场次 |
| `recruitment_applications` | 报名人、联系方式、备注、pending / confirmed / rejected |
| `balance_transactions` | 余额变动、操作前后余额、类型、支付方式、原因、场次及操作人；V1 自动退款唯一对应原扣款 |
| `commission_rules` | 门店 × DM 当前规则；模板、金额、比例、阈值、超员奖励 |
| `commission_records` | 每场一个提成记录；金额、完整规则快照、作废标记 |
| `wage_adjustments` | 月份、DM、补贴或扣款、金额、原因、操作人 |
| `audit_logs` | 操作人、门店、动作、对象类型与 ID、前后数据及时间 |
| `posts` | 作者、门店、类型、标题、正文、下架状态 |
| `comments` | 帖子、作者、正文、官方回复标志 |
| `favorites` | 用户 × 目标唯一收藏，目标为帖子或剧本 |
| `likes` | 用户 × 帖子唯一点赞 |
| `reports` | 举报人、帖子、原因、待处理 / 下架 / 驳回状态 |

所有云端业务表有主键及 `created_at`；可变资料包含必要的 `updated_at`。财务记录不依赖用户硬删除级联清除；Auth 用户解绑不抹掉业务财务用户。

V1 的 21 张业务表之外有一张私有技术表 `app_private.command_requests`，按操作者与请求 UUID 记成功请求的角色、门店、动作及摘要，不保存原请求正文。它与余额、提成等同事务提交，对客户端不可直接访问。

## 金额与账户

金额字段为整数分；云端使用 bigint。页面金额允许至两位小数，转为整数后校验。单笔和账户余额按代码的上限校验，不允许负余额。

`balance_transactions.after_balance = before_balance + delta`。充值、赠送、退款增加余额；消费减少余额；后台修正明确方向且必须填写原因。不能直接输入目标余额。`store_customers.balance` 是与流水同步维护的当前值，不替代流水审计。

提成 `rate` 为万分比，1000 表示 10%。固定每场取 amount，按人头取 amount × 人数，百分比取实际消费 × rate / 10000 并向下取整，超员规则取基础 amount + max(0, 人数 - threshold) × extra。

## 场次状态与原子操作

```text
草稿 → 已确认 / 拼场中 → 已完成 → 已作废
草稿 / 已确认 / 拼场中 → 已取消
草稿且无财务记录 → 允许删除
```

状态对应 `draft / confirmed / recruiting / completed / voided / cancelled`。创建普通场次发布为 confirmed，拼场发布为 recruiting。只有开放中的有效场次可结算；报名未确认不计入已上车人数。

结算校验全部参与玩家，消费与优惠之和等于应收，支付之和等于消费。校验通过后同笔操作保存支付、扣余额及流水、提成快照、完成状态及审计。重复结算拒绝。

本地 `DemoStore.command` 在独立副本中操作，全部成功后一次写入；多标签页使用锁及版本冲突检查。云端 `demo_command` 以一次数据库函数调用完成事务，涉及余额、场次等记录时加锁；异常由 PostgreSQL 回滚。事务设计与实际数据库验证结果需区分，云端执行证据另行记录。

作废仅限已完成场次且必须有原因。原消费与支付保留，原余额扣款生成反向退款流水，提成标记 voided，场次状态 voided，不再计入有效收入、有效人次与提成。非余额支付退款只提供记录和线下处理提示。

## 统计口径

| 指标 | 计算 |
| --- | --- |
| 有效完成场次 | status = completed，按门店、场次日期、DM、剧本筛选 |
| 玩家人次 | 有效场次中的参与记录数，不去重用户 |
| 应收 / 实际消费 / 优惠 | 分别汇总有效参与记录 due / actual / discount |
| 各方式收款 | 汇总有效场次 session_payments 中对应方式的金额 |
| 余额充值收款 | 单独汇总 recharge 流水 delta，按流水操作日期；不与消费收入相加 |
| 支付方式筛选 | 选择包含该方式的完整场次；另列所选方式实际收款 |
| DM有效场次和提成 | 按场次日期月份，completed 场次且记录未作废，读取已保存快照金额 |
| 预计应发 | 历史场次提成 + 当月补贴 - 当月扣款 |
| 拼场当前人数 | 已加入 session_participants 的人数；pending 报名不计入 |

初始张三余额 37200、小王历史提成 186000 均从真实种子记录构成，不是仪表盘展示常量。规则变更不重算历史快照。

## 权限边界

| 身份 | 私人数据与操作 |
| --- | --- |
| 玩家 | 自己的账户、流水、消费、报名和收藏；公开目录及社区可见 |
| DM | 该 DM 在授权门店的场次及提成；不能改会员余额或读其他 DM 工资 |
| 门店管理员 | 被授权门店业务；不可越店修改 |
| 平台管理员 | 平台范围；订阅和举报处理 |

身份识别有两种入口：Supabase 直连时用 `auth.uid()` → `users.auth_id`；原生 Node 服务在事务内设置 `app.user_id`，`app_private.actor()` 优先读取它，再回退到 `auth.uid()`。服务器校验请求的 role 与 store。`demo_read` 返回 available_contexts，包含当前业务用户实际可选的角色和门店；玩家、平台角色不固定绑定门店。所有表启用 RLS；anon / authenticated 的直接表读写权限受限，业务通过 `demo_read`、`demo_command` 暴露。security definer 函数必须保持内部鉴权和受限执行权限，不可移除校验以解决登录问题。

公开目录返回昵称和介绍等资料；联系方式、玩家账户和工资数据按权限过滤。浏览器不能自授 `auth_id`、平台身份或门店角色。本地不具备远程服务器提供的可信身份边界。

## 持久化与种子

本地键为 `script-store-demo-v1`，同一设备、浏览器和 origin 内多演示角色共享一份本地业务数据库；身份及当前页面另存 sessionStorage，刷新后恢复。不同设备、浏览器、主机名、端口、HTTP/HTTPS 对应独立数据，不因为公开网址相同就同步。重置仅本地模式提供，替换整份演示数据并重新生成日期。

云端各设备使用相同 Supabase 项目，按真实 Auth 账号权限读写服务器数据库；没有配置云端时属于 DEMO ONLY。配置来自`VITE_SUPABASE_URL`、`VITE_SUPABASE_PUBLISHABLE_KEY`；浏览器仅接受公开Publishable Key，旧名称别名不绕过key类型校验。Pages工作流从仓库Actions Variables读取两项公开值，Vite在构建时写入客户端资源，变量变化后须重新运行工作流部署。

原种子由 `tools/seed.js` 写为 `database/seed.sql`，只保留为历史对照。V1 用 `03_seed_reference_data.sql` 写入与 Auth 无关的对账和隔离样例，用 `04_seed_auth_data.template.sql` 绑定六个真实测试账号；不写入 Auth 系统表。两套种子不能混用。

初始历史场次是虚构月度样本，保持小王18场及1860元示例；相同 DM 不重复同日期、同开始时间，但不代表完整真实时长排班。新录入和编辑场次需通过日期时间、剧本开本权限及时间冲突校验。

导出为当前角色可见 JSON，不是完整平台备份。缺少导入恢复入口；私有导出和真实账号资料不应进入公共代码交付。

## 查询投影与实测

`participant_counts` 返回当前身份可见场次的总人数，不附带其他玩家参与明细。V1 的 `dm_counts` 只统计相应上下文可见的完成场次；玩家侧按自己的参与历史，不披露未参与的私有场次。Local Demo 保持原口径。充值日期筛选统一按 Asia/Shanghai，避免 UTC 午夜造成日期错位。云端读取仅给出获授工作区；未完成场次编辑不发送空状态字段。

本地实测消费：应收 38400 分、实际消费 25600 分、优惠 12800 分；余额 10000 分、微信 2800 分、现金 12800 分。作废生成余额 +10000 分冲正，原支付与消费保留但退出营业额和有效提成统计；50000 分充值继续独立计入资金流入。SQL仅静态审查，真实数据库事务与 RLS 未实机执行。

上述消费为原本地验收记录。本轮不更改财务数据模型；共享数据库、RLS和跨设备一致性仍需在真实测试项目配置后验证，不能用手机页面预览或生产构建成功代替。

## 历史 Vite 数据链路实测（2026-10-05）

390px生产预览中两名玩家应收各12800分、实际消费合计25600分；张三余额10000分+微信2800分，玩家2现金12800分。微信少100分时结算被拒绝；双击合法结算仅提交一次。张三余额37200→27200分，营业额1689600→1715200分，有效场次22→23，小王18场/186000分→19场/196000分。

双击充值仅生成一次50000分现金充值，余额77200分；独立充值不计入场次消费。拼场确认4/6→5/6一次；当前规则改为15000分不改已保存的10000分快照。作废退回本场10000分余额支付，余额87200分，营业额与有效场次恢复1689600分/22；刷新后数据仍保存。测试后用本地重置恢复种子基线。

40项自动化测试和8项真实构建环境入口用例通过。公开Publishable配置、Vercel已知metadata和生产HTTPS规则均有回归；真实Supabase项目尚未创建，以上不包含云端事务、RLS或跨设备共享实测。

## Pages发布与数据边界（2026-10-05）

本次不改变表、RPC、金额、统计或持久化模型。`PAGES_BASE_PATH`由工作流从Pages元数据生成，仅控制构建/预览的URL前缀，不是`VITE_`客户端变量，也不参与账号或数据库权限判断。当前前缀为`/jubensha-demo/`，开发仍为`/`；5项新增基础路径回归通过，总测试45项通过。

本次子路径浏览器检查只打开并取消4人结算表单，没有保存新结算或执行真实资金操作。Pages产物仅HTML、JS、CSS三个文件；main可达提交历史的敏感模式及提交路径检查通过，实际环境文件、私人导出和无关材料不在提交范围内。

Pages与本地开发的origin不同，本地演示记录不会随发布迁移。手机、电脑和不同浏览器各有独立数据；同一origin下的不同路径使用同一localStorage命名空间，路径前缀不提供数据隔离。Public仓库公开源码；仅上传dist限制站点文件范围，不提供源码保密或新增服务器身份边界。

该阶段尚无Supabase项目，两项公开构建配置为空。Pages发布目标为无需GitHub/Vercel登录的本设备演示入口。部署实现已本地提交`17447b9`，提交后main敏感模式及路径复核通过；当时推送因缺少GitHub认证失败，该阶段未验证Actions、匿名公网访问、真实云端或跨设备共享。

## V1 云端数据部署（2026-11-18）

据项目所有者说明，测试项目 `jubensha-test` 已创建且未执行业务 SQL。本次只交付首次初始化包。V1 以 42 个外键约束对象归属，支付、钱包流水、退款和提成均可对账。21 张业务表和私有技术表都有 RLS，客户端只可执行两个受检 RPC。玩家与门店档案及资金按对应关系隔离，店长不能把已知外店玩家直接关联到本店。

本地 PostgreSQL 17.12 完成实际建表、种子、并发和拒绝检查；该阶段无云端运行记录。真实 Auth 六个账号、Data API 和跨设备数据一致性需要另验。旧客户端的请求编号是可选的；当前网页 API 层生成编号后的状态见上文。
