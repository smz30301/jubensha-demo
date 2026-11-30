const { api } = require('../../services/api')
const { dateLabel, today } = require('../../utils/format')

Page({
  data: { groups: [], loading: true, error: '' },

  onShow() {
    if (!api.currentSession()) {
      wx.reLaunch({ url: '/pages/login/login' })
      return
    }
    this.load()
  },

  load() {
    this.setData({ loading: true, error: '' })
    return api.activities()
      .then((rows) => {
        const now = today()
        const items = (rows || []).map((row) => Object.assign({}, row, {
          when: [dateLabel(row.date), row.time].filter(Boolean).join(' '),
          ended: String(row.date) < now
        }))
        const upcoming = items
          .filter((row) => !row.ended)
          .sort((a, b) => String(a.date).localeCompare(String(b.date)))
        const ended = items
          .filter((row) => row.ended)
          .sort((a, b) => String(b.date).localeCompare(String(a.date)))
        const groups = []
        if (upcoming.length) groups.push({ key: 'upcoming', title: '近期活动', items: upcoming })
        if (ended.length) groups.push({ key: 'ended', title: '往期活动', items: ended })
        this.setData({ groups })
      })
      .catch((error) => this.setData({ error: error.message || '加载失败', groups: [] }))
      .then(() => this.setData({ loading: false }))
  },

  onPullDownRefresh() { this.load().then(() => wx.stopPullDownRefresh()) }
})
