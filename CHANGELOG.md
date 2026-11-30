# 修订记录

## 2026-11-25：首页图片与活动入口

- 首页移除玩家榜单展示，将原入口改为“活动”；新增活动页，按本店 `stores.activity` 现有文字展示，未新增活动数据模型。榜单接口保留。
- 按上传顺序接入本地 LOGO 和三张门店环境示意图；环境图压缩为 JPEG 以控制小程序包体积，原上传文件未修改。
- 新增首页图片、活动跳转与活动内容回归检查；小程序页面数由 8 增至 9，底栏仍为 4 项。
- 检查：`npm test` 80/80、`npm run check`、`node tools/miniprogram-check.js`（42 文件、9 页面、4 tab）均通过；微信开发者工具和真机未实测。

## 2026-11-25：小程序玩家端按参考图改版

- 首页加入门店轮播占位、店铺与 DM 介绍、约车/剧本库入口、本店已玩场次榜单和只读评论；底栏改为首页、剧本、约车、我的。
- 剧本页加入大封面、本店价格、关键词与规格/人数/题材/难度组合筛选；“我的”分开展示会员期限和余额，不设充值与优惠券入口。真实门店图片未提供，页面只显示本地渐变占位。
- 数据层演示版本升至 v4；正式接口按 `store_id` 隔离本店场次、报价、榜单及评论，新增迁移 `003_store_catalog.sql` 和两店同城测试。保留 `store_id` 及现有结算结构。
- 约车页按早场、中场、晚场、修仙筛选本店场次。本轮检查：`npm test` 79/79、服务端测试 71/71、`node tools/miniprogram-check.js`、`npm run check`、`npm run build` 通过。发布校验因演示配置、示例域名与关闭合法域名校验而按预期未通过；微信开发者工具/真机未实测。

## 2026-11-25：小程序玩家端收为单店内容

- 首页移除城市切换与门店数量，保留一张本店信息卡；拼场、剧本、登录、“我的”和服务协议改为本店语义，未改布局、间距或配色。
- 演示数据从四店收为 `s1` 一店，原跨店场次、报名改归本店，报价统一为样例店价格；演示缓存版本 v2→v3，旧演示缓存会重建。
- `store_id`、网页后台和服务端数据结构不变。正式接口仍按城市读取，真实门店归属待部署联调核对。
- 检查：`npm test` 75/75、`node tools/miniprogram-check.js`（39 文件、8 页面、4 tab）、`npm run check`、`npm run build` 均通过；本轮未做微信真机预览。


## 2026-11-23：小程序界面按 Apple HIG 重做（取代同日上午纸感版）

- 安装并采用 `apple-ui-designer`（Apple Human Interface Guidelines）技能：系统灰底 `#F2F2F7`、白色分组卡片、SF Pro 式字号层级、系统灰文字、系统蓝 `#007AFF` 仅用于可点元素；移除渐变、朱砂、票根、宋体标题和浮层 tabBar。
- 登录、首页、拼场、剧本、我的、场次详情、剧本详情全部重做。底部改为全宽纯白 tabBar，四枚线性图标（房子、日历、书、人）；列表改为原生分组行，价格与 `/人` 同行。
- 剧本卡去掉标题重复；封面改为纯色底 + 超大首字水印（裁切出画），不再像占位色块。场次/剧本详情封面加入同源首字水印。
- 登录页压缩中段留白，补《服务协议》《隐私政策》入口；新增 `pages/legal/legal`，登录页与“我的 → 账号”均可进入。正式上线前运营主体、联系方式与数据保存期限需门店确认。
- 其他修正：拼场列表副标题改为 `DM 小王` 以保留完整门店名；会员卡“流水”与余额底部对齐；详情页导航标题去掉书名号；首页“下一场”和“演示”标签不再与动作蓝争抢强调色。
- 复核：9 个测试文件逐个运行 74/74；`node tools/miniprogram-check.js` 通过（39 文件、8 页面、4 tab）；`npm run check`、`npm run build` 通过；微信开发者工具编译并截图核验 4 个 tab、登录与两个详情页。真机、正式 AppID 与部署后接口仍未验收。

