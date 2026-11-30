const { api } = require('../../services/api')
const present = require('../../utils/present')

const APPLY_COPY = {
  pending: ['等待门店确认', '门店确认后会与你联系，请保持电话或微信畅通。'],
  confirmed: ['已确认上车', '开场前请提前到店，费用到店结算。'],
  rejected: ['报名未通过', '可以重新报名本场，或看看其他场次。']
}

Page({
  data: {
    id: '',
    session: null,
    loading: true,
    error: '',
    applying: false,
    submitting: false,
    form: { nickname: '', phone: '', wechat: '', note: '' }
  },

  onLoad(options) {
    this.setData({ id: options.id || '' })
    if (!api.currentSession()) {
      wx.reLaunch({ url: '/pages/login/login' })
      return
    }
    this.load()
  },

  load() {
    this.setData({ loading: true, error: '' })
    return api
      .session(this.data.id)
      .then((row) => {
        const session = present.session(row)
        session.my_application = row.my_application
        session.can_apply = row.can_apply
        const copy = row.my_application ? APPLY_COPY[row.my_application.status] : null
        session.apply_title = copy ? copy[0] : ''
        session.apply_desc = copy ? copy[1] : ''
        this.setData({ session })
        wx.setNavigationBarTitle({ title: session.script_name })
      })
      .catch((error) => this.setData({ error: error.message || '加载失败' }))
      .then(() => this.setData({ loading: false }))
  },

  startApply() {
    const user = getApp().globalData.user || {}
    const current = this.data.form
    this.setData({
      applying: true,
      form: {
        nickname: current.nickname || user.nickname || '',
        phone: current.phone,
        wechat: current.wechat,
        note: current.note
      }
    })
  },

  cancelApply() {
    this.setData({ applying: false })
  },

  onInput(e) {
    const field = e.currentTarget.dataset.field
    const form = Object.assign({}, this.data.form)
    form[field] = e.detail.value
    this.setData({ form })
  },

  submitApply() {
    if (this.data.submitting) return
    const form = this.data.form
    if (!String(form.nickname || '').trim()) {
      wx.showToast({ title: '请填写昵称', icon: 'none' })
      return
    }
    if (!String(form.phone || '').trim() && !String(form.wechat || '').trim()) {
      wx.showToast({ title: '电话和微信至少填一个', icon: 'none' })
      return
    }
    this.setData({ submitting: true })
    return api
      .apply(this.data.id, form)
      .then(() => {
        wx.showToast({ title: '报名已提交', icon: 'success' })
        this.setData({ applying: false })
        return this.load()
      })
      .catch((error) => {
        // 401 已由请求层清理会话并回登录页，不再在已离开的页面弹提示。
        if (error.statusCode === 401) return
        wx.showToast({ title: error.message || '报名失败', icon: 'none' })
        // 重复报名等冲突：关闭表单并刷新为服务端当前状态。
        if (error.statusCode === 409) {
          this.setData({ applying: false })
          return this.load()
        }
      })
      .then(() => this.setData({ submitting: false }))
  },

  onPullDownRefresh() {
    return this.load().then(() => wx.stopPullDownRefresh())
  },

  onShareAppMessage() {
    const session = this.data.session
    return {
      title: session ? '《' + session.script_name + '》' + session.date_label + ' 还差 ' + session.left + ' 人' : '剧场账本',
      path: '/pages/session/session?id=' + this.data.id
    }
  }
})
