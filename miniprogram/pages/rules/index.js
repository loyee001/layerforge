const { chapters, rules } = require('../../lib/rules')
const app = getApp()
const normalize = value => String(value).replace(/\s+/g, '').toLowerCase()
const index = rules.map(rule => ({
  name:rule.name, num:rule.num, chapter:rule.chapter,
  search:normalize('第' + rule.num + '条' + rule.chapter + rule.name + rule.text)
}))

function search(value) {
  const query = normalize(value)
  const hits = index.filter(item => !query || item.search.includes(query))
  return {
    query:value, count:hits.length,
    groups:chapters.map(({title}) => ({
      title,
      entries:hits.filter(r => r.chapter === title).map(r => ({name:r.name, num:r.num}))
    })).filter(g => g.entries.length > 0)
  }
}

Page({
  data:{ ...search(''), agreed:false },
  onShow() {
    this.setData({agreed:app.globalData.agreed})
  },
  update(e) {
    this.setData(search(e.detail.value))
    wx.pageScrollTo({scrollTop:0, duration:0})
  },
  clearSearch() {
    this.update({detail:{value:''}})
  },
  agree() {
    const agreed = !this.data.agreed
    app.globalData.agreed = agreed
    this.setData({agreed})
  },
  write() {
    if (this.data.agreed) wx.switchTab({url:'/pages/apply/index'})
  }
})
