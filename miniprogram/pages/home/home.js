const { api } = require('../../services/api')
const { MOCK } = require('../../config')

const storeImages = [
  { src: '/assets/store/logo.png', logo: true },
  { src: '/assets/store/environment-1.jpg' },
  { src: '/assets/store/environment-2.jpg' },
  { src: '/assets/store/environment-3.jpg' }
]

Page({
  data: { store: null, images: storeImages, dms: [], comments: [], loading: true, error: '', mock: MOCK },
  onShow() {
    if (!api.currentSession()) {
      wx.reLaunch({ url: '/pages/login/login' })
      return
    }
    const tab = typeof this.getTabBar === 'function' ? this.getTabBar() : null
    if (tab) tab.setData({ selected: 0 })
    this.load()
  },
  load() {
    this.setData({ loading: true, error: '' })
    return api.home()
      .then((res) => this.setData({
        store: res.store || (res.stores || [])[0] || null,
        dms: res.dms || [], comments: res.comments || res.reviews || []
      }))
      .catch((error) => this.setData({ error: error.message || '加载失败' }))
      .then(() => this.setData({ loading: false }))
  },
  goRecruitment() { wx.switchTab({ url: '/pages/recruitment/recruitment' }) },
  goScripts() {
    getApp().globalData.scriptListRequested = true
    wx.switchTab({ url: '/pages/scripts/scripts' })
  },
  goActivities() { wx.navigateTo({ url: '/pages/activities/activities' }) },
  onPullDownRefresh() { this.load().then(() => wx.stopPullDownRefresh()) }
})
