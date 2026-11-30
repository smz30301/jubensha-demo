const { offsetDate, today } = require('../utils/format')

const KEY = 'theater-demo-v1'

function seed() {
  const stamp = new Date().toISOString()
  const stores = [
    { id: 's1', name: '半世推理社·大学城店', city: '青岛市', address: '青岛市大学城体验街1号（虚构地址）', hours: '12:00–24:00', phone: '', intro: '一间让故事发生的店。推理、情感与欢乐，每次到店都有新体验。', activity: '会员新本体验优惠，具体以场次结算为准' }
  ]

  const names = ['年轮', '城下辉', '水镜', '漓川怪谈簿', '欢乐茶馆', '长夜未明', '山海', '旧日来信', '雪落无声', '最后一班车']
  const formats = ['盒装', '城限', '独家', '实景', '盒装', '城限', '盒装', '盒装', '独家', '城限']
  const tagSets = [
    ['推理', '沉浸', '新手'],
    ['情感', '演绎', '沉浸'],
    ['欢乐', '机制', '阵营'],
    ['推理', '恐怖', '机制'],
    ['欢乐', '机制', '新手'],
    ['情感', '阵营', '演绎'],
    ['推理', '古风', '沉浸'],
    ['情感', '沉浸', '新手'],
    ['推理', '恐怖', '沉浸'],
    ['欢乐', '机制', '阵营']
  ]
  const scripts = names.map((name, i) => ({
    id: 'b' + (i + 1),
    name,
    players: (i % 3) + 5,
    duration: (i % 2) + 4,
    type: ['推理', '情感', '欢乐'][i % 3],
    difficulty: ['入门', '进阶', '困难'][i % 3],
    format: formats[i],
    tags: tagSets[i],
    publisher: '演示发行方',
    intro: '仅用于流程体验的虚构资料。沿着人物与线索，探索故事背后的真相。',
    cover: i % 4
  }))

  const prices = [9800, 12800, 15800, 16800, 9800, 13800, 10800, 11800, 15800, 12800]
  const storeScripts = []
  stores.forEach((store) => {
    scripts.forEach((script, i) => {
      storeScripts.push({
        store_id: store.id,
        script_id: script.id,
        price: prices[i],
        visible: true,
        is_new: i > 6
      })
    })
  })

  const dms = [
    { id: 'd1', nickname: '小王', specialties: '推理 / 机制', bio: '虚构演示资料：擅长硬核推理本的节奏控制。' },
    { id: 'd2', nickname: '阿哲', specialties: '情感 / 沉浸', bio: '虚构演示资料：擅长情感本的沉浸与演绎。' },
    { id: 'd3', nickname: '小鹿', specialties: '欢乐 / 阵营', bio: '虚构演示资料：擅长欢乐本与阵营互动。' },
    { id: 'd5', nickname: '小夏', specialties: '恐怖 / 还原', bio: '虚构演示资料：擅长恐怖氛围与故事还原。' }
  ]

  const sessions = [
    { id: 'g0', store_id: 's1', script_id: 'b1', dm_id: 'd1', date: offsetDate(0), time: '19:00', expected: 6, joined: 4, price: 9800, type: 'recruitment', status: 'recruiting', note: '还差两位，一起开本' },
    { id: 'g1', store_id: 's1', script_id: 'b2', dm_id: 'd2', date: offsetDate(1), time: '14:00', expected: 6, joined: 3, price: 12800, type: 'recruitment', status: 'recruiting', note: '新手友好，欢迎第一次体验' },
    { id: 'g2', store_id: 's1', script_id: 'b3', dm_id: 'd3', date: offsetDate(1), time: '19:00', expected: 6, joined: 5, price: 15800, type: 'recruitment', status: 'recruiting', note: '差一位开场' },
    { id: 'g3', store_id: 's1', script_id: 'b4', dm_id: 'd5', date: offsetDate(2), time: '14:00', expected: 7, joined: 2, price: 16800, type: 'recruitment', status: 'recruiting', note: '周末场' },
    { id: 'g4', store_id: 's1', script_id: 'b7', dm_id: 'd2', date: offsetDate(2), time: '09:00', expected: 6, joined: 1, price: 10800, type: 'recruitment', status: 'recruiting', note: '早场，安静开本' },
    { id: 'g5', store_id: 's1', script_id: 'b8', dm_id: 'd3', date: offsetDate(3), time: '23:30', expected: 6, joined: 3, price: 11800, type: 'recruitment', status: 'recruiting', note: '修仙场，夜猫子集合' },
    { id: 'g7', store_id: 's1', script_id: 'b6', dm_id: 'd5', date: offsetDate(-15), time: '19:00', expected: 6, joined: 6, price: 13800, type: 'recruitment', status: 'completed', note: '已结束的场次，用于玩家榜单样例' },
    { id: 'g8', store_id: 's1', script_id: 'b1', dm_id: 'd1', date: offsetDate(-10), time: '14:00', expected: 6, joined: 6, price: 9800, type: 'recruitment', status: 'completed', note: '已结束的场次，用于玩家榜单样例' },
    { id: 'g9', store_id: 's1', script_id: 'b6', dm_id: 'd1', date: offsetDate(-8), time: '19:00', expected: 6, joined: 6, price: 13800, type: 'recruitment', status: 'completed', note: '上个月已经开完的场次，仅作历史记录展示' }
  ]

  // 已结束场次的参与者：同一玩家在同一剧本玩两次，会出现在两条场次记录里。
  const sessionParticipants = [
    { session_id: 'g7', user_id: 'u-zhang', nickname: '老张' },
    { session_id: 'g7', user_id: 'u-lin', nickname: '小林' },
    { session_id: 'g7', user_id: 'u-may', nickname: '阿May' },
    { session_id: 'g8', user_id: 'wx-demo', nickname: '微信玩家' },
    { session_id: 'g8', user_id: 'u-zhang', nickname: '老张' },
    { session_id: 'g8', user_id: 'u-may', nickname: '阿May' },
    { session_id: 'g9', user_id: 'wx-demo', nickname: '微信玩家' },
    { session_id: 'g9', user_id: 'u-zhang', nickname: '老张' },
    { session_id: 'g9', user_id: 'u-lin', nickname: '小林' }
  ]

  const applications = [
    { id: 'a1', session_id: 'g1', user_id: 'wx-demo', nickname: '微信玩家', phone: '', wechat: 'demo_wx', note: '第一次玩，新手', status: 'pending', created_at: stamp },
    { id: 'a2', session_id: 'g2', user_id: 'wx-demo', nickname: '微信玩家', phone: '13800000000', wechat: '', note: '', status: 'confirmed', created_at: stamp },
    { id: 'a3', session_id: 'g9', user_id: 'wx-demo', nickname: '微信玩家', phone: '', wechat: 'demo_wx', note: '', status: 'confirmed', created_at: stamp }
  ]

  const memberships = [
    { store_id: 's1', is_member: true, expires_on: '2027-03-01', balance: 37200 }
  ]

  const ledger = [
    { id: 't1', store_id: 's1', delta: 50000, type: 'recharge', note: '现金充值', before_balance: 0, after_balance: 50000, created_at: stamp },
    { id: 't2', store_id: 's1', delta: 5000, type: 'gift', note: '活动赠送', before_balance: 50000, after_balance: 55000, created_at: stamp },
    { id: 't3', store_id: 's1', delta: -12800, type: 'consume', note: '场次消费', before_balance: 55000, after_balance: 42200, created_at: stamp },
    { id: 't4', store_id: 's1', delta: -5000, type: 'consume', note: '其他消费', before_balance: 42200, after_balance: 37200, created_at: stamp }
  ]

  // 本店只读评论：帖子与评论都挂在同一家门店。
  const posts = [
    { id: 'p1', store_id: 's1', user_id: 'u-lin', nickname: '小林', type: '剧本体验', title: '第一次体验推理本', body: '虚构演示评论：线索给得很顺，新手也能跟上。', hidden: false, created_at: stamp },
    { id: 'p2', store_id: 's1', user_id: 'u-may', nickname: '阿May', type: 'DM推荐', title: '控场节奏很稳', body: '虚构演示评论：DM 会把每个人的线都照顾到。', hidden: false, created_at: stamp }
  ]

  const comments = [
    { id: 'c1', post_id: 'p1', user_id: 'u-may', nickname: '阿May', body: '虚构演示评论：复盘很细，结束后还在讨论。', official: false, created_at: stamp },
    { id: 'c2', post_id: 'p2', user_id: 'u-zhang', nickname: '老张', body: '虚构演示评论：环境安静，适合沉浸本。', official: false, created_at: stamp }
  ]

  // 本店活动：页面按日期分为近期与往期，只展示本店内容。
  const activities = [
    { id: 'e1', store_id: 's1', title: '《长夜未明》新本首发', tag: '新本', date: offsetDate(2), time: '19:00', summary: '首发场，含作者连线复盘。' },
    { id: 'e2', store_id: 's1', title: '周末新手专场', tag: '新手', date: offsetDate(5), time: '14:00', summary: '两场连开，DM 带新手入门。' },
    { id: 'e3', store_id: 's1', title: '会员积分双倍', tag: '会员', date: offsetDate(9), time: '12:00', summary: '活动期间到店开本，积分双倍。' },
    { id: 'e4', store_id: 's1', title: '中秋主题场', tag: '节日', date: offsetDate(-12), time: '19:00', summary: '已结束的主题场，留档展示。' }
  ]

  return { version: 5, date: today(), stores, scripts, store_scripts: storeScripts, dms, sessions, session_participants: sessionParticipants, memberships, ledger, applications, favorites: ['b2', 'b5'], posts, comments, activities }
}

function load() {
  try {
    const saved = wx.getStorageSync(KEY)
    if (saved && saved.version === 5) return saved
  } catch (e) {}
  const db = seed()
  save(db)
  return db
}

function save(db) {
  try {
    wx.setStorageSync(KEY, db)
  } catch (e) {}
}

function reset() {
  save(seed())
}

module.exports = { load, save, reset }
