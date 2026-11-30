Component({
  data: {
    selected: 0,
    list: [
      { pagePath: '/pages/home/home', text: '首页', icon: 'home' },
      { pagePath: '/pages/scripts/scripts', text: '剧本', icon: 'book' },
      { pagePath: '/pages/recruitment/recruitment', text: '约车', icon: 'calendar' },
      { pagePath: '/pages/profile/profile', text: '我的', icon: 'user' }
    ]
  },

  methods: {
    switchTab(e) {
      const index = Number(e.currentTarget.dataset.index)
      const item = this.data.list[index]
      if (!item) return
      this.setData({ selected: index })
      wx.switchTab({ url: item.pagePath })
    }
  }
})
