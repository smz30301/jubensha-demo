const { api } = require('./services/api')

App({
  globalData: {
    user: null,
    ready: false,
    scriptListRequested: false
  },

  onLaunch() {
    this.restore()
  },

  restore() {
    const saved = api.currentSession()
    if (saved) {
      this.globalData.user = saved.user
      this.globalData.ready = true
    }
  },

  setSession(session) {
    this.globalData.user = session.user
    this.globalData.ready = true
  },

  clearSession() {
    api.logout()
    this.globalData.user = null
    this.globalData.ready = false
  }
})