## 2026-11-23：小程序演示模式修复与第一版界面重做

- 修复演示模式所有页面停在“正在加载…”：`services/api.js` 的演示接口原来同步返回普通对象，页面统一按 Promise 调用 `then` 会抛错。现在演示接口统一包装为 Promise，并把异常转成 reject。
- 修正两处 `setData(patch, this.applyFilter)` 的回调 `this` 丢失问题，改为显式调用筛选方法；`scripts`、`session` 等页面的 `load()` 返回 Promise，便于测试等待。
- 第一版视觉（后已被同日 Apple HIG 版取代）：纸感底色、墨色文字、朱砂点缀、宋体标题；登录页改为票根卡片，首页增加下一场票根与门店/新本横滑，拼场与剧本改为档案卡片，我的页使用会员卡和流水时间线，场次详情改为封面 + 底部报名弹层。tabBar 改为自定义浮层组件，不再依赖 PNG 图标。
- 演示数据升级到 v2：补 3 条报名记录和 1 场历史已完成场次；演示报名后场次人数会 +1。旧版本地缓存会自动重建。
- 复核：根目录 9 个测试文件逐个运行 74/74（新增 `tests/miniprogram-mock.test.js` 5 条演示模式回归）；`node tools/miniprogram-check.js` 36 个文件、7 个页面、4 个 tab；`npm run check`、`npm run build` 通过。微信开发者工具已热编译 `custom-tab-bar` 与各页面，日志无编译错误；真机与正式 AppID 仍未验收。

## 2026-11-21：导入边界校验与说明同步

- 共享剧本的公共字段在导入预览中禁止改动，确认写库时再次检查；本店价格、展示、新本、可开 DM 仍可更新。
- 「导入本月记录」只接受中国时间当月日期，避免旧账误走结算；页面按钮下方说明、弹窗、Excel 模板、接口与项目文档均按此规则更新。
- 新增跨店剧本隔离和跨月份拦截测试；历史与本月导入测试日期改为相对月份，避免月份推移后失效。
- 本地复核：`npm run test:server` 64/64、`npm test` 69/69、`npm run check`、`npm run build` 均通过；尚未用真实 Excel/WPS 文件、正式 PostgreSQL 16 或部署后的浏览器验证。

## 2026-11-21：开本导入拆分为「历史记录」与「本月记录」

- 场次管理新增两个入口：「导入历史记录」只补录场次和玩家名单，不生成收款、不扣余额、不算 DM 提成；「导入本月记录」按正常结算生成支付、余额流水和提成。两个入口都保留“下载模板 → 解析预览 → 确认导入”的流程，预览不写库，确认后整批事务写入、任一行有错整批回滚。
- 历史补录允许不提供「玩家明细」；只填昵称时，应收按场次价格、实收按应收补齐，仅作存档参考。日期晚于今天会被拦住；状态列一律按已完成存档；离职但仍在门店成员列表里的 DM 可以补录。
- 数据库新增 `sessions.record_only`（`database/migrations/002_record_only_sessions.sql`），历史场次在列表中标记「历史记录」，财务统计和工资统计跳过，避免旧账重复入账。
- 接口新增 `mode=history|settle`，省略时默认 `history`，防止旧客户端误触发财务写入；同步 `README.md`、`API_CONTRACT.md` 与模板填写说明。
- 复核：`npm run test:server` 61/61；根目录 8 个测试文件逐个运行 69/69；`npm run check`、`npm run build` 通过。

## 2026-11-21：报名到结算闭环及状态回显

