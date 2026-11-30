const { api } = require('../../services/api')
const fmt = require('../../utils/format')

Page({
  data: {
    id: '',
    script: null,
    loading: true,
    error: '',
    favoriting: false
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
      .script(this.data.id)
      .then((row) => {
        const script = Object.assign({}, row, { cover: row.cover || 0, mark: fmt.initial(row.name) })
        script.offers = (row.offers || []).map((o) =>
          Object.assign({}, o, { price_label: fmt.money(o.price) })
        )
        this.setData({ script })
        wx.setNavigationBarTitle({ title: script.name })
      })
      .catch((error) => this.setData({ error: error.message || '加载失败' }))
      .then(() => this.setData({ loading: false }))
  },

  toggleFavorite() {
    if (this.data.favoriting) return
    this.setData({ favoriting: true })
    api
      .toggleFavorite(this.data.id)
      .then((res) => {
        this.setData({ 'script.favorite': res.favorite })
        wx.showToast({ title: res.favorite ? '已收藏' : '已取消收藏', icon: 'none' })
      })
      .catch((error) => wx.showToast({ title: error.message || '操作失败', icon: 'none' }))
      .then(() => this.setData({ favoriting: false }))
  },

  openStore(e) {
    const offer = this.data.script.offers.find((o) => o.store_id === e.currentTarget.dataset.id)
    if (!offer) return
    wx.showModal({
      title: offer.store_name,
      content: '《' + this.data.script.name + '》' + offer.price_label + '/人',
      showCancel: false,
      confirmText: '知道了'
    })
  }
})
