const { api } = require('../../services/api')
const present = require('../../utils/present')

Page({
  data: {
    slots: ['全部', '早场', '中场', '晚场', '修仙'],
    slot: '全部',
    all: [],
    sessions: [],
    loading: true,
    error: ''
  },

  onShow() {
    const session = api.currentSession()
    if (!session) {
      wx.reLaunch({ url: '/pages/login/login' })
      return
    }
    const tab = typeof this.getTabBar === 'function' ? this.getTabBar() : null
    if (tab) tab.setData({ selected: 2 })
    this.load()
  },

  load() {
    this.setData({ loading: true, error: '' })
    return api
      .recruitments()
      .then((rows) => {
        this.setData({ all: (rows || []).map(present.session) })
        this.applyFilter()
      })
      .catch((error) => this.setData({ error: error.message || '加载失败', all: [], sessions: [] }))
      .then(() => this.setData({ loading: false }))
  },

  applyFilter() {
    const slot = this.data.slot
    const sessions = slot === '全部' ? this.data.all : this.data.all.filter((s) => s.time_slot === slot)
    this.setData({ sessions })
  },

  onSlotTap(e) {
    this.setData({ slot: e.currentTarget.dataset.slot }, () => this.applyFilter())
  },

  openSession(e) {
    wx.navigateTo({ url: '/pages/session/session?id=' + e.currentTarget.dataset.id })
  },

  onPullDownRefresh() {
    this.load()
    wx.stopPullDownRefresh()
  }
})