- 本地 HTTP + PGlite 联测店长建场、玩家报名、店长确认或拒绝、结算、余额扣款、流水与提成；补上手工入场后的重复报名拦截和消费流水的 `session_id`。
- 小程序补上报名状态刷新、401 回登录、拒绝后重报及“我的拼场”折叠；服务端详情返回最近一次报名（含已拒绝），列表返回微秒精度 `created_at`，客户端据此选取最新记录。同步接口契约与四份项目文档。
- 本轮复核：`npm run test:server` 40/40、`npm test` 64/64、`npm run check` 及小程序基础检查通过。真实微信登录、微信开发者工具与真机、真实 PostgreSQL 16 和云端部署尚未验收；发布配置仍为演示值。

## 2026-11-21：小程序发布校验与服务端生产启动保护

- 小程序新增 `node tools/miniprogram-check.js --release [目录]`，拦截演示数据、示例或非 HTTPS API 地址、游客 AppID、关闭合法域名校验和小程序包内密钥；登录页只在演示模式提示本机存储。新增本地 Node API 真实模式测试，覆盖微信登录、报名去重、会员余额、流水及 401 重新登录。
- 服务端生产配置拒绝缺 `DATABASE_URL`、弱或占位 `JWT_SECRET`、启用 `ALLOW_DEV_LOGIN` / `SEED_DEMO`、通配 `CORS_ORIGIN`；演示登录在生产模式固定返回 403。增加数据库与微信请求超时、代理来源配置、部署模板安全设置和备份校验。新库缺 `anon` / `authenticated` 角色时明确报错，部署手册要求由数据库管理员预创建。
- 本轮同步 `PROJECT_BRIEF.md`、`PAGE_MAP.md`、`DATA_MAP.md`、`CHANGELOG.md`，修正当前目标、页面与数据边界，并保留早期网页演示记录作为历史。
- 项目根目录复核：`npm run check`、`npm test`（60/60）、`npm run test:server`（36/36）、`npm run build`、`node tools/miniprogram-check.js`（31 文件、7 页面、4 tab）均通过。当前 `node tools/miniprogram-check.js --release` 按预期失败 4 项：`MOCK=true`、示例 API 域名、`touristappid`、`urlCheck=false`。
- 尚未验证真实云服务器 PostgreSQL、真实 AppID 的 `code2session`、微信开发者工具与真机、备案域名及 Nginx/systemd/备份恢复的实际部署效果；未发布小程序。

## 2026-11-21：独立服务端与原生数据库

### 范围

新增 `server/`（Node.js + PostgreSQL）作为网页后台与微信小程序的统一后端，复用 `supabase/deploy/01_schema.sql` 的 21 张表、事务 RPC 与资金约束。网页端新增 `HttpStore`，配置 `VITE_API_URL` 后从 Supabase REST 切换到自有 API；未配置时仍为本地演示模式。

### 服务端

- 微信登录：`/api/auth/wechat` 用 code 换 openid，首次自动建号，签发 7 天 JWT；`AppSecret` 只在服务端。
- 玩家端 10 个接口全部实现：首页、拼场列表/详情、报名、剧本库/详情、收藏、会员余额、余额流水、我的报名。
- 网页后台：`/api/rpc/demo_read`、`/api/rpc/demo_command`，保留原有角色/门店校验与 `request_id` 幂等。
- 员工登录：`/api/auth/password`；`scripts/set-password.js` 设置账号。
- 开店与开通：`scripts/provision.js` 支持创建商家/门店/店长、添加 DM 或管理员、录入公共剧本，无需手写 SQL。
- 部署包：`server/deploy/` 提供 systemd 单元、Nginx 配置、备份脚本、冒烟脚本与完整部署手册。
- 安全：密码登录与微信登录按访客 IP 限流；生产环境默认关闭演示登录，密码与 JWT 密钥校验在启动时完成。
- 数据库：`database/migrations/001_server_auth.sql` 增加 `wx_openid`、`wx_unionid`、`email`、`password_hash`，并让 `app_private.actor()` 优先读取服务端设置的用户身份。
- 本地默认 PGlite 文件库，无需安装 PostgreSQL；生产必须 `DATABASE_URL`，未配置时拒绝启动。

