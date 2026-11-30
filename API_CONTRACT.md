# 小程序 API 契约 v1

> 实现状态（2026-11-21）：`server/` 已按本契约实现全部接口，集成测试覆盖登录、报名、满员、收藏、余额隔离与幂等。仅新增 `GET /api/auth/me`（当前用户、角色、可切换门店）作为辅助接口；字段与错误格式不变。

面向微信小程序的业务接口。小程序端已按本契约实现调用层（`miniprogram/services/api.js`），后端按此实现即可直接切换。

## 基本约定

- 传输：HTTPS + JSON；域名必须已完成 ICP 备案并加入小程序后台“request 合法域名”。
- 认证：`Authorization: Bearer <token>`。token 由登录接口签发，建议 JWT，有效期 7 天，过期返回 401。
- 金额：一律整数分；时间：`YYYY-MM-DD` 与 `HH:mm`；时间戳 ISO 8601。
- 成功：HTTP 200，直接返回数据对象。
- 失败：HTTP 4xx/5xx，返回 `{ "message": "给用户看的中文提示" }`。401 表示登录失效，小程序会清除本地会话并回到登录页。
- 角色：v1 仅开放玩家端接口；门店员工接口见后续契约，不复用玩家接口越权。

## 1. 微信登录

`POST /api/auth/wechat`

```json
{ "code": "wx.login 返回的 code" }
```

服务端用 AppID + AppSecret 调 `code2session` 换取 openid，查找或创建用户，签发 token。

```json
{
  "token": "jwt...",
  "user": { "id": "u_123", "nickname": "微信玩家", "city": "青岛市", "avatar": "" }
}
```

## 2. 首页

`GET /api/home?city=青岛市`

```json
{
  "cities": ["青岛市", "济南市"],
  "recruitments": [Session],
  "stores": [Store],
  "new_scripts": [ScriptOffer]
}
```

仅返回该城市、状态为 `recruiting` 的拼场，按日期时间升序，最多 6 条。`new_scripts` 取该城市门店标记为新本且展示中的剧本。

## 3. 拼场列表

`GET /api/recruitments?city=青岛市`

返回 `[Session]`，按日期时间升序。`Session` 中必须包含 `script_name`、`script_type`、`cover`（0–3）、`store_name`、`city`、`dm_name`、`joined`、`expected`、`price`、`status`、`note`。

## 4. 拼场详情

`GET /api/recruitments/:id`

返回 `Session`，另加：

```json
{
  "my_application": { "status": "pending", "nickname": "张三" },
  "can_apply": false
}
```

`my_application` 为 `null` 表示没有报名记录；返回最近一条报名记录，包括 `rejected`。`can_apply` 仅在场次仍招募、未满员，且没有报名或最近一次报名已拒绝时为 true。

## 5. 报名

`POST /api/recruitments/:id/applications`

```json
{ "nickname": "张三", "phone": "138...", "wechat": "", "note": "新手" }
```

校验：昵称必填；电话与微信至少一项；场次报名中；未满员；同一用户同一场次不得重复报名（被拒绝后可重报）。
成功返回 `{ "ok": true }`，报名状态为 `pending`，**不占用人数**，由门店确认后转为正式参与者。

## 6. 剧本库

`GET /api/scripts` → `[Script]`

`GET /api/scripts/:id` → `Script` + `offers`：

```json
{
  "id": "b1", "name": "年轮", "players": 5, "duration": 4,
  "type": "推理", "difficulty": "入门", "publisher": "...", "intro": "...", "cover": 0,
  "offers": [{ "store_id": "s1", "store_name": "...", "city": "青岛市", "price": 12800, "is_new": true }],
  "favorite": false
}
```

`offers` 只包含展示中的门店剧本。

## 7. 收藏

`POST /api/me/favorites`

```json
{ "target_type": "script", "target_id": "b1" }
```

切换收藏，返回 `{ "favorite": true }`。

