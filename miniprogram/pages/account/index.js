const api = require('../../lib/api')
const phone = require('../../lib/phone')
const names = {phone:'手机登录',login:'登录', register:'注册', reset:'找回密码', password:'修改密码', recovery:'生成找回码'}
const help = {
  login:'用同一账号，随时查看成长值和申请进度。',
  phone:'输入测试手机号，验证码将在这台 Mac 上显示。',
  register:'可以使用昵称。请勿填写手机号或真实姓名。',
  reset:'输入之前保存的找回码，即可重新设置密码。',
  password:'修改成功后，其他设备将退出登录，原找回码失效。',
  recovery:'找回码仅显示一次。生成新码后，旧码立即失效。'
}
Page({
  ...phone.actions,
  data:{...phone.fields,viewer:null,mode:'login',title:names.login,help:help.login,busy:false,error:'',code:'',visible:false},
  onLoad() {
    const viewer=api.getViewer()
    if (viewer && viewer.smsPreview) return wx.navigateBack()
    const showPhone=!!(api.supportsPhone && api.supportsPhone())
    this.setData({viewer,showPhone})
    if(viewer) this.select('password')
    else if(showPhone) this.select('phone')
    wx.setNavigationBarTitle({title:viewer?'账号设置':'工坊账号'})
  },
  onShow() {
    if (this.data.mode==='phone') this.phoneCountdown()
    if(this.data.viewer && !api.getViewer()) this.signedOut()
  },
  onHide(){ clearInterval(this.clock); if(this.data.code) this.setData({code:''}) },
  onUnload(){ this.resetPhone() },
  signedOut() {
    this.setData({viewer:null,busy:false,code:''})
    this.select('login')
    wx.setNavigationBarTitle({title:'工坊账号'})
  },
  select(mode) {
    if(this.data.busy || !Object.prototype.hasOwnProperty.call(names,mode)) return
    if(!!this.data.viewer !== ['password','recovery'].includes(mode)) return
    if(mode==='phone' && !this.data.showPhone) return
    if(this.data.mode===mode) return
    if(this.data.mode==='phone') this.resetPhone()
    this.setData({mode,title:names[mode],help:help[mode],error:'',code:'',visible:false})
  },
  choose(e) { this.select(e.currentTarget.dataset.mode) },
  reveal() { this.setData({visible:!this.data.visible}) },
  async submit(e) {
    if(this.data.busy) return
    const mode=this.data.mode, values=e.detail.value
    const username=(values.username||'').trim(), password=values.password||''
    const current=values.current||'', recovery=(values.recovery||'').trim()
    const error=message=>this.setData({error:message})
    if(!this.data.viewer && !username) return error('请填写用户名。')
    if(this.data.viewer && !current) return error('请填写当前密码。')
    if(mode==='reset' && !recovery) return error('请填写找回码。')
    if(mode!=='recovery' && !password) return error('请填写密码。')
    if(!['login','recovery'].includes(mode)) {
      if(Array.from(password).length<8 || !password.trim()) return error('密码至少需要 8 个字符。')
      if(password!==values.confirmation) return error('两次输入的密码不一致。')
      if(mode==='password' && current===password) return error('新密码需要和当前密码不同。')
    }
    this.setData({busy:true,error:'',code:''})
    try {
      if(mode==='recovery') {
        const code=await api.recovery(current)
        this.setData({code,viewer:api.getViewer(),visible:false})
        return
      }
      if(mode==='password') {
        await api.changePassword(current,password)
        wx.navigateBack({success:()=>wx.showToast({title:'密码已修改',icon:'success'})})
        return
      }
      const viewer=await api.login({action:mode,username,password,...(mode==='reset'?{recovery}:{})})
      if(viewer.isOwner || getCurrentPages().length===1) wx.switchTab({url:'/pages/mine/index'})
      else wx.navigateBack({success:()=>wx.showToast({title:mode==='register'?'注册成功':'已登录',icon:'success'})})
    } catch(err) {
      if(this.data.viewer && !api.getViewer()) this.signedOut()
      error(err.message)
    } finally { this.setData({busy:false}) }
  }
})
