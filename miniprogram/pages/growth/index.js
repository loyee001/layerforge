const member = require('../../lib/member')
Page({
  ...member.actions,
  data:{ ...member.fields,bonus:0,calendar:Array.from({length:12},(_,i)=>i+1) },
  async onShow() {
    this.active=true
    try {
      if(!await this.restoreMember())return wx.switchTab({url:'/pages/mine/index'})
      if(!this.active)return
      await this.read()
      if(this.active)this.poll=setInterval(()=>this.read(),15000)
    } catch(error) {this.setData({memberError:error.message})}
  },
  onHide() {this.active=false; clearInterval(this.poll)},
  onUnload() {this.onHide()},
  async read(sign=false) {
    if (this.loading || this.data.signing) return
    this.loading=true
    try {
      const before=this.data.growth
      const info=await this.syncGrowth(sign)
      if(!info)return
      if (sign || !before || info.today!==before.today) this.setData({bonus:info.awarded})
    } finally { this.loading=false }
  },
  onPullDownRefresh(){this.read().finally(()=>wx.stopPullDownRefresh())},
  retry(){return this.read()},
  claim(){
    if(!this.data.growth || this.data.growth.checked)return
    return this.read(true)
  }
})