### 修复

- `js/demo-data.js`：DM 与管理员用户缺少 `wechat` 字段，导致 `database/seed.sql` 在真实 PostgreSQL 上触发 `not null` 约束、整库种子失败。已补齐字段并重新校验种子一致性。

### 验证

- `server/ npm test`：18/18 通过（真实 PostgreSQL 引擎 PGlite：建库、种子、微信登录、报名、满员、收藏、余额隔离、跨店 403、充值幂等、登录限流；另有 5 项直接加载小程序 `services/api.js` 的契约测试）。
- 根目录测试：50/50 通过（新增 HTTP 模式与配置校验测试）。
- `npm run check`：通过。
- `npm run build`：17 模块，无警告。构建脚本改用 Vite 原生配置加载（`--configLoader native`），绕开 Windows 网络盘探测在该环境下触发的 EPERM；旧的只读 `dist/` 已清理并重新生成。
- 本地实跑：`npm run migrate` 建库 28 用户/3 门店/26 场次；服务启动后健康检查、演示登录、`demo_read` 均返回正确数据。
- 开店实跑：空库依次执行 `provision.js store/staff/script`，店长账号登录成功，添加本店剧本并创建场次，全程无手写 SQL。
- 浏览器实测（生产构建 + 真实 HTTP 后端）：账号密码登录 → 切换门店管理员 → 工作台显示真实数据 → 张三百元充值成功（¥372→¥373）→ 刷新页面自动恢复登录与身份，数据库流水为 `recharge 100`、备注“浏览器验收充值”。

### 未验证

- 真实云服务器 PostgreSQL 16、真实小程序 AppID 的 `code2session`、微信开发者工具、真机与 ICP 备案域名。
- 微信支付、退款与对账未接入。

## 2026-10-04：概念版完善与说明文档

### 范围

以浏览器原生应用和现有初稿为基础，按基础、账户、场次、结算、拼场、玩家端、社区、平台八阶段完善。保留本地及 Supabase 两种运行模式，不增加正式支付、微信小程序或复杂 SaaS 功能。

### 文档

- 新增 `README.md`：Windows 启动、演示身份、20 项核心操作、导出重置、Supabase 建库与账号绑定、财务口径、常见错误和交付目录。
- 新增 `PROJECT_BRIEF.md`：范围、阶段、数据规模、功能边界与未联调限制。
- 新增 `PAGE_MAP.md`：各角色导航、详情弹窗与权限入口。
- 新增 `DATA_MAP.md`：关系图、各表用途、整数分、原子结算、作废与统计口径。
- 新增本修订记录；不包含真实凭据或私人业务数据。

### 验证状态

- `npm run check`：通过。
- `npm test`：29/29 通过，0 失败。
- `node tools/seed.js --check`：通过，不修改种子。
- HTTP：`http://127.0.0.1:5173/` 返回 200。
- 本地浏览器：20 项核心操作全部通过，附加模块与五种视口通过，控制台 0 警告/错误。
- 测试后已重置演示数据；真实 Supabase 仍未联调。

当前真实 Supabase URL 和公开 key 未配置，未在真实云端项目执行 schema / seed、Auth 跨账号联调或事务与 RLS 实机验收。不能将本地通过视为云端部署完成。

### 交付与来源

源码、配置模板、SQL、测试、README 与四份项目文档可作为交付文件。虚构资料由 `js/demo-data.js` 生成，视觉占位来自页面代码与 `css/`。本次新建的说明文档没有修改前原文件，因而无相应文档备份。

实际验收记录：`_artifacts/verification.md`；截图：`_artifacts/screenshots/`；日志：`_artifacts/logs/`。真实登录资料、浏览器私人数据导出与含私人信息的日志不建议提交。

### 源码与测试修订文件

