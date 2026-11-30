# 微信小程序 V1 · 玩家端骨架

## 当前状态（2026-11-23）

原生小程序工程位于 `miniprogram/`，玩家端 7 个页面与自定义 tabBar 已完成视觉重做，并已在微信开发者工具中以演示模式打开运行。演示模式曾因 API 同步返回普通对象、页面按 Promise 调用而全部卡在“正在加载…”，现已统一包装为 Promise 并补充回归测试。

已通过：

- `node tools/miniprogram-check.js`：36 个文件、7 个页面、4 个 tab，JSON/JS 语法、页面文件齐全、WXML 标签闭合通过。
- `tests/miniprogram-mock.test.js`：登录、首页、拼场、剧本库、我的、场次详情、剧本详情在演示模式下都能结束加载。
- `tests/miniprogram-real.test.js`：真实 Node API 的登录、报名、余额、流水与 401 回登录流程。
- 微信开发者工具热编译各页面和 `custom-tab-bar`，日志无编译错误；尚未做真机验收。

## 视觉

- 纸感底色 + 墨色文字 + 朱砂点缀，标题使用宋体；登录页是一张带齿孔的入场票根。
- 首页：下一场票根、正在拼场、门店与 New 本横滑；拼场/剧本使用日期块和档案卡；我的页是深色会员卡 + 流水时间线。
- 场次详情：全幅封面、人数进度、信息网格、底部固定报名条和上滑报名表单。
- 底部 tab 为 `custom-tab-bar/` 自定义浮层，用 CSS 画图标，不依赖图片资源。


## 页面

| 页面 | 路径 | 内容 |
| --- | --- | --- |
| 登录 | `pages/login/login` | 微信一键登录（演示模式直接进入），DEMO 提示 |
| 首页 | `pages/home/home` | 城市切换、下一场故事、正在拼场、推荐门店、新本速递 |
| 拼场 | `pages/recruitment/recruitment` | 拼场列表、类型筛选、人数进度 |
| 拼场详情 | `pages/session/session` | 场次信息、报名表单、报名状态、分享 |
| 剧本 | `pages/scripts/scripts` | 剧本库、类型筛选 |
| 剧本详情 | `pages/script/script` | 剧本资料、门店报价、收藏 |
| 我的 | `pages/profile/profile` | 会员与余额、余额流水、我的报名、退出登录 |

## 数据模式

`miniprogram/config.js`：

```js
MOCK: true              // true = 本机演示数据；false = 调用真实 API
API_BASE: 'https://api.example.com'
```

- 演示模式使用 `miniprogram/mock/db.js`，数据保存在小程序本地缓存，可在“我的”页重置。
- 正式模式使用 `miniprogram/services/api.js` 的真实接口层，接口定义见 `API_CONTRACT.md`。
- 登录：真实模式调用 `wx.login` 取 code，发往 `POST /api/auth/wechat`，由服务端换 openid 并签发 token。AppSecret 不进入小程序包。

## 打开方式

1. 微信开发者工具 → 导入项目 → 目录选择 `D:\Codex test\xcx\miniprogram`。
2. AppID 可选「测试号」；正式上线前替换为门店自己的小程序 AppID。
3. 演示模式可直接点击「微信登录」体验，无需后端。演示数据保存在本机缓存，旧版本会自动重建为 v2 数据。

## 上线前置条件（需项目所有者处理）

1. 注册小程序主体并取得 AppID / AppSecret。
2. 选择服务类目（建议“生活服务 > 休闲娱乐”或与实际经营范围一致）。
3. 准备已 ICP 备案的 HTTPS API 域名，并在小程序后台配置 request 合法域名。
4. 部署后端服务与 PostgreSQL，执行 `supabase/deploy/01_schema.sql` 并完成微信登录字段迁移。
5. 提交审核前补充隐私协议、用户信息收集说明；报名表单涉及手机号，需在隐私协议中声明。

## 尚未包含

- 门店员工端（场次创建、结算、充值、工资、审计）——留给后续阶段，仍以 Web 后台为主。
- 社区、收藏列表页、微信支付、订阅消息、手机号快捷登录。
- 真实环境联调与真机验收。
