const { api } = require('../../services/api')
const present = require('../../utils/present')

Page({
  data: {
    all: [], scripts: [], featured: [],
    formats: ['全部', '盒装', '城限', '独家', '实景'],
    players: ['全部', '5人', '6人', '7人'],
    types: ['全部', '推理', '情感', '欢乐'],
    difficulties: ['全部', '入门', '进阶', '困难'],
    format: '全部', playersFilter: '全部', type: '全部', difficulty: '全部', keyword: '',
    loading: true, error: ''
  },
  onShow() {
    if (!api.currentSession()) {
      wx.reLaunch({ url: '/pages/login/login' })
      return
    }
    const tab = typeof this.getTabBar === 'function' ? this.getTabBar() : null
    if (tab) tab.setData({ selected: 1 })
    const jumpToList = getApp().globalData.scriptListRequested
    getApp().globalData.scriptListRequested = false
    this.load().then(() => {
      if (jumpToList) {
        const jump = () => wx.pageScrollTo({ selector: '#catalog', duration: 0 })
        if (typeof wx.nextTick === 'function') wx.nextTick(jump)
        else jump()
      }
    })
  },
  load() {
    this.setData({ loading: true, error: '' })
    return api.scripts()
      .then((rows) => {
        const all = (rows || []).map(present.script)
        this.setData({ all, featured: all.filter((row) => row.is_new).slice(0, 3).concat(all.filter((row) => !row.is_new).slice(0, 1)) })
        this.applyFilter()
      })
      .catch((error) => this.setData({ error: error.message || '加载失败', all: [], scripts: [], featured: [] }))
      .then(() => this.setData({ loading: false }))
  },
  applyFilter() {
    const { format, playersFilter, type, difficulty, keyword, all } = this.data
    const query = keyword.trim().toLowerCase()
    this.setData({ scripts: all.filter((row) =>
      (format === '全部' || row.format === format) &&
      (playersFilter === '全部' || Number(row.players) === Number(playersFilter.slice(0, -1))) &&
      (type === '全部' || row.type === type || (row.tags || []).indexOf(type) >= 0) &&
      (difficulty === '全部' || row.difficulty === difficulty) &&
      (!query || (row.name + ' ' + (row.tags || []).join(' ')).toLowerCase().includes(query))
    ) })
  },
  onKeywordInput(e) { this.setData({ keyword: e.detail.value }, () => this.applyFilter()) },
  onFilterTap(e) { this.setData({ [e.currentTarget.dataset.field]: e.currentTarget.dataset.value }, () => this.applyFilter()) },
  openScript(e) { wx.navigateTo({ url: '/pages/script/script?id=' + e.currentTarget.dataset.id }) }
})