- `js/app.js`：身份/页面保留、获授门店选择、编辑入口、结算汇总、危险操作、失败提示、收藏与搜索保护。
- `js/pages.js`：城市筛选、真实首页数据、门店社区回复、人数与前后余额显示。
- `js/ui.js`：明确按钮类型、选择器可访问名称。
- `js/domain.js`：写入字段白名单、实际日期与权限、编辑、DM冲突、公开数量投影。
- `js/utils.js`：日期/时间/月有效性、月末与上海时间、中文状态。
- `js/store.js`：浏览器Web Locks、写入失败与冲突提示；消除Node测试挂起。
- `js/finance.js`：充值统计的上海时区日期。
- `js/api.js`：配置校验、会话刷新、仅401安全重试、空响应处理。
- `js/auth.js`：云端真实角色与门店上下文。
- `js/demo-data.js`：保留重点数据、调整虚构场次时间。
- `css/main.css`、`css/admin.css`、`css/mobile.css`：溢出、侧栏滚动、手机标题与弹窗布局。
- `database/schema.sql`：编辑RPC、权限/角色读取、冲突约束、可见人数投影。
- `database/seed.sql`、`tools/seed.js`：统一种子来源和固定快照一致性检查。
- `tests/domain.test.js`：20项业务测试；新增支付防覆盖、日期、编辑、权限、存储、时区回归。
- `tests/api.test.js`：新增9项无真实网络的API模拟回归。

说明文档、源码与SQL可提交。`_artifacts`为采用的验收记录及过程材料，可按需作为附件，不参与应用运行。没有新增第三方运行依赖、真实支付、追踪埋点或远程发布。

## 2026-10-05：生产构建与公开手机测试准备

### 范围

保留原生 JavaScript、既有 UI 和业务模型，引入 Vite 开发/构建/预览；升级公开数据库配置、安全忽略、手机布局和 Vercel 部署说明。不增加业务模块或把开发服务当作公网服务器。

### 文档同步

- `README.md`：安装、dev/LAN/build/preview、.env.local、Publishable Key白名单、构建时公开配置、GitHub私有仓库及Vercel HTTPS部署步骤。
- `PROJECT_BRIEF.md`：Vite与dist托管方式、本设备Demo和Auth/RLS共享数据边界、本轮范围。
- `PAGE_MAP.md`：根入口路由、无SPA rewrites、手机验收范围及云端隐藏重置入口。
- `DATA_MAP.md`：沿用统一适配器、设备/origin隔离、Vite配置和跨设备共享条件，保留财务模型。
- 本修订记录保留原本地29项测试与20步验收为历史事实，不据此宣称本轮通过。

### 备份与证据

修改前文件保存在 `_artifacts/backups/before-public-demo-20261004-234917/`。本轮报告使用 `_artifacts/public-demo-verification.md`，日志使用 `_artifacts/public-demo-logs/`，截图使用 `_artifacts/public-demo-screenshots/`。

当前Supabase项目尚未创建，配置为空，本轮完成接入准备，真实SQL/RLS/Auth跨账号联调在测试项目建立后进行。没有已核实的GitHub推送、Vercel发布或HTTPS公网URL。本轮本地生产预览验收通过，历史验收与公开部署分别记录。

### 实际源码与配置修订（25个文件）

