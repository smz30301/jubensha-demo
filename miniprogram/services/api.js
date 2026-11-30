const { MOCK, STORE_ID } = require('../config')
const { request, wxLogin, getSession, saveSession, clearSession, SESSION_KEY } = require('../utils/request')
const mockDb = require('../mock/db')

const clone = (value) => JSON.parse(JSON.stringify(value))

// 演示数据只有一家店；配置里的 STORE_ID 对不上时回退到唯一门店，仍然按门店过滤。
function storeOf(db) {
  return db.stores.find((s) => s.id === STORE_ID) || db.stores[0]
}

function timeSlot(time) {
  const hour = Number(String(time || '').split(':')[0])
  if (!Number.isFinite(hour)) return ''
  if (hour < 6) return '修仙'
  if (hour < 12) return '早场'
  if (hour < 18) return '中场'
  if (hour < 22) return '晚场'
  return '修仙'
}

function decorate(db, session) {
  const script = db.scripts.find((s) => s.id === session.script_id) || {}
  const store = db.stores.find((s) => s.id === session.store_id) || {}
  const dm = db.dms.find((d) => d.id === session.dm_id) || {}
  return Object.assign({}, session, {
    script_name: script.name || '未知剧本',
    script_type: script.type || '',
    format: script.format || '',
    tags: script.tags || [],
    cover: script.cover || 0,
    store_name: store.name || '',
    city: store.city || '',
    dm_name: dm.nickname || '',
    time_slot: timeSlot(session.time),
    joined: session.joined || 0,
    left: Math.max(0, session.expected - (session.joined || 0))
  })
}

// 榜单只统计本店已完成场次里的参与记录；同一剧本玩两次就是两条场次，计两场。
function leaderboardOf(db, storeId, limit) {
  const completed = new Set(
    db.sessions.filter((s) => s.store_id === storeId && s.status === 'completed').map((s) => s.id)
  )
  const players = new Map()
  for (const row of db.session_participants || []) {
    if (!completed.has(row.session_id)) continue
    const current = players.get(row.user_id) || { user_id: row.user_id, nickname: row.nickname, played: 0 }
    current.played += 1
    players.set(row.user_id, current)
  }
  return [...players.values()]
    .sort((a, b) => b.played - a.played || a.nickname.localeCompare(b.nickname, 'zh'))
    .slice(0, limit)
    .map((row, index) => Object.assign({}, row, { rank: index + 1 }))
}

// 评论只读：只取本店帖子上的评论，隐藏帖子不展示。
function commentsOf(db, storeId, limit) {
  const posts = new Map(
    (db.posts || [])
      .filter((post) => post.store_id === storeId && !post.hidden)
      .map((post) => [post.id, post])
  )
  return (db.comments || [])
    .filter((comment) => posts.has(comment.post_id))
    .slice()
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)) || String(b.id).localeCompare(String(a.id)))
    .slice(0, limit)
    .map((comment) => Object.assign({}, comment, {
      post_title: posts.get(comment.post_id).title,
      post_type: posts.get(comment.post_id).type
    }))
}

function storeScriptsOf(db, store) {
  return db.store_scripts
    .filter((row) => row.store_id === store.id && row.visible)
    .map((row) => {
      const script = db.scripts.find((s) => s.id === row.script_id) || {}
      return Object.assign({}, script, {
        price: row.price,
        is_new: row.is_new,
        store_id: store.id,
        store_name: store.name
      })
    })
}

