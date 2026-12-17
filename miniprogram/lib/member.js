const api = require('./api')
const {devSession,workshop} = require('../config')
const fields = {
  viewer:null, workshop:!!workshop, local:devSession, authBusy:false, memberError:'',
  growth:null, signing:false
}
const actions = {
  async signIn() {
    if(this.data.authBusy || this.data.busy || this.data.saving) return
    if (workshop) return wx.navigateTo({url:'/pages/account/index'})
    this.setData({authBusy:true,memberError:''})
    try {
      const viewer = await api.login()
      this.setData({viewer,error:'',forbidden:false})
      await this.syncGrowth()
      if(this.signedIn) await this.signedIn()
    } catch(error) {
      this.setData({memberError:error.message})
    } finally { this.setData({authBusy:false}) }
  },
  async restoreMember() {
    const viewer = await api.restore()
    this.setData({viewer,memberError:'',...(!viewer ? {growth:null}: {})})
    return viewer
  },
  async syncGrowth(claim=false) {
    if (!api.getViewer() || this.data.signing) return
    const number = this.growthSeq = (this.growthSeq||0)+1
    if (claim) this.setData({signing:true})
    try {
      const growth = await api.request('/growth',claim?{}:undefined)
      if (this.growthSeq !== number || !api.getViewer()) return
      this.setData({growth, memberError:''})
      if (claim && wx.showToast) wx.showToast({
        title:growth.awarded ? '成长值 +'+growth.awarded : '今天已签到',icon:'success'
      })
      return growth
    } catch(error) {
      if (number===this.growthSeq) {
        if(!api.getViewer()) {
          if(this.clearUser) this.clearUser()
          else this.setData({viewer:null,growth:null})
        }
        this.setData({memberError:error.message})
      }
    } finally {
      if (claim) this.setData({signing:false})
    }
  },
  showGrowth() {
    if (this.data.viewer && !this.data.signing) wx.navigateTo({url:'/pages/growth/index'})
  },
  checkIn() {
    if(!this.data.viewer || this.data.signing || this.data.busy || this.data.saving || this.data.paying) return
    if(!this.data.growth || this.data.growth.checked) return this.showGrowth()
    return this.syncGrowth(true)
  }
}
module.exports = {fields,actions}
