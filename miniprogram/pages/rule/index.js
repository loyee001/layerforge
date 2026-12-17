const { rules } = require('../../lib/rules')
Page({
  data:{ rule: rules[0], total: rules.length },
  onLoad(query) {
    this.showRule(Number(query.num))
  },
  showRule(num) {
    const rule = rules[num - 1] || rules[0]
    this.setData({rule})
    wx.setNavigationBarTitle({title:'规则须知 · 第 ' + rule.num + ' 条'})
  },
  move(e) {
    const num = this.data.rule.num + Number(e.currentTarget.dataset.step)
    if (num >= 1 && num <= rules.length) this.showRule(num)
  },
  directory() {
    const stack = getCurrentPages()
    const last = stack[stack.length - 2]
    if (last && last.route === 'pages/rules/index') wx.navigateBack()
    else wx.switchTab({url:'/pages/rules/index'})
  }
})