const mock = {
  login() {
    const db = mockDb.load()
    if (!db.memberships.length) throw new Error('演示数据缺失')
    const store = storeOf(db)
    const session = {
      token: 'mock-token',
      user: { id: 'wx-demo', nickname: '微信玩家', city: store ? store.city : '' }
    }
    saveSession(session)
    return clone(session)
  },

  home() {
    const db = mockDb.load()
    const store = storeOf(db)
    const recruitments = db.sessions
      .filter((s) => s.store_id === store.id && s.type === 'recruitment' && s.status === 'recruiting')
      .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))
      .map((s) => decorate(db, s))
    const newScripts = storeScriptsOf(db, store).filter((row) => row.is_new)
    const leaderboard = leaderboardOf(db, store.id, 10)
    const comments = commentsOf(db, store.id, 5)
    return {
      store,
      stores: [store],
      dms: db.dms,
      images: [],
      recruitments,
      new_scripts: newScripts,
      leaderboard,
      comments,
      reviews: comments,
      today: db.date
    }
  },

  recruitments() {
    const db = mockDb.load()
    const store = storeOf(db)
    return db.sessions
      .filter((s) => s.store_id === store.id && s.type === 'recruitment' && s.status === 'recruiting')
      .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))
      .map((s) => decorate(db, s))
  },

  session(id) {
    const db = mockDb.load()
    const store = storeOf(db)
    const session = db.sessions.find((s) => s.id === id && s.store_id === store.id)
    if (!session) throw new Error('场次不存在或已下架')
    const user = getSession().user
    const mine = db.applications.find((a) => a.session_id === id && a.user_id === user.id)
    return Object.assign(decorate(db, session), {
      my_application: mine ? { status: mine.status, nickname: mine.nickname } : null,
      can_apply: session.status === 'recruiting' && !mine && session.joined < session.expected
    })
  },

  apply(id, form) {
    const db = mockDb.load()
    const store = storeOf(db)
    const session = db.sessions.find((s) => s.id === id && s.store_id === store.id)
    if (!session || session.status !== 'recruiting') throw new Error('此场次已停止报名')
    if (!form.nickname || !String(form.nickname).trim()) throw new Error('请填写昵称')
    if (!(form.phone && String(form.phone).trim()) && !(form.wechat && String(form.wechat).trim())) {
      throw new Error('联系电话和微信号至少填写一个')
    }
    if (session.joined >= session.expected) throw new Error('场次已满')
    const user = getSession().user
    if (db.applications.some((a) => a.session_id === id && a.user_id === user.id && a.status !== 'rejected')) {
      throw new Error('已经报名，请等待门店确认')
    }
    db.applications.push({
      id: 'a' + Date.now(),
      session_id: id,
      user_id: user.id,
      nickname: String(form.nickname).trim(),
      phone: form.phone || '',
      wechat: form.wechat || '',
      note: form.note || '',
      status: 'pending',
      created_at: new Date().toISOString()
    })
    session.joined = (session.joined || 0) + 1
    mockDb.save(db)
    return { ok: true }
  },

  scripts() {
    const db = mockDb.load()
    return storeScriptsOf(db, storeOf(db))
  },

  script(id) {
    const db = mockDb.load()
    const store = storeOf(db)
    const script = db.scripts.find((s) => s.id === id)
    if (!script) throw new Error('剧本不存在')
    const offer = db.store_scripts.find((r) => r.store_id === store.id && r.script_id === id && r.visible)
    if (!offer) throw new Error('该剧本未在本店上架')
    return Object.assign({}, script, {
      price: offer.price,
      is_new: offer.is_new,
      offers: [{
        store_id: store.id,
        store_name: store.name,
        city: store.city,
        price: offer.price,
        is_new: offer.is_new,
        format: script.format,
        tags: script.tags
      }],
      favorite: db.favorites.indexOf(id) >= 0
    })
  },

  leaderboard(limit) {
    const db = mockDb.load()
    return leaderboardOf(db, storeOf(db).id, Number(limit) || 20)
  },

  comments(limit) {
    const db = mockDb.load()
    return commentsOf(db, storeOf(db).id, Number(limit) || 20)
  },

  activities() {
    const db = mockDb.load()
    const store = storeOf(db)
    return (db.activities || [])
      .filter((row) => row.store_id === store.id)
      .slice()
      .sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time))
  },

  toggleFavorite(id) {
    const db = mockDb.load()
    const i = db.favorites.indexOf(id)
    if (i >= 0) db.favorites.splice(i, 1)
    else db.favorites.push(id)
    mockDb.save(db)
    return { favorite: db.favorites.indexOf(id) >= 0 }
  },

  memberships() {
    const db = mockDb.load()
    const store = storeOf(db)
    return db.memberships
      .filter((m) => m.store_id === store.id)
      .map((m) => {
        const found = db.stores.find((s) => s.id === m.store_id) || {}
        return Object.assign({}, m, { store_name: found.name, city: found.city })
      })
  },

  ledger(storeId) {
    const db = mockDb.load()
    return db.ledger.filter((t) => t.store_id === storeId).slice().reverse()
  },

  applications() {
    const db = mockDb.load()
    const store = storeOf(db)
    const user = getSession().user
    return db.applications
      .filter((a) => a.user_id === user.id)
      .filter((a) => db.sessions.some((s) => s.id === a.session_id && s.store_id === store.id))
      .slice()
      .reverse()
      .map((a) => {
        const session = db.sessions.find((s) => s.id === a.session_id) || {}
        const decorated = session.id ? decorate(db, session) : {}
        return Object.assign({}, a, {
          script_name: decorated.script_name || '未知剧本',
          store_name: decorated.store_name || '',
          date: session.date || '',
          time: session.time || ''
        })
      })
  }
}

