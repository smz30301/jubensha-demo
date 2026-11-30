# jubensha-test 真实用户权限与资金验收

仅在项目所有者批准部署并完成手册的步骤后执行。使用虚构测试账单。验收分为两层：`05_verify_database.sql` 检查结构权限和对账；以下测试通过 **真实 Supabase Auth 登录后获得的用户会话** 检查 Data API 和 RPC。SQL Editor 的 `postgres` 成功、`SET ROLE` 模拟成功都不能替代这一步。

## 六个测试账号

| 创建用途 | 模板占位符 | 业务槽位 | 预期范围 |
| --- | --- | --- | --- |
| A 店管理员 | `REPLACE_AUTH_ADMIN_A` | `deploy-v1-admin-a` | 只管理 `deploy-v1-store-a` |
| A 店 DM | `REPLACE_AUTH_DM_A` | `deploy-v1-dm-a` | A 店自己的场次及提成 |
| A 店玩家 | `REPLACE_AUTH_PLAYER_A` | `deploy-v1-player-a` | 自己的 A 店初始余额 10,000 分 |
| B 店管理员 | `REPLACE_AUTH_ADMIN_B` | `deploy-v1-admin-b` | 只管理 `deploy-v1-store-b` |
| B 店 DM | `REPLACE_AUTH_DM_B` | `deploy-v1-dm-b` | B 店自己的场次及提成 |
| B 店玩家 | `REPLACE_AUTH_PLAYER_B` | `deploy-v1-player-b` | 自己的 B 店初始余额 5,000 分 |

`deploy-v1-store-a2` 是同商家不同门店的反例，默认不绑定账号。先做未报名时的双店隔离测试，再做授权加入测试。另测一条未携带用户会话的请求；若有单独的未绑定 Auth 测试账号，再验证该账号只能登录 Auth、不能进入业务系统。六个账号都不得拥有平台权限。

## 执行方法

正向操作可在本地配置好的云模式页面操作。每次“**切换身份 → 退出登录**”后再换账号，或者使用独立浏览器会话。页面隐藏按钮不能验证后端拒绝；越权和带请求编号的重试使用同一项目的 RPC 请求。认证只用公开 Publishable Key 与对应测试账号的用户会话。

以下片段可在项目目录 `D:\Codex test\xcx` 的 **PowerShell 7** 中使用，不需要安装 Supabase CLI。先通过受控环境提供 `VITE_SUPABASE_URL`、`VITE_SUPABASE_PUBLISHABLE_KEY`、`SUPABASE_TEST_EMAIL`、`SUPABASE_TEST_PASSWORD`。每次切换账号重新设置相应的测试登录环境，变量值不写入脚本、不打印、不分享。

```powershell
Set-Location -LiteralPath 'D:\Codex test\xcx'
$qaUrl = ([string]$env:VITE_SUPABASE_URL).TrimEnd('/')
$qaKey = $env:VITE_SUPABASE_PUBLISHABLE_KEY
if ($qaUrl -notmatch '^https://[a-z0-9-]+\.supabase\.co$' -or $qaKey -notmatch '^sb_publishable_') {
  throw '请核对目标测试项目的 HTTPS 地址与公开 Publishable Key'
}

function Get-QaUserToken {
  try {
    $session = Invoke-RestMethod -Method Post -Uri "$qaUrl/auth/v1/token?grant_type=password" `
      -ContentType 'application/json; charset=utf-8' -Headers @{ apikey = $qaKey } -MaximumRedirection 0 -TimeoutSec 20 `
      -Body (@{ email = $env:SUPABASE_TEST_EMAIL; password = $env:SUPABASE_TEST_PASSWORD } | ConvertTo-Json -Compress)
  } catch { throw 'Auth 登录失败：请核对测试项目、账号和邮箱确认状态' }
  if (-not $session.access_token) { throw 'Auth 未返回用户会话' }
  $session.access_token
}

function Invoke-QaApi {
  param(
    [ValidateSet('GET','POST','PATCH')] [string]$Method,
    [ValidatePattern('^/rest/v1/(rpc/(demo_read|demo_command)|store_customers|balance_transactions|users|store_members)(\?.*)?$')]
    [string]$Path,
    [hashtable]$Payload,
    [string]$UserToken
  )
  $headers = @{ apikey = $qaKey }
  if ($UserToken) { $headers.Authorization = "Bearer $UserToken" }
  $argsForRequest = @{
    Method = $Method; Uri = "$qaUrl$Path"; Headers = $headers
    SkipHttpErrorCheck = $true; MaximumRedirection = 0; TimeoutSec = 25
  }
  if ($null -ne $Payload) {
    $argsForRequest.ContentType = 'application/json; charset=utf-8'
    $argsForRequest.Body = $Payload | ConvertTo-Json -Depth 15 -Compress
  }
  try { $response = Invoke-WebRequest @argsForRequest }
  catch { throw '请求未获得 HTTP 结果：请检查网络；先核对账本再决定是否重试' }
  $parsed = $null
  if ($response.Content) {
    try { $parsed = $response.Content | ConvertFrom-Json -AsHashtable -ErrorAction Stop }
    catch { $parsed = $null }
  }
  [pscustomobject]@{ Status = [int]$response.StatusCode; Code = $parsed.code; Data = $parsed }
}

$qaToken = Get-QaUserToken
# 例：以 A 店管理员登录后，查询本店和伪造的 B 店上下文。只显示状态，不输出头或响应原文。
$ok = Invoke-QaApi POST '/rest/v1/rpc/demo_read' @{ p_role='admin'; p_store='deploy-v1-store-a' } $qaToken
$denied = Invoke-QaApi POST '/rest/v1/rpc/demo_read' @{ p_role='admin'; p_store='deploy-v1-store-b' } $qaToken
$ok.Status
$denied | Select-Object Status,Code
```

