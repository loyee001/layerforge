const api = require('../../lib/api')
const member = require('../../lib/member')
const { selection, toggle, materials, speeds, ticket } = require('../../lib/catalog')
const app = getApp()
const defaults = { agreed:false, name:'', length:0, speed:100, material:'PLA', ...selection([]), error:'' }

Page({
  ...member.actions,
  data:{ ...member.fields, ...defaults, materials, speeds, busy:false, confirming:false },
  async onShow() {
    const reset = app.globalData.resetDraft
    const changes = {...(reset?defaults:{}),agreed:app.globalData.agreed}
    if (reset) {
      app.globalData.resetDraft = false
      this.retry = null
    }
    if (app.globalData.previewColor) {
      Object.assign(changes,selection(app.globalData.previewColor.split('、')),{error:''})
      app.globalData.previewColor = ''
    }
    this.setData(changes)
    this.visible = true
    try {
      if (await this.restoreMember()) await this.syncGrowth()
    } catch(error) { this.setData({memberError:error.message}) }
    clearInterval(this.growthTimer)
    if (this.visible && this.data.viewer) this.watchGrowth()
  },
  watchGrowth() {
    clearInterval(this.growthTimer)
    this.growthTimer=setInterval(()=>{
      if (this.visible && !this.data.busy && !this.data.confirming) this.syncGrowth()
    },15000)
  },
  signedIn() {
    if (this.visible) this.watchGrowth()
  },
  onHide() { this.visible=false; clearInterval(this.growthTimer) },
  onUnload() { this.onHide() },
  onShareAppMessage() {
    return {title:'造物工坊 · 3D 打印申请', path:'/pages/apply/index'}
  },
  toggleAgreement() {
    if (this.data.busy || this.data.confirming) return
    app.globalData.agreed = !this.data.agreed
    this.setData({agreed:app.globalData.agreed, error:''})
  },
  rules() {
    wx.switchTab({url:'/pages/rules/index'})
  },
  canEdit() {
    return this.data.agreed && !this.data.busy && !this.data.confirming
  },
  editName(e) {
    if (!this.canEdit()) return this.data.name
    const letters = Array.from(e.detail.value).slice(0, 80)
    const name = letters.join('')
    this.setData({ name, length:letters.length, error:'' })
    return name
  },
  pickColor(e) {
    if (this.canEdit()) this.setData({ ...toggle(this.data.selected,e.currentTarget.dataset.name),error:'' })
  },
  preview() {
    if (!this.canEdit()) return
    wx.navigateTo({ url:'/pages/preview/index?color=' + encodeURIComponent(this.data.color) })
  },
  pickSpeed(e) {
    if (!this.canEdit()) return
    const speed = Number(e.currentTarget.dataset.speed)
    if (speed === this.data.speed || !speeds.some(s => s.value === speed)) return
    if (speed <= 100) return this.setData({ speed })
    this.setData({ confirming:true })
    wx.showModal({
      title:'使用 ' + speed + '% 打印速度？',
      content:'提高速度可能影响打印质量，表面纹理和细节可能不够清晰。',
      confirmText:'确认使用', confirmColor:'#007f6b', cancelText:'取消',
      success:res => { if (res.confirm) this.setData({ speed }) },
      complete:() => this.setData({ confirming:false })
    })
  },
  async submit() {
    if (!this.canEdit()) return
    const { color, selected, material, speed } = this.data
    const name = this.data.name.trim()
    if (!name) return this.setData({ error:'请填写想打印的物品名称。' })
    if (!selected.length) return this.setData({error:'请至少选择一种打印颜色。'})
    if (!this.data.viewer || !api.getViewer()) return this.signIn()
    if (this.data.signing || this.data.authBusy) return
    this.setData({ busy:true, error:'' })
    try {
      const key = JSON.stringify([this.data.viewer.userId,name,material,color,speed])
      const current = await this.syncGrowth()
      if (!current) return
      const retry = this.retry && this.retry.key === key
      const growthCost = retry ? this.retry.cost : current.cost
      if (!retry && current.balance < growthCost) {
        this.setData({error:'还差 '+(growthCost-current.balance)+' 点成长值，请先签到。'})
        this.showGrowth()
        return
      }
      if (!retry && growthCost) {
        const ok = await new Promise(resolve=>wx.showModal({
          title:'确认使用 5 点成长值？',
          content:'提交「'+name+'」后，成长值将从 '+current.balance+' 点变为 '+(current.balance-growthCost)+' 点。提交成功即扣除，申诉不再扣点。',
          confirmText:'确认提交', cancelText:'取消', confirmColor:'#007f6b',
          success:r=>resolve(r.confirm),fail:()=>resolve(false)
        }))
        if (!ok) return
      }
      const values = {name, material, colors:selected, speed, rulesAccepted:true, qualityConfirmed:speed > 100, growthCost}
      if (!retry) this.retry = {key, id:api.uuid(), cost:growthCost}
      const row = await api.request('/requests', { ...values, id:this.retry.id })
      const number = ticket(row.id)
      this.retry = null
      app.globalData.agreed = false
      app.globalData.receipt = number
      this.setData({ ...defaults })
      await this.syncGrowth()
      wx.showModal({
        title:this.data.viewer.smsPreview?'已保存测试申请':'申请已提交',
        content:'申请编号 ' + number + '\n' + material + ' · ' + color + ' · ' + speed + '%\n'+(row.growthCost?'已扣除 5 点成长值。':'本次申请免成长值。')+(this.data.viewer.smsPreview?'本机测试申请不会交给工坊审核。':'请在「我的申请」查看审核结果。'),
        confirmText:'查看进度', cancelText:'继续申请', confirmColor:'#007f6b',
        success:res => {
          if (res.confirm) wx.switchTab({url:'/pages/mine/index'})
        }
      })
    } catch (error) {
      if (error.status && error.status<500) this.retry=null
      this.setData({ error:error.message + (!error.status ? ' 若已提交，请先查看「我的申请」。' : '') })
    } finally {
      this.setData({ busy:false })
    }
  }
})
