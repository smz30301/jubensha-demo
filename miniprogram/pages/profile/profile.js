const { api } = require('../../services/api')
const { MOCK } = require('../../config')
const fmt = require('../../utils/format')
const { latestBySession } = require('../../utils/applications')
const mockDb = require('../../mock/db')

function membershipDays(expiresOn) {
  if (!expiresOn) return 0
  const expiry = new Date(expiresOn + 'T00:00:00')
  if (Number.isNaN(expiry.getTime())) return 0
  const now = new Date()
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  return Math.max(0, Math.ceil((expiry - today) / 86400000))
}

const LEDGER_TYPE = {
  recharge: '门店充值',
  consume: '到店消费',
  gift: '商家赠送',
  refund: '退款',
  correction: '后台修正'
}

Page({
  data: {
    user: null,
    isMember: false,
    memberships: [],
    applications: [],
    openStore: '',
    ledger: [],
    loading: true,
    mock: MOCK,
    initial: ''
  },

  onShow() {
    const session = api.currentSession()
    if (!session) {
      wx.reLaunch({ url: '/pages/login/login' })
      return
    }
    const tab = typeof this.getTabBar === 'function' ? this.getTabBar() : null
    if (tab) tab.setData({ selected: 3 })
    const user = getApp().globalData.user || session.user
    this.setData({ user, initial: fmt.initial(user && user.nickname) })
    this.load()
  },

  load() {
    this.setData({ loading: true })
    return Promise.all([api.memberships(), api.applications()])
      .then((res) => {
        const memberships = (res[0] || []).map((m) =>
          Object.assign({}, m, {
            balance_label: fmt.money(m.balance),
            member_text: m.is_member ? '会员' : '普通玩家',
            days_left: m.is_member ? membershipDays(m.expires_on) : 0
          })
        )
        const applications = latestBySession(res[1]).map((a) =>
          Object.assign({}, a, {
            status_label: fmt.statusLabel(a.status),
            date_label: fmt.dateLabel(a.date)
          })
        )
        this.setData({ memberships, applications, isMember: !!(memberships[0] && memberships[0].is_member) })
      })
      .catch((error) => wx.showToast({ title: error.message || '加载失败', icon: 'none' }))
      .then(() => this.setData({ loading: false }))
  },

  toggleLedger(e) {
    const id = e.currentTarget.dataset.id
    if (this.data.openStore === id) {
      this.setData({ openStore: '', ledger: [] })
      return
    }
    api
      .ledger(id)
      .then((rows) => {
        const ledger = (rows || []).map((t) =>
          Object.assign({}, t, {
            delta_label: fmt.signedMoney(t.delta),
            positive: t.delta > 0,
            type_label: LEDGER_TYPE[t.type] || t.type,
            date_label: fmt.dateLabel(String(t.created_at || '').slice(0, 10))
          })
        )
        this.setData({ openStore: id, ledger })
      })
      .catch((error) => wx.showToast({ title: error.message || '流水加载失败', icon: 'none' }))
  },

  stopTap() {},

  openTerms() {
    wx.navigateTo({ url: '/pages/legal/legal?type=terms' })
  },

  openPrivacy() {
    wx.navigateTo({ url: '/pages/legal/legal?type=privacy' })
  },

  resetDemo() {
    wx.showModal({
      title: '重置演示数据',
      content: '将清空本机演示报名与收藏，恢复初始数据。',
      success: (res) => {
        if (!res.confirm) return
        mockDb.reset()
        this.setData({ openStore: '', ledger: [] })
        this.load()
        wx.showToast({ title: '已恢复初始数据', icon: 'none' })
      }
    })
  },

  logout() {
    wx.showModal({
      title: '退出登录',
      content: '退出后需要重新微信登录。',
      success: (res) => {
        if (!res.confirm) return
        getApp().clearSession()
        wx.reLaunch({ url: '/pages/login/login' })
      }
    })
  }
})
