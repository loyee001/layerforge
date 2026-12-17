const api = require('../../lib/api')
Page({
  data:{ linked:null, username:'', pending:null, code:'', busy:false, ready:false, error:'', notice:'' },
  async onShow(){
    this.active=true
    if(!api.getViewer())return wx.switchTab({url:'/pages/mine/index'})
    await this.update()
    if(this.active) this.poll=setInterval(()=>{
      if(!this.data.linked && this.data.pending && !this.data.busy) this.update()
    },3000)
  },
  onHide(){ this.active=false; clearInterval(this.poll) },
  onUnload(){this.onHide()},
  onPullDownRefresh(){this.update().finally(()=>wx.stopPullDownRefresh())},
  async update(action){
    if(this.data.busy || (!action&&this.reading)) return
    this.reading=true
    const seq=this.seq=(this.seq||0)+1
    if(action)this.setData({busy:true,error:'',notice:''})
    try {
      const body=action ? {action} : undefined
      if(action==='confirm')body.nonce=this.data.pending.nonce
      const result=await api.request('/link',body)
      if(this.seq!==seq)return
      const {linked,username,pending}=result
      const same=!!pending && pending.nonce===this.data.pending?.nonce
      const code=result.code || (same && !pending.username ? this.data.code : '')
      const notice=action==='confirm'?'关联成功，两端可以共同查看申请和成长值。':
        action==='unlink'?'已解除关联。':action==='cancel'?'已取消本次关联。':
        !action && this.data.pending && !pending && !linked?'关联请求已失效，请重新获取关联码。':''
      this.setData({linked,username:username||'',pending,code,notice,ready:true,error:''})
    } catch(error) {
      if(this.seq===seq)this.setData({error:error.message,ready:true})
    } finally {
      if(this.seq===seq){this.reading=false;this.setData({busy:false})}
    }
  },
  start(){ return this.update('start') },
  cancel(){ return this.update('cancel') },
  copy(){ if(this.data.code)wx.setClipboardData({data:this.data.code}) },
  confirm(){
    if(this.data.pending?.username) return this.update('confirm')
  },
  unlink(){
    wx.showModal({title:'解除账号关联？',content:'各自保留原先提交的申请和各自尚未使用的成长值。',confirmText:'解除关联',
      confirmColor:'#ae4935',success:r=>{if(r.confirm)this.update('unlink')}})
  }
})