每个 RPC 写请求的 JSON 顶层键为 `p_role`、`p_store`、`p_action`、`p_payload`。玩家和平台读取用 `p_store=$null`；门店角色填授予的店 ID。匿名试验省略 `UserToken`，只传公开 key。必要时在开发者工具或 HTTP 客户端查看最少结果字段；不要复制完整响应或会话头。拒绝的 HTTP 状态可能因 Data API 版本而异，应核对错误类目与**无业务副作用**。保存证据只记录角色代号、步骤、状态码、脱敏结果和前后计数。

## 权限矩阵

| 步骤 | 正向验收 | 必须拒绝或不可见 |
| --- | --- | --- |
| P1 未登录 / 未绑定 | 未登录可到页面入口；已绑定账号可进入本人工作区 | 匿名执行两个 RPC、直接读业务表均失败；未绑定账号调用 RPC 提示先绑定 |
| P2 A、B 店管理员各自读取 | `demo_read('admin', 本店)` 可见本店客户微信测试标记、场次、提成 | A 不能切 B 或同商家 A2；B 不能切 A。用合法本店上下文也看不到外店余额、联系方式、私密场次备注、订阅和审计记录 |
| P3 A 店写 B 数据 | A 可为 A 玩家更新会员与本店档案 | 在 `p_store=deploy-v1-store-a` 调 `customer`（传 B 玩家 ID）、`balance`、`player_update` 均失败；不能凭报名之外的方式制造 A 店客户关系。用 `session_status` 传 `deploy-v1-private-b` 失败，B 场次仍 confirmed |
| P4 A、B 店 DM | 可看本店自己的场次和提成、给自己的场次添加本店客户；停用再启用须由同店管理员操作 | 不可看玩家钱包、联系方式或他人提成；不能修改会员、余额、结算或处理别人的场次。直接拿 B 玩家 ID 加入 A 场次失败 |
| P5 A、B 店玩家 | 只有各自的余额、会员、流水、报名及自己的支付；公开门店、拼场人数和社区内容可读 | 另一人的流水和余额不可见，公开拼场没有内部备注，下架帖和其他点赞者身份不可见；伪造 `p_role=admin/platform`、门店参数或修改本地登录界面身份字段均不能提升权限 |
| P6 表直连与资料冒充 | 使用两个受控 RPC 的授权路径仍正常 | 三种已绑定角色直连 `/rest/v1/store_customers` 或 `/rest/v1/balance_transactions` 读写失败；`PATCH users` 尝试改 `auth_id/is_platform`、写入 `store_members` 均失败。禁止为测试补权或暴露 `app_private` |
| P7 自愿报名后跨店 | A 玩家用 `apply` 报 B 公开拼场 `deploy-v1-recruit-b`，B 管理员用 `confirm_application` 确认后才建立 B 店账户（余额 0） | A 管理员不能确认 B 报名；B 改本店别名/联系方式后，A 店档案与玩家的全局昵称不变。玩家自报 `user_id` 不改变报名实际所有者 |

可对照本包 ID 构造负例。A 管理员尝试以自己的店铺关联 B 玩家：

