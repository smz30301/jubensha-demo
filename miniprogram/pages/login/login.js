const { api } = require('../../services/api')
const { MOCK } = require('../../config')

Page({
  data: {
    loading: false,
    mock: MOCK
  },

  onShow() {
    // 本地仍有有效会话时直接进入首页，避免每次冷启动都重新登录。
    if (api.currentSession()) wx.switchTab({ url: '/pages/home/home' })
  },

  openTerms() {
    wx.navigateTo({ url: '/pages/legal/legal?type=terms' })
  },

  openPrivacy() {
    wx.navigateTo({ url: '/pages/legal/legal?type=privacy' })
  },

  onLogin() {
    if (this.data.loading) return
    this.setData({ loading: true })
    api
      .login()
      .then((session) => {
        getApp().setSession(session)
        wx.switchTab({ url: '/pages/home/home' })
      })
      .catch((error) => {
        wx.showToast({ title: error.message || '登录失败', icon: 'none' })
      })
      .then(() => {
        this.setData({ loading: false })
      })
  }
})