- `package.json`、`package-lock.json`：Vite8.3.2依赖、Node版本范围、dev/build/preview及start兼容别名。
- `config.js`、`vite.config.js`：Vite公开环境配置、Publishable白名单、旧变量别名、生产HTTPS、Vercel精确metadata兼容及客户端暴露范围。
- `vercel.json`、`.env.example`、`.gitignore`：npm ci/build/dist部署设置，无rewrites；空变量模板；依赖、产物、实际环境文件及本地材料忽略。
- `index.html`：viewport-fit=cover及移动端入口配置。
- `js/api.js`、`js/app.js`、`js/ui.js`、`js/pages.js`：统一数据适配器、网络状态反馈和重复提交防护、原生手机抽屉/焦点、44px菜单、本设备Demo提示、云端隐藏重置。
- `css/main.css`、`css/admin.css`、`css/mobile.css`：移动安全区、抽屉、按钮、单列表单与长结算弹窗、卡片和溢出处理。
- `tests/api.test.js`、`tests/config.test.js`、`tests/ui.test.js`：新配置、重试、模式与界面权限回归，保留原业务测试。
- `tools/check.js`、`tools/server.js`：根配置语法检查及旧静态服务退役指引。
- `README.md`、`PROJECT_BRIEF.md`、`PAGE_MAP.md`、`DATA_MAP.md`、`CHANGELOG.md`：运行、部署、目录分类与真实验收结果同步。

### 最终检查

- `npm test`：40/40通过，0失败。
- `npm run check`、`node tools/seed.js --check`、`npm run build`：通过，种子核对只读，无构建警告。
- Vite真实构建环境入口：8/8通过，证据为 `_artifacts/vite-env-entry-check/run-AONUnh/checks.json`。
- 产物：17模块；CSS20.07kB（gzip5.09）、JS80.63kB（gzip27.12）；资源哈希以当前dist为准。
- HTTP私有路径返回与首页一致的HTML且不返回私有文件源码；不将结果表述为全部404。
- 4173生产预览：六种宽度及玩家首页/个人中心/拼场列表/后台工作台/5人长结算表单无整页横向溢出；375/390/430px抽屉焦点、Escape及遮罩关闭通过。
- 390px业务：组合支付、错误金额拒绝、双击只保存一次、余额充值、会员续期、拼场确认、历史快照、作废退款/统计恢复和刷新持久化通过。浏览器0警告/错误，测试后恢复初始演示。

日志位于 `_artifacts/public-demo-logs/`，采用的后台概览截图为 `_artifacts/public-demo-screenshots/admin-final-390.jpg` 和 `admin-final-desktop.jpg`。源码/配置/测试/文档可提交；dist由构建生成，验收材料可独立作为附件，备份与实际配置不提交。真实Supabase和公网HTTPS仍未联调。

该阶段结束时Git远程为空；gh/vercel不在PATH，没有安装CLI、推送或发布。Vercel Dashboard浏览器会话跳转至登录页，需要登录；直接读取登录页超时不作为已发布证据。当前远程及发布状态以下述Pages阶段为准。

## 2026-10-05：GitHub Actions + Pages 公开演示

### 范围与文件

采用已创建的Public仓库`smz30301/jubensha-demo`，目标是让手机访客无需GitHub/Vercel账号直接进入DEMO ONLY身份入口。本地origin已绑定`https://github.com/smz30301/jubensha-demo.git`；公开源码与仅上传dist的站点文件范围分别说明。

本次修订8个文件：

- `.github/workflows/deploy-pages.yml`：main推送及手动运行触发；Node24安装、检查、测试、构建；固定SHA的官方Actions，仅dist上传部署。
- `vite.config.js`：构建/预览读取Pages元数据生成的`PAGES_BASE_PATH`，开发固定`/`，未配置时普通构建/预览为`/`；不固定业务仓库名。
- `tests/build-base.test.js`：5项路径回归，覆盖根路径、仓库改名、开发固定路径、非法路径拒绝及客户端变量范围。
- `README.md`：当前Public仓库、Pages配置/推送/进度/匿名入口、公开Variables、错误排查及交付目录，Vercel改为备用历史方案。
- `PROJECT_BRIEF.md`、`PAGE_MAP.md`、`DATA_MAP.md`、`CHANGELOG.md`：本次范围、子路径入口、数据边界和实际验证状态。

未调整业务模型或页面功能；`vercel.json`保留备用，`.env.example`仍为原两项公开空值模板，无新增依赖。

### 本地检查与部署状态