const storeQuery = () => '?store_id=' + encodeURIComponent(STORE_ID)

const remote = {
  login() {
    return wxLogin().then((code) =>
      request('/api/auth/wechat', { method: 'POST', auth: false, data: { code } }).then((res) => {
        if (!res || !res.token || !res.user) throw new Error('登录响应无效')
        saveSession(res)
        return res
      })
    )
  },
  home() {
    return request('/api/home' + storeQuery())
  },
  recruitments() {
    return request('/api/recruitments' + storeQuery())
  },
  session(id) {
    return request('/api/recruitments/' + encodeURIComponent(id) + storeQuery())
  },
  apply(id, form) {
    return request('/api/recruitments/' + encodeURIComponent(id) + '/applications' + storeQuery(), { method: 'POST', data: form })
  },
  scripts() {
    return request('/api/scripts' + storeQuery())
  },
  script(id) {
    return request('/api/scripts/' + encodeURIComponent(id) + storeQuery())
  },
  leaderboard() {
    return request('/api/leaderboard' + storeQuery())
  },
  comments() {
    return request('/api/comments' + storeQuery())
  },
  activities() {
    return request('/api/activities' + storeQuery())
  },
  toggleFavorite(id) {
    return request('/api/me/favorites', { method: 'POST', data: { target_type: 'script', target_id: id } })
  },
  memberships() {
    return request('/api/me/memberships' + storeQuery())
  },
  ledger(storeId) {
    return request('/api/me/ledger?store_id=' + encodeURIComponent(storeId))
  },
  applications() {
    return request('/api/me/applications' + storeQuery())
  }
}

// 演示数据是同步生成的，但页面统一按 Promise 使用 API。
// 这里统一包成 Promise，避免演示模式出现 “xxx.then is not a function”、页面停在“正在加载…””。
function asPromise(fn) {
  return function () {
    const args = arguments
    return new Promise((resolve, reject) => {
      try {
        resolve(fn.apply(null, args))
      } catch (error) {
        reject(error)
      }
    })
  }
}

const mockApi = {}
Object.keys(mock).forEach((key) => {
  mockApi[key] = asPromise(mock[key])
})

const impl = MOCK ? mockApi : remote

function currentSession() {
  const session = getSession()
  return session && session.token ? session : null
}

function logout() {
  clearSession()
}

module.exports = {
  api: Object.assign({}, impl, { currentSession, logout }),
  SESSION_KEY
}
