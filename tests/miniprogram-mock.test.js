import test, { before } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// 演示模式（MOCK: true）的回归测试。
// 之前演示 API 直接返回普通对象，页面统一调用 .then()，导致所有页面卡在“正在加载…”。
const miniRoot = fileURLToPath(new URL('../miniprogram/', import.meta.url))
const configFile = path.resolve(miniRoot, 'config.js')
const override = { MOCK: true, API_BASE: 'https://api.example.com', TIMEOUT: 8000, STORE_ID: 's1' }

const storage = new Map()
const events = []
let mini
const appGlobal = {
  globalData: { user: null, ready: false },
  setSession(session) {
    this.globalData.user = session.user
    this.globalData.ready = true
  },
  clearSession() {
    storage.delete('theater-session-v1')
    this.globalData.user = null
    this.globalData.ready = false
  },
}

function createMiniProgram() {
  const loaded = {}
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

function tick() {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

before(() => {
  globalThis.wx = {
    getStorageSync: (key) => storage.get(key) ?? '',
    setStorageSync: (key, value) => storage.set(key, value),
    removeStorageSync: (key) => storage.delete(key),
    login: ({ success }) => success({ code: 'mock-code' }),
    reLaunch: (options) => events.push({ type: 'reLaunch', url: options.url }),
    switchTab: (options) => events.push({ type: 'switchTab', url: options.url }),
    navigateTo: (options) => events.push({ type: 'navigateTo', url: options.url }),
    showToast: (options) => events.push({ type: 'toast', title: options.title }),
    showModal: () => {},
    stopPullDownRefresh: () => events.push({ type: 'stopPullDownRefresh' }),
    pageScrollTo: (options) => events.push({ type: 'pageScrollTo', selector: options.selector }),
    setNavigationBarTitle: () => {},
  }
  globalThis.getApp = () => appGlobal
  mini = createMiniProgram()
})

const pageDefinitions = {}

function pageOf(relative) {
  if (!pageDefinitions[relative]) {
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
  }
  const page = Object.assign({}, pageDefinitions[relative])
  page.data = JSON.parse(JSON.stringify(pageDefinitions[relative].data))
  page.setData = function (patch, callback) {
    Object.assign(this.data, patch)
    if (typeof callback === 'function') callback()
  }
  return page
}

test('演示模式：API 始终返回 Promise，页面可以等待结果', async () => {
  const login = mini.api.login()
  assert.equal(typeof login.then, 'function', '演示模式 login 必须返回 Promise')
  const session = await login
  assert.equal(session.token, 'mock-token')
  appGlobal.setSession(session)

  for (const key of ['home', 'recruitments', 'scripts', 'leaderboard', 'comments', 'activities', 'memberships', 'applications']) {
    const value = mini.api[key]()
    assert.equal(typeof value.then, 'function', `演示模式 ${key} 必须返回 Promise`)
    await value
  }
})

test('单店演示数据：旧缓存重建后所有业务记录归属本店', () => {
  const db = mini.load(path.join(miniRoot, 'mock/db.js'))
  storage.set('theater-demo-v1', { version: 3, stores: [{ id: 's2' }] })
  const data = db.load()
  assert.equal(data.version, 5)
  assert.deepEqual(data.stores.map((store) => store.id), ['s1'])
  for (const key of ['store_scripts', 'sessions', 'memberships', 'ledger']) {
    assert.ok(data[key].every((row) => row.store_id === 's1'), `${key} 不能包含外店记录`)
  }
  assert.ok(data.applications.every((application) =>
    data.sessions.some((session) => session.id === application.session_id && session.store_id === 's1')))
  assert.ok(data.session_participants.every((row) =>
    data.sessions.some((session) => session.id === row.session_id && session.store_id === 's1')))
  assert.ok(data.posts.every((post) => post.store_id === 's1'))
})

test('单店演示数据：剧本有本店价格、规格和标签，约车四个时段都有场次', async () => {
  const scripts = await mini.api.scripts()
  assert.ok(scripts.length >= 10)
  for (const row of scripts) {
    assert.equal(row.store_id, 's1')
    assert.equal(typeof row.price, 'number')
    assert.ok(['盒装', '城限', '独家', '实景'].includes(row.format))
    assert.ok(Array.isArray(row.tags) && row.tags.length > 0)
  }

  const sessions = await mini.api.recruitments()
  const slots = new Set(sessions.map((row) => row.time_slot))
  for (const slot of ['早场', '中场', '晚场', '修仙']) {
    assert.ok(slots.has(slot), `约车缺少${slot}场次`)
  }
})

test('单店演示数据：榜单只算本店已完成场次，同一剧本玩两次计两场', async () => {
  const rows = await mini.api.leaderboard()
  const byUser = Object.fromEntries(rows.map((row) => [row.user_id, row]))
  assert.equal(byUser['u-zhang'].played, 3, '老张在 b6 玩两次、b1 一次，共 3 场')
  assert.equal(byUser['wx-demo'].played, 2)
  assert.equal(rows[0].rank, 1)

  const db = mini.load(path.join(miniRoot, 'mock/db.js'))
  const data = db.load()
  const completed = data.sessions.filter((row) => row.status === 'completed').map((row) => row.id)
  const b6 = data.session_participants.filter(
    (row) => row.user_id === 'u-zhang' && completed.includes(row.session_id)
      && data.sessions.find((session) => session.id === row.session_id).script_id === 'b6'
  )
  assert.equal(b6.length, 2, '同一剧本 b6 的两条已完成记录都要计数')
})

test('单店演示数据：评论只读且只来自本店', async () => {
  const rows = await mini.api.comments()
  assert.ok(rows.length >= 2)
  for (const row of rows) {
    assert.ok(row.post_title)
    assert.ok(row.body.includes('虚构'))
  }

  const home = await mini.api.home()
  assert.ok(home.leaderboard.length >= 1)
  assert.ok(home.comments.length >= 1)
  assert.ok(home.dms.length >= 1)
  assert.deepEqual(home.images, [])
  assert.equal(home.store.id, 's1')
  assert.equal(home.stores.length, 1)
})

test('演示模式：首页加载完成且不再停留在加载中', async () => {
  const page = pageOf('pages/home/home.js')
  page.onShow()
  await tick()
  assert.equal(page.data.loading, false)
  assert.equal(page.data.error, '')
  assert.equal(page.data.store.id, 's1')
  assert.ok(page.data.dms.length > 0)
  assert.ok(page.data.comments.length > 0)
  assert.deepEqual(page.data.images.map((image) => image.src), [
    '/assets/store/logo.png',
    '/assets/store/environment-1.jpg',
    '/assets/store/environment-2.jpg',
    '/assets/store/environment-3.jpg'
  ])
  assert.ok(page.data.images.every((image) => existsSync(path.join(miniRoot, image.src.slice(1)))))
  assert.doesNotMatch(readFileSync(path.join(miniRoot, 'pages/home/home.wxml'), 'utf8'), /玩家榜单|id="ranking"/)
  events.length = 0
  page.goActivities()
  assert.deepEqual(events, [{ type: 'navigateTo', url: '/pages/activities/activities' }])
})

test('演示模式：活动页按本店活动展示，区分近期与往期', async () => {
  const rows = await mini.api.activities()
  assert.ok(rows.length >= 4)
  assert.ok(rows.every((row) => row.store_id === 's1'))

  const page = pageOf('pages/activities/activities.js')
  page.onShow()
  await tick()
  assert.equal(page.data.loading, false)
  assert.equal(page.data.error, '')
  assert.deepEqual(page.data.groups.map((group) => group.key), ['upcoming', 'ended'])
  const upcoming = page.data.groups[0].items
  assert.ok(upcoming.length >= 3)
  assert.ok(upcoming.every((row) => row.title && row.tag && row.when))
  assert.ok(upcoming.every((row) => !row.ended))
  assert.equal(upcoming[0].date <= upcoming[1].date, true, '近期活动按日期由近到远')
  const ended = page.data.groups[1].items
  assert.ok(ended.length >= 1)
  assert.ok(ended.every((row) => row.ended))
  assert.doesNotMatch(readFileSync(path.join(miniRoot, 'pages/activities/activities.wxml'), 'utf8'), /wx:key="\*this"/)
})

test('演示模式：拼场、剧本库、我的页面都能结束加载', async () => {
  const recruitment = pageOf('pages/recruitment/recruitment.js')
  recruitment.onShow()
  await tick()
  assert.equal(recruitment.data.loading, false)
  assert.ok(recruitment.data.sessions.length > 0)
  assert.ok(recruitment.data.sessions.every((row) => row.store_name === '半世推理社·大学城店'))
  recruitment.onSlotTap({ currentTarget: { dataset: { slot: '修仙' } } })
  assert.ok(recruitment.data.sessions.length > 0)
  assert.ok(recruitment.data.sessions.every((row) => row.time_slot === '修仙'))

  const scripts = pageOf('pages/scripts/scripts.js')
  scripts.onShow()
  await tick()
  assert.equal(scripts.data.loading, false)
  assert.ok(scripts.data.scripts.length > 0)
  assert.ok(scripts.data.scripts[0].price_label)
  assert.ok(scripts.data.featured.length > 0)
  for (const [field, value] of [['format', '城限'], ['playersFilter', '6人'], ['type', '情感'], ['difficulty', '进阶']]) {
    scripts.onFilterTap({ currentTarget: { dataset: { field, value } } })
  }
  assert.ok(scripts.data.scripts.length > 0)
  assert.ok(scripts.data.scripts.every((row) => row.format === '城限' && row.players === 6 && row.type === '情感' && row.difficulty === '进阶'))
  scripts.onKeywordInput({ detail: { value: '城下辉' } })
  assert.deepEqual(scripts.data.scripts.map((row) => row.name), ['城下辉'])

  const profile = pageOf('pages/profile/profile.js')
  profile.onShow()
  await tick()
  assert.equal(profile.data.loading, false)
  assert.equal(profile.data.memberships.length, 1)
  assert.ok(profile.data.memberships[0].days_left >= 0)
  assert.ok(profile.data.applications.length >= 3, '演示数据应有报名记录')
  assert.ok(profile.data.applications.every((row) => row.store_name === '半世推理社·大学城店'))
})

test('演示模式：场次详情与剧本详情可打开，加载标记正常结束', async () => {
  const sessionPage = pageOf('pages/session/session.js')
  sessionPage.data.id = 'g0'
  await sessionPage.load()
  assert.equal(sessionPage.data.loading, false)
  assert.equal(sessionPage.data.error, '')
  assert.equal(sessionPage.data.session.script_name, '年轮')

  const scriptPage = pageOf('pages/script/script.js')
  scriptPage.data.id = 'b1'
  await scriptPage.load()
  assert.equal(scriptPage.data.loading, false)
  assert.equal(scriptPage.data.error, '')
  assert.equal(scriptPage.data.script.name, '年轮')
  assert.equal(scriptPage.data.script.offers.length, 1)
  assert.equal(scriptPage.data.script.mark, '年')
})

test('演示模式：有会话时冷启动直接进首页', async () => {
  const login = pageOf('pages/login/login.js')
  events.length = 0
  login.onShow()
  assert.ok(events.some((event) => event.type === 'switchTab' && event.url === '/pages/home/home'))
})