- `npm ci`：成功，15个依赖安装、16个包审计、0漏洞。
- `npm run check`：通过。
- `npm test`：45/45通过，原40项及新增5项路径回归。
- 普通无变量构建：通过，资源引用为根路径`/assets/`。
- Pages子路径构建：通过，17模块，无构建警告；HTML0.88kB（gzip0.57）、CSS20.07kB（gzip5.09）、JS80.64kB（gzip27.13）。本次资源为`index-C2Ks4grH.js`及`index-C8_M9cwC.css`。
- HTTP：开发根入口、`4173/jubensha-demo/`预览及两个资源200、无跳转；私有路径返回同首页HTML且不含对应源码。dist仅HTML/JS/CSS三个文件。
- 子路径浏览器：375/390/430px的玩家首页、个人中心、管理员工作台、4人长结算无横向溢出；底栏44px，抽屉Tab操作、Escape和焦点恢复通过；长结算内容3367–3391px，确认按钮44px且可触达。仅打开后取消，未保存结算，控制台0警告/错误。
- 敏感模式及路径：本地文本与提交后main可达历史复核通过，没有候选；无关材料不进入main提交范围。

部署实现已在main本地提交`17447b9`（8个文件）。首次推送因缺少可用GitHub认证失败，未上传远程；当前浏览器访问Pages设置显示Page not found，未取得设置操作权限。发布需仓库所有者正常登录、推送main并将Settings→Pages→Source设为GitHub Actions。Actions构建部署和匿名HTTPS入口尚未核实。预期网址为`https://smz30301.github.io/jubensha-demo/`，不作为已发布地址。Supabase项目尚未创建，真实云端共享、真实Safari和微信手机浏览器未实测；桌面视口或本地构建不代替这些验证。

### 备份与交付材料

修改前五份文档保存在`_artifacts/backups/before-github-pages-20261005-152506/`。本次报告为`_artifacts/github-pages-verification.md`，日志为`_artifacts/github-pages-logs/`，截图为`_artifacts/github-pages-screenshots/`；原`public-demo-`材料保留为Vite/Vercel准备阶段历史证据。

工作流、源码配置、测试和五份文档可提交到Public仓库；dist由Actions构建上传，依赖、实际环境文件、私人导出、备份与本地验收过程材料不提交。

## 2026-11-18：Supabase V1 首次数据库部署包

- 新增 `supabase/deploy/` 六份 SQL：预检、结构、权限、基础种子、Auth UID 模板和只读核验；另有部署手册及真实用户验收方案。新增 `SUPABASE_DEPLOYMENT_AUDIT_V1.md`；同步 README、项目范围、页面及数据说明和本记录。
- 保留原 `database/schema.sql`、`database/seed.sql`、旧审查报告与应用源码。V1 仍有 21 张业务表和两个原签名 RPC；增加 1 张私有请求记录表，最终 10 个函数、13 个更新时间触发器、22 条 RLS 策略、21 个显式索引和 42 个外键。
- 关闭默认直连与匿名 RPC，修复本店上下文附加外店客户、全局联系方式串店、门店剧本 DM 校验和财务关联。保留余额行锁、结算事务和每场唯一提成；自动退款对应原扣款，四种资金动作可选请求 UUID，网页未生成该编号。
- 独立 PostgreSQL 17.12：110/110 检查项通过，复现旧种子非空错误，验收新包、权限拒绝、双连接扣款和停权竞态、整笔回滚、退款、提成快照。现有 JavaScript 语法、45 项测试与原种子快照核对均通过。
- 已知测试项目名 `jubensha-test`。未连接或写入 Supabase，未验证真实 Auth/Data API，未修改线上站点、提交或推送 Git。真实六账号验收后才继续启用客户端配置。

五份修改前文档在 `_artifacts/backups/before-supabase-deployment-20261118-173753/`，采用的验证记录在 `_artifacts/supabase-deployment-test/local-run-20261118T101332400138Z/results.json`。便携运行库、临时数据库、备份、日志和已填绑定稿不提交。
