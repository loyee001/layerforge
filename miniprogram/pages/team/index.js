const api=require('../../lib/api')
const dialog=(title,content,confirmText,danger=false)=>new Promise(resolve=>wx.showModal({
  title,content,confirmText,cancelText:'取消',confirmColor:danger?'#b44633':'#007c68',
  success:r=>resolve(!!r.confirm),fail:()=>resolve(false)
}))
const day=ms=>{
  const d=new Date(ms)
  return d.getFullYear()+'/'+(d.getMonth()+1)+'/'+d.getDate()
}
Page({
  data:{authorized:false,rows:[],shown:[],query:'',enabled:0,error:'',busy:false,loading:true,editor:null,feedback:''},
  onShow() { this.visible=true;return this.load() },
  onHide() { this.visible=false;this.seq=(this.seq||0)+1;this.setData({editor:null}) },
  onUnload() {this.visible=false},
  async onPullDownRefresh() {
    try { if(!this.data.busy && !this.data.editor) await this.load() }
    finally { wx.stopPullDownRefresh() }
  },
  denied() {
    this.setData({authorized:false,rows:[],shown:[],editor:null,loading:false,feedback:'',error:'请先使用管理员账号登录。'})
  },
  async load() {
    if (!api.getViewer()?.isOwner) return this.denied()
    const seq=this.seq=(this.seq||0)+1
    this.setData({loading:true,error:''})
    try {
      const {rows}=await api.request('/team')
      if(!this.visible || seq!==this.seq) return
      this.setData({authorized:true,rows:rows.map(item=>({...item,day:day(item.createdAt)})),
        enabled:rows.filter(item=>!item.disabled).length})
      this.filter(this.data.query)
    } catch(error) {
      if(!this.visible || seq!==this.seq) return
      if(error.status===401 || error.status===403) return this.denied()
      this.setData({error:error.message})
    } finally { if(seq===this.seq) this.setData({loading:false}) }
  },
  filter(query) {
    const key=query.toLowerCase().trim()
    this.setData({query,shown:this.data.rows.filter(item=>item.username.toLowerCase().includes(key))})
  },
  search(e){ this.filter(e.detail.value) },
  clearSearch(){this.filter('')},
  home(){ wx.switchTab({url:'/pages/mine/index'}) },
  edit(e) {
    if(this.data.busy || this.data.loading || !this.data.authorized) return
    const id=e.currentTarget.dataset.id
    const user=id?this.data.rows.find(row=>row.id===id):null
    if(id && !user) return
    this.setData({editor:user?{action:'reset',id,username:user.username}:{action:'create'},error:'',feedback:''})
    wx.pageScrollTo({scrollTop:0,duration:180})
  },
  close() { if(!this.data.busy) this.setData({editor:null,error:''}) },
  async submit(e) {
    const editor=this.data.editor
    if(!editor || this.data.busy) return
    const {password,confirmation,username}=e.detail.value
    const create=editor.action==='create'
    if(create && !username?.trim()) return this.setData({error:'请填写子账号名称。'})
    if(!password?.trim() || Array.from(password).length<8) return this.setData({error:'密码至少需要 8 个字符。'})
    if(password!==confirmation) return this.setData({error:'两次输入的密码不一致。'})
    if(!create && !await dialog('重置密码？','「'+editor.username+'」的原密码、找回码和现有登录将立即失效，成长值和记录会保留。','确认重置',true)) return
    const name=create?username.trim():editor.username
    await this.save({action:editor.action,...(create?{username:name}:{id:editor.id}),password},
      create?'已创建「'+name+'」，请私下告知对方初始密码。':'已重置「'+name+'」的密码。')
  },
  async toggle(e) {
    if(this.data.busy || this.data.loading || this.data.editor) return
    const child=this.data.rows.find(row=>row.id===e.currentTarget.dataset.id)
    if(!child) return
    const verb=child.disabled?'启用':'停用'
    const note=child.disabled?'启用后可用原密码重新登录。':'此账号将在所有设备退出，已有申请和成长值会保留。'
    if(!await dialog(verb+'「'+child.username+'」？',note,'确认'+verb,!child.disabled)) return
    return this.save({id:child.id,action:child.disabled?'enable':'disable'},'已'+verb+'「'+child.username+'」。')
  },
  async save(data,feedback) {
    if(this.data.busy || !this.visible || !api.getViewer()?.isOwner) return
    this.setData({busy:true,error:'',feedback:''})
    try {
      await api.request('/team',data)
      if(!this.visible) return
      this.setData({editor:null,feedback,...(data.action==='create'?{query:''}:{})})
      await this.load()
    } catch(error) {
      if(error.status===401 || error.status===403) return this.denied()
      if(this.visible) this.setData({error:error.message})
    } finally { this.setData({busy:false}) }
  }
})
