import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import path from 'node:path'
import { readFileSync } from 'node:fs'

import { fileURLToPath } from 'node:url'
import { openDatabase } from '../server/src/db.js'
import { prepareDatabase } from '../server/src/schema.js'
import { createApp } from '../server/src/app.js'
import { loadConfig } from '../server/src/config.js'

const miniRoot = fileURLToPath(new URL('../miniprogram/', import.meta.url))

const config = loadConfig({
  NODE_ENV: 'test',
  JWT_SECRET: 'test-secret-for-miniprogram-real-mode',
  ALLOW_DEV_LOGIN: '0',
  WECHAT_APPID: 'wx-mini-appid',
  WECHAT_SECRET: 'wx-mini-secret',
})

const wechatFetch = async (url) => {
  const code = new URL(url).searchParams.get('js_code')
  return new Response(JSON.stringify({ openid: `openid-${code}`, session_key: 'k' }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

function loadMiniProgram(apiBase, storage, events) {
  const configFile = path.resolve(miniRoot, 'config.js')
  const override = { MOCK: false, API_BASE: apiBase, TIMEOUT: 5000, STORE_ID: 's1' }
  const loaded = {}

  globalThis.wx = {
    getStorageSync: (key) => storage.get(key) ?? '',
    setStorageSync: (key, value) => storage.set(key, value),
    removeStorageSync: (key) => storage.delete(key),
    login: ({ success }) => success({ code: 'mini-real' }),
    reLaunch: (options) => events.push({ type: 'reLaunch', url: options.url }),
    switchTab: (options) => events.push({ type: 'switchTab', url: options.url }),
    showToast: (options) => events.push({ type: 'toast', title: options.title }),
    stopPullDownRefresh: () => events.push({ type: 'stopPullDownRefresh' }),
    setNavigationBarTitle: () => {},
    request: ({ url, method = 'GET', data, header, success, fail }) => {
      const options = { method, headers: header }
      const body = method === 'GET' || method === 'HEAD' ? undefined : JSON.stringify(data ?? {})
      if (body) options.body = body
      fetch(url, options)
        .then(async (response) => {
          const raw = await response.text()
          let parsed = raw
          try {
            parsed = raw ? JSON.parse(raw) : null
          } catch {
            // Keep the raw body for the error message.
          }
          success({ statusCode: response.status, data: parsed })
        })
        .catch(() => fail({ errMsg: 'request:fail' }))
    },
  }

  function load(file) {
    const full = path.resolve(file)
    if (full === configFile) return override
    if (loaded[full]) return loaded[full].exports
    const module = { exports: {} }
    loaded[full] = module
    const code = readFileSync(full, 'utf8')
    const localRequire = (specifier) => {
      if (!specifier.startsWith('.')) throw new Error(`Unexpected mini program dependency: ${specifier}`)
      let target = path.resolve(path.dirname(full), specifier)
      if (!target.endsWith('.js')) target += '.js'
      return load(target)
    }
    new Function('require', 'module', 'exports', '__filename', '__dirname', code)(
      localRequire,
      module,
      module.exports,
      full,
      path.dirname(full),
    )
    return module.exports
  }

  return { ...load(path.join(miniRoot, 'services/api.js')), load }
}

let db
let server
let base
let storage
let events
let mini
let userId
let firstTargetId
const pageDefinitions = {}

before(async () => {
  db = await openDatabase(config, { inMemory: true })
  await prepareDatabase(db, { seedDemo: true })
  server = http.createServer(createApp({ db, config, fetchImpl: wechatFetch }))
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${server.address().port}`
  storage = new Map()
  events = []
  mini = loadMiniProgram(base, storage, events)
})

after(async () => {
  await new Promise((resolve) => server.close(resolve))
  await db.close()
})

test('正式模式：登录、首页与报名链路走本地 Node API', async () => {
  const session = await mini.api.login()
  userId = session.user.id
  assert.ok(session.token.length > 20)
  assert.equal(mini.api.currentSession().token, session.token)

  const home = await mini.api.home()
  assert.equal(home.store.id, 's1')
  assert.equal(home.stores.length, 1)
  assert.ok(home.recruitments.length >= 1)

  const target = (await mini.api.recruitments()).find((row) => row.joined < row.expected)
  assert.ok(target)
  firstTargetId = target.id
  const detail = await mini.api.session(target.id)
  assert.equal(detail.my_application, null)

  const result = await mini.api.apply(target.id, { nickname: '正式模式玩家', phone: '13900000000' })
  assert.equal(result.ok, true)
  const after = await mini.api.session(target.id)
  assert.equal(after.my_application.status, 'pending')
  assert.equal(after.can_apply, false)
  await assert.rejects(() => mini.api.apply(target.id, { nickname: '正式模式玩家', wechat: 'wx-real' }), /已经报名/)

  const mine = await mini.api.applications()
  assert.ok(mine.some((row) => row.session_id === target.id && row.script_name))
})

test('正式模式：会员余额与流水平铺返回数值', async () => {
  await db.query(
    `insert into public.store_customers (id, store_id, user_id, is_member, expires_on, balance)
     values ('mini-c1', 's1', $1, true, '2027-12-31', 37200)`,
    [userId],
  )
  await db.query(
    `insert into public.balance_transactions
       (id, store_id, user_id, type, delta, before_balance, after_balance, payment_method, note, operator_id)
     values ('mini-bt1', 's1', $1, 'recharge', 37200, 0, 37200, 'wechat', '小程序联调', 'a1')`,
    [userId],
  )

  const memberships = await mini.api.memberships()
  assert.equal(memberships.length, 1)
  assert.equal(memberships[0].balance, 37200)
  assert.equal(memberships[0].store_name, '半世推理社·大学城店')

  const ledger = await mini.api.ledger('s1')
  assert.equal(ledger.length, 1)
  assert.equal(ledger[0].delta, 37200)
  assert.equal(ledger[0].after_balance, 37200)
})

test('正式模式：剧本价格/规格/标签、本店榜单与评论可读', async () => {
  const scripts = await mini.api.scripts()
  assert.ok(scripts.length >= 10)
  for (const row of scripts) {
    assert.equal(row.store_id, 's1')
    assert.equal(typeof row.price, 'number')
    assert.ok(['盒装', '城限', '独家', '实景'].includes(row.format))
    assert.ok(Array.isArray(row.tags))
  }

  const detail = await mini.api.script(scripts[0].id)
  assert.equal(detail.offers.length, 1)
  assert.equal(detail.offers[0].store_id, 's1')
  assert.equal(detail.price, detail.offers[0].price)

  const leaderboard = await mini.api.leaderboard()
  assert.ok(leaderboard.length >= 1)
  assert.equal(leaderboard[0].rank, 1)
  assert.equal(typeof leaderboard[0].played, 'number')

  const comments = await mini.api.comments()
  assert.ok(comments.length >= 3)
  assert.ok(comments.every((row) => row.post_title))
})

test('正式模式：活动接口只返回本店活动', async () => {
  const activities = await mini.api.activities()
  assert.ok(activities.length >= 4)
  assert.ok(activities.every((row) => row.store_id === 's1'))
  assert.ok(activities.every((row) => row.title && row.tag && row.date))
  assert.ok(activities.some((row) => row.title.includes('新本首发')))
  assert.ok(activities.some((row) => row.date < new Date().toISOString().slice(0, 10)), '应包含一条往期活动')
})

test('正式模式：401 清会话回登录页，随后可重新登录', async () => {
  storage.set(mini.SESSION_KEY, { token: 'forged-token', user: { id: 'x' } })
  await assert.rejects(() => mini.api.memberships(), /登录已失效/)
  assert.equal(storage.has(mini.SESSION_KEY), false)
  assert.ok(events.some((event) => event.type === 'reLaunch' && event.url === '/pages/login/login'))

  const again = await mini.api.login()
  assert.ok(again.token.length > 20)
  const home = await mini.api.home()
  assert.ok(home.recruitments.length >= 1)
})

function toasts() {
  return events.filter((event) => event.type === 'toast')
}

function loadPage(relative) {
  if (pageDefinitions[relative]) return pageDefinitions[relative]
  let definition = null
  const prevPage = globalThis.Page
  globalThis.Page = (def) => {
    definition = def
  }
  try {
    mini.load(path.join(miniRoot, relative))
  } finally {
    if (prevPage === undefined) delete globalThis.Page
    else globalThis.Page = prevPage
  }
  assert.ok(definition, `${relative} 未调用 Page()`)
  pageDefinitions[relative] = definition
  return definition
}

function pageOf(relative) {
  const definition = loadPage(relative)
  const page = Object.assign({}, definition)
  page.data = JSON.parse(JSON.stringify(definition.data))
  page.setData = function (patch, callback) {
    Object.assign(this.data, patch)
    if (typeof callback === 'function') callback()
  }
  return page
}

test('正式模式：门店确认/拒绝后状态可展示，拒绝后可重报且同场次只展示一条', async () => {
  const list = await mini.api.recruitments()
  const target = list.find((row) => row.id !== firstTargetId && row.joined < row.expected)
  assert.ok(target, '需要至少两个可报名场次')

  await mini.api.apply(target.id, { nickname: '状态玩家', phone: '13900000001' })

  const page = pageOf('pages/session/session.js')
  page.data.id = target.id
  await page.load()
  assert.equal(page.data.session.my_application.status, 'pending')

  // 模拟门店在后台确认，玩家下拉刷新后应看到确认状态。
  await db.query(
    `update public.recruitment_applications set status = 'confirmed'
     where session_id = $1 and user_id = $2 and status <> 'rejected'`,
    [target.id, userId],
  )
  await page.onPullDownRefresh()
  assert.equal(page.data.session.my_application.status, 'confirmed')
  assert.equal(page.data.session.can_apply, false)
  assert.ok(events.some((event) => event.type === 'stopPullDownRefresh'))
  let mine = await mini.api.applications()
  assert.equal(mine.find((row) => row.session_id === target.id).status, 'confirmed')

  // 门店拒绝后详情恢复可报名，“我的报名”显示已拒绝。
  await db.query(
    `update public.recruitment_applications set status = 'rejected'
     where session_id = $1 and user_id = $2`,
    [target.id, userId],
  )
  const rejected = await mini.api.session(target.id)
  assert.equal(rejected.my_application.status, 'rejected')
  assert.equal(rejected.can_apply, true)
  mine = await mini.api.applications()
  assert.equal(mine.find((row) => row.session_id === target.id).status, 'rejected')

  // 被拒后可重新报名；服务端保留旧记录，小程序按场次折叠为当前有效状态。
  await mini.api.apply(target.id, { nickname: '状态玩家', wechat: 'wx-again' })
  mine = await mini.api.applications()
  assert.equal(mine.filter((row) => row.session_id === target.id).length, 2)
  assert.ok(mine.every((row) => row.created_at))
  const { latestBySession } = mini.load(path.join(miniRoot, 'utils/applications.js'))
  const collapsed = latestBySession(mine).filter((row) => row.session_id === target.id)
  assert.equal(collapsed.length, 1)
  assert.equal(collapsed[0].status, 'pending')
  assert.equal(latestBySession([
    { session_id: 'later', status: 'confirmed', created_at: '2026-11-21T10:00:00.000001Z' },
    { session_id: 'later', status: 'rejected', created_at: '2026-11-21T10:00:00.000002Z' }
  ])[0].status, 'rejected')
})

test('正式模式：页面重复报名提示冲突并刷新为已报名状态', async () => {
  const page = pageOf('pages/session/session.js')
  page.data.id = firstTargetId
  await page.load()
  assert.equal(page.data.session.my_application.status, 'pending')

  page.setData({
    applying: true,
    form: { nickname: '重复玩家', phone: '13900000002', wechat: '', note: '' },
  })
  events.length = 0
  await page.submitApply()

  assert.ok(toasts().some((event) => /已经报名/.test(event.title)), JSON.stringify(events))
  assert.equal(page.data.applying, false)
  assert.equal(page.data.session.my_application.status, 'pending')
})

test('正式模式：报名遇 401 回登录页，重登后报名记录仍在', async () => {
  const page = pageOf('pages/session/session.js')
  page.data.id = firstTargetId
  await page.load()
  page.data.form = { nickname: '断线玩家', phone: '13900000003', wechat: '', note: '' }

  storage.set(mini.SESSION_KEY, { token: 'forged-token', user: { id: 'x' } })
  events.length = 0
  await page.submitApply()

  assert.equal(storage.has(mini.SESSION_KEY), false)
  assert.ok(events.some((event) => event.type === 'reLaunch' && event.url === '/pages/login/login'))
  assert.equal(toasts().length, 0, '401 不应在离开的页面再弹错误提示')

  const again = await mini.api.login()
  assert.equal(again.user.id, userId)
  const mine = await mini.api.applications()
  assert.ok(mine.some((row) => row.session_id === firstTargetId && row.nickname))
})

test('正式模式：本地有有效会话时冷启动直接进首页', async () => {
  assert.ok(mini.api.currentSession())
  const page = pageOf('pages/login/login.js')

  events.length = 0
  page.onShow()
  assert.ok(events.some((event) => event.type === 'switchTab' && event.url === '/pages/home/home'))

  storage.delete(mini.SESSION_KEY)
  events.length = 0
  page.onShow()
  assert.equal(events.length, 0)
})