```powershell
$attempt = Invoke-QaApi POST '/rest/v1/rpc/demo_command' @{
  p_role='admin'; p_store='deploy-v1-store-a'; p_action='customer'
  p_payload=@{ store_id='deploy-v1-store-a'; user_id='deploy-v1-player-b'; is_member=$false }
} $qaToken
$attempt | Select-Object Status,Code
```

验收条件是写入失败，之后 A 店没有新增 B 玩家账户。不要用管理员表编辑器补造本店关系再测试越权，否则前提已变化。

## 资金与并发

先执行 `05`，在未动过的 A 店钱包（10,000 分）上做 F1。两终端各用真实 A 店管理员登录；为两场使用不同的 `request_id`。使用不同网络/设备可以附加验证，不能替代后台计数。

```powershell
# 第一终端=i 1，第二终端=i 2。在两个端分别准备后同时调用。
$i = 1
$sessionId = "deploy-v1-race-a$i"
$attemptPayload = @{
  p_role='admin'; p_store='deploy-v1-store-a'; p_action='settle'
  p_payload=@{
    session_id=$sessionId
    request_id=[guid]::NewGuid().ToString()
    rows=@(@{
      id="$sessionId-player"; actual=6500; discount=0
      payments=@(@{ method='balance'; amount=6500 })
    })
  }
}
$settled = Invoke-QaApi POST '/rest/v1/rpc/demo_command' $attemptPayload $qaToken
$settled | Select-Object Status,Code
```

| 步骤 | 操作 | 必须观察到 |
| --- | --- | --- |
| F1 并发扣款 | 两端提交以上不同场次 | 一单结算、一单不足；余额 3,500 分。成功场次有 1 支付、1 余额扣款、1 提成，另一场次仍 confirmed，三类记录皆无。若未观察到请求重叠，记为连续扣款，不能记为并发证据 |
| F2 超时重试与重复结算 | 在成功端原样重发保存的 `$attemptPayload`；再以空请求编号（去掉该键）或新编号试图结算该场；用旧编号改金额试一次 | 完全相同的编号与内容重放成功且不再次入账；新编号或无编号仍被已结算状态挡住；原编号换内容报冲突 |
| F3 作废和退款 | 对成功场次用 `p_action='void'`、`p_payload=@{session_id=…;reason='验收作废';request_id=…}`。成功后原样重发，再用新编号试一次 | 只退 6,500 分，余额回 10,000；退款 `reverses_id` 指向原扣款；场次 voided、提成只有一条且 voided=true。新编号不再退款 |
| F4 正常充值及手工修正 | `balance`：本店玩家，`type='recharge'`、`amount=500`、`payment_method='cash'`、备注非空、独立请求编号；同编号重试。另测 `type='correction'` 和 `direction='minus'` | 充值一次、余额 10,500；手工修正分录有操作人、前后余额和审计。超过余额扣减整笔拒绝。两笔真实独立充值应使用不同编号 |
| F5 工资调整、提成快照 | 管理员用 `wage` 为本店 DM 记补贴，例如 `month='2026-11',type='subsidy',amount=200,note='测试补贴'`，同编号重放；修改对应 `rule` | 工资调整与审计仅一次；修改规则后历史场次提成金额及快照不变。非本店 DM 或普通账号不允许发起 |
| F6 组合支付与金额不符 | 用新的测试场次混用余额与现金；提交一份合计不等于实际额、或第二个玩家余额不足的结算；再作废一笔成功的组合支付 | 失败不留下任何一方支付/扣款/提成；成功作废只退余额部分，现金或其他渠道不自动退款，原支付记录仍保留 |

若需更容易观察重叠，可在**没有其他人在使用的测试项目**的 SQL Editor 用一个短事务持有 `pg_advisory_xact_lock(20261004)`，两端请求应同时等待。仅管理员检查 `pg_locks` 和 `pg_stat_activity.wait_event='advisory'`（不读取或分享请求正文），确认排队后提交该短事务。持有期间会暂停所有写 RPC；不要在业务库操作。

`balance`、`wage` 请求中的 `store_id` 须与 `p_store` 相同。当前页面不会生成 `request_id`，编号保护通过上述直接 RPC 验收。页面报网络错误时先核对账本；不带编号的重复充值/工资调整仍可能被当作另一笔合法操作。

最后在项目所有者 SQL Editor 再执行 `05_verify_database.sql`。必须看到 `DATABASE_VERIFY_OK`、`auth_slots_bound=6`，且上述真实用户负例未产生副作用。不能因为 SQL Editor 读到表数据就认为 RLS 已对真实用户生效。真实跨设备 Auth、PostgREST 返回和页面行为须记在验收记录中；关闭测试会话，不上传带真实 UID 或鉴权信息的日志。
