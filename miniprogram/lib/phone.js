const api=require('./api')

// The number, verification input and opaque tickets remain page-local.
// Nothing is persisted to WeChat storage, analytics or navigation URLs.
const fields={
  showPhone:false, image:'', sent:false, cooldown:0, phoneReady:false,
  imageReady:false, otpReady:false, inputKey:0, phoneHint:''
}
const actions={
  resetPhone() {
    this.phoneEpoch=(this.phoneEpoch||0)+1
    clearInterval(this.clock)
    this.phoneNumber=this.imageTicket=this.otpTicket=this.answer=this.pin=''
    this.resendAt=0
    this.setData({...fields,showPhone:this.data.showPhone})
  },
  phoneInput(e) {
    if(this.data.busy) return this.phoneNumber
    const value=e.detail.value.replace(/\D/g,'').slice(0,11)
    if(this.phoneNumber!==value) {
      this.resetPhone()
      this.phoneNumber=value
      this.setData({phoneReady:/^1[3-9]\d{9}$/.test(value),error:''})
    }
    return value
  },
  imageInput(e) {
    this.answer=e.detail.value.replace(/\D/g,'').slice(0,4)
    this.setData({imageReady:this.answer.length===4,error:''})
    return this.answer
  },
  otpInput(e) {
    this.pin=e.detail.value.replace(/\D/g,'').slice(0,6)
    this.setData({otpReady:this.pin.length===6,error:''})
    return this.pin
  },
  phoneCountdown() {
    clearInterval(this.clock)
    const update=()=>{
      const cooldown=Math.max(0,Math.ceil(((this.resendAt||0)-Date.now())/1000))
      if(cooldown!==this.data.cooldown) this.setData({cooldown})
      if(!cooldown) clearInterval(this.clock)
    }
    update()
    if(this.data.cooldown>0) this.clock=setInterval(update,500)
  },
  async phoneStep(action) {
    if(this.data.busy || this.data.mode!=='phone') return
    if(!this.data.phoneReady) return this.setData({error:'请填写 11 位手机号。'})
    if(this.data.cooldown && action!=='verify') return
    if(action==='send' && (!this.imageTicket || !this.data.imageReady)) return this.setData({error:'请填写图片里的 4 位数字。'})
    if(action==='verify' && (!this.otpTicket || !this.data.otpReady)) return this.setData({error:'请填写电脑收到的 6 位验证码。'})
    const epoch=this.phoneEpoch, current=()=>epoch===this.phoneEpoch && this.data.mode==='phone'
    const payload={action,phone:this.phoneNumber}
    if(action==='send') Object.assign(payload,{ticket:this.imageTicket,code:this.answer})
    if(action==='verify') Object.assign(payload,{ticket:this.otpTicket,code:this.pin})
    this.setData({busy:true,error:''})
    try {
      const result=await api.phone(payload,current)
      if(!current()) return
      if(action==='image') {
        this.imageTicket=result.ticket
        this.answer=''
        this.setData({image:result.image,imageReady:false,inputKey:this.data.inputKey+1})
      } else if(action==='send') {
        this.imageTicket=this.answer=this.pin=''
        this.otpTicket=result.ticket
        this.resendAt=Date.now()+result.resendIn*1000
        this.setData({sent:true,image:'',otpReady:false,inputKey:this.data.inputKey+1,
          phoneHint:'验证码已送到电脑收件箱，5 分钟内有效。'})
        this.phoneCountdown()
      } else {
        this.resetPhone()
        this.setData({busy:false})
        if(getCurrentPages().length===1) wx.switchTab({url:'/pages/mine/index'})
        else wx.navigateBack({success:()=>wx.showToast({title:'体验账号已登录',icon:'success'})})
      }
    } catch(err) {
      if(!current()) return
      if(action==='send' || action==='image') {
        this.imageTicket=this.answer=''
        this.setData({image:'',imageReady:false})
      } else {
        this.pin=''
        this.setData({otpReady:false,inputKey:this.data.inputKey+1})
      }
      this.setData({error:err.message})
    } finally { if(current()) this.setData({busy:false}) }
  },
  newImage(){return this.phoneStep('image')},
  sendCode(){return this.phoneStep('send')},
  verifyCode(){return this.phoneStep('verify')},
  inboxHelp(){
    wx.showModal({title:'在哪里看验证码？',content:'在这台 Mac 上打开「LayerForge 验证码」窗口。窗口关闭后，可双击项目里的「打开验证码收件箱.command」。本机体验不会向手机发送短信。',showCancel:false,confirmText:'知道了',confirmColor:'#007f6b'})
  }
}
module.exports={fields,actions}