## 8. 我的会员与余额

`GET /api/me/memberships`

```json
[{ "store_id": "s1", "store_name": "...", "city": "青岛市", "is_member": true, "expires_on": "2027-03-01", "balance": 37200 }]
```

只返回当前 token 对应用户的记录；余额由服务端从余额流水汇总，不接受客户端传入。

## 9. 我的余额流水

`GET /api/me/ledger?store_id=s1`

```json
[{ "id": "t1", "store_id": "s1", "delta": 50000, "type": "recharge", "note": "现金充值", "before_balance": 0, "after_balance": 50000, "created_at": "2026-11-21T10:00:00+08:00" }]
```

## 10. 我的报名

`GET /api/me/applications`

```json
[{ "id": "a1", "session_id": "g0", "script_name": "年轮", "store_name": "...", "date": "2026-11-22", "time": "19:00", "status": "pending", "nickname": "张三", "note": "", "created_at": "2026-11-21T10:00:00Z" }]
```

## 11. 门店批量导入（Web 后台）

鉴权：`Authorization: Bearer <JWT>`，仅本店管理员。请求体是表格原始字节，文件名放在 `X-File-Name`（URL 编码）。单次最多 8 MB / 2000 行。

```text
GET  /api/import/template?kind=scripts|sessions
POST /api/stores/:storeId/import/scripts?dry_run=1|0
POST /api/stores/:storeId/import/sessions?mode=history|settle&dry_run=1|0
```

- `dry_run=1` 只解析和校验，不写库；`dry_run=0` 整批写入，任何一行有错整批回滚。
- `scripts` 表格首张数据表列：`剧本名称、人数、时长（小时）、类型、难度、性别配置、发行方、简介、门店价格（元）、是否展示、是否新本、可开DM`。同名剧本在其他门店使用时，公共资料变更会被拒绝；本店价格、展示、新本及可开 DM 仍可更新。
- `sessions` 表格包含 `开本记录`（`日期、时间、剧本、DM、预计人数、价格（元）、类型、状态、备注`）和可选的 `玩家明细`（`日期、时间、剧本、DM、玩家昵称、手机号、应收（元）、实收（元）、优惠（元）、支付方式、备注`）。
- `mode=history`：历史补录，写 `sessions.record_only=true`；只写场次和玩家名单，不生成 `session_payments`、`balance_transactions`、`commission_records`，也不扣余额。日期不得晚于今天。
- `mode=settle`：只接受中国时间当月日期；已完成场次按正常流程生成支付、余额流水和 DM 提成，待开场场次仅排入日程。已完成场次需要逐人玩家明细和 DM 提成规则。
- `mode` 省略时默认 `history`，避免旧客户端误触发财务写入。
- 响应包含 `summary`（`create / update / complete / record / errors / warnings`）、逐行 `rows` 和 `applied`；历史补录的 `applied` 为 `{ recorded, participants, players_created }`。

## 数据对象

`Store`：`id, name, city, address, hours, phone, intro, activity`
`Script`：`id, name, players, duration, type（推理/情感/欢乐）, difficulty（入门/进阶/困难）, publisher, intro, cover`
`Session`：`id, store_id, script_id, script_name, script_type, dm_id, dm_name, store_name, city, date, time, expected, joined, price, type, status（recruiting/confirmed/completed/cancelled）, note, cover, record_only`

## 与旧数据模型的关系

- 用户：`users` 增加 `wx_openid`（唯一）、`wx_unionid`（可空），保留手机号作为跨端合并键。
- 报名：沿用 `recruitment_applications`，状态映射 `pending / confirmed / rejected`。
- 会员余额：沿用 `store_customers.balance` 与 `balance_transactions`，所有写入仍走服务端事务。
- 门店端写操作（开本、结算、充值、工资）沿用现有 `demo_command` 的事务语义，另行定义员工接口，不放进小程序玩家接口。
