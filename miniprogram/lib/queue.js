const api = require('./api')
const member = require('./member')
const { bill, parseAmount, payOrCheck } = require('./payments')
const { samples, ticket } = require('./catalog')

const labels = { all:'全部', pending:'待审核', appealed:'申诉待复审', approved:'已通过', rejected:'未通过' }
const descriptions = {pending:'申请已送达，等待负责人审核。', appealed:'申诉已送达，等待负责人复审。'}
const noteLabels = { approved:'审核意见', rejected:'未通过原因', appealed:'申诉理由' }
const pageSize = 20
const tabs = counts => Object.keys(labels).map(key => ({key, title:labels[key], count:counts[key] || 0}))
const pad = n => String(n).padStart(2,'0')
function date(ts) {
  const time = new Date(ts)
  return time.getFullYear() + '/' + pad(time.getMonth()+1) + '/' + pad(time.getDate()) +
         ' ' + pad(time.getHours()) + ':' + pad(time.getMinutes())
}

function describe(row, inbox, expanded) {
  const events = row.events.slice().reverse().map(event => ({
    ...event,
    time:date(event.createdAt),
    title:event.status === 'appealed' ? '提交申诉' :
      (event.revision === 1 ? '审核' : '复审') + (event.status === 'approved' ? '通过' : '未通过')
  }))
  const last = events[0]
  events.push({title:'提交打印申请',time:date(row.createdAt),status:'pending',revision:0,note:''})
  return {
    ...row, events, expanded, bill:bill(row, inbox),
    sourceName:row.source === 'dev' ? '本地模拟' : row.source === 'wechat' || row.source === 'mini' ? '微信小程序' : '网页', number:ticket(row.id), when:date(row.createdAt),
    samples:samples(row), color:samples(row).map(t=>t.name).join('、'), badge:labels[row.status], hint:descriptions[row.status] || '',
    opinion:last ? last.note : '', heading:noteLabels[row.status] || '',
    verb:row.status === 'appealed' ? '复审' : '审核',
    canReview:inbox && (row.status === 'pending' || row.status === 'appealed'),
    canAppeal:!inbox && row.status === 'rejected'
  }
}

function queue(inbox) {
  return {
    ...member.actions,
    data:{
      ...member.fields, inbox, rows:[], filters:tabs({}), filter:'all', page:0, total:0, pages:0, signedOut:false,
      error:'', notice:'', fetching:true, editor:null, saving:false, paying:'', checking:false, forbidden:false
    },
    onShow() {
      if (this.data.workshop && this.data.viewer && (!api.getViewer() || this.data.viewer.userId!==api.getViewer().userId)) this.clearUser()
      this.visible = true
      this.expanded = this.expanded || new Set()
      const receipt = getApp().globalData.receipt
      if (receipt && !inbox) {
        this.setData({filter:'all', page:0, notice:receipt + ' 已提交'})
        getApp().globalData.receipt = ''
      }
      if (this.data.notice) this.expireNotice()
      if (!this.data.editor && !this.data.paying) this.load('show')
      clearInterval(this.timer)
      this.timer = setInterval(() => {
        if (this.visible && !this.loading && !this.data.editor && !this.data.paying && !this.data.forbidden && !this.data.authBusy && !this.data.signedOut) this.load('poll')
      }, 5000)
    },
    async signedIn() {
      this.setData({signedOut:false})
      await this.load('show')
    },
    clearUser() {
      this.expanded = new Set()
      this.previous = ''
      this.setData({viewer:null,signedOut:true,rows:[],total:0,pages:0,page:0,filter:'all',filters:tabs({}),notice:'',
        editor:null,error:'',forbidden:false,fetching:false,growth:null,memberError:''})
    },
    async signOut() {
      if (this.data.paying || this.data.saving || this.data.authBusy || this.data.signing) return
      const yes=await new Promise(resolve=>wx.showModal({
        title:'退出登录？',content:'已提交的申请和成长值会保留，未提交的草稿将清空。',
        confirmText:'退出登录',cancelText:'取消',confirmColor:'#007f6b',
        success:res=>resolve(res.confirm),fail:()=>resolve(false)
      }))
      if (!yes) return
      this.sequence++
      this.growthSeq=(this.growthSeq||0)+1
      this.loading=false
      this.setData({authBusy:true})
      try {
        await api.logout()
        this.clearUser()
      } catch(e) { if(!api.getViewer()) this.clearUser();this.setData({memberError:e.message}) }
      finally { this.setData({authBusy:false}) }
    },
    connect() {
      if(this.data.viewer) wx.navigateTo({url:'/pages/connect/index'})
    },
    expireNotice() {
      clearTimeout(this.noticeTimer)
      this.noticeTimer = setTimeout(() => {
        if (this.visible) this.setData({notice:''})
      }, 6000)
    },
    stop() {
      clearTimeout(this.noticeTimer)
      clearInterval(this.timer)
      this.visible = false
      this.sequence = (this.sequence || 0) + 1
      this.loading = false
    },
    onHide() { this.stop() },
    onUnload() { this.stop() },
    onPullDownRefresh() {
      if (!this.data.editor && !this.data.paying) this.load('show').finally(() => wx.stopPullDownRefresh())
      else wx.stopPullDownRefresh()
    },
    async load(reason) {
      const seq = this.sequence = (this.sequence || 0) + 1
      this.loading = true
      const { filter, page } = this.data
      if (reason !== 'poll') this.setData({fetching:true, error:''})
      try {
        if (reason === 'show') {
          if (!await api.restore()) {
            if(seq===this.sequence) this.clearUser()
            return
          }
          await api.refreshViewer()
          if(seq!==this.sequence)return
          this.setData({signedOut:false,viewer:api.getViewer()})
        }
        if (seq !== this.sequence) return
        if (!inbox && (reason!=='poll' || !this.lastGrowth || Date.now()-this.lastGrowth>14000)) {
          this.lastGrowth=Date.now()
          this.syncGrowth()
        }
        const results = await api.request('/requests?filter=' + filter +
          '&offset=' + (page * pageSize) + (inbox ? '&inbox=1' : ''))
        if (seq !== this.sequence || !this.visible) return
        const { rows, counts } = results
        if (!Array.isArray(rows) || !counts) throw new Error('暂时无法读取申请记录。')
        if (!rows.length && page > 0) {
          this.setData({page:0})
          return this.load('change')
        }
        const viewer = api.getViewer()
        const tag = JSON.stringify([filter,page,viewer,counts,rows.map(r => [r.id, r.revision, r.amountFen, r.payStatus, r.payMode, r.refundedFen,r.applicantName])])
        if (reason !== 'poll' || tag !== this.previous) {
          const old = this.data.filters.find(t => t.key === 'pending')
          const update = reason === 'poll' && this.previous ? {notice:''} : {}
          if (inbox && reason === 'poll' && old && counts.pending > old.count) {
            update.notice = '有新申请，请查看「待审核」。'
            this.expireNotice()
          }
          this.setData({
            viewer, filters:tabs(counts), total:counts.all, pages:Math.ceil(counts[filter] / pageSize),
            rows:rows.map(row => describe(row, inbox, this.expanded.has(row.id))), ...update
          })
          this.previous = tag
        }
        if (this.data.error || this.data.forbidden) this.setData({error:'', forbidden:false})
      } catch (error) {
        if (seq !== this.sequence || !this.visible) return
        if (!api.getViewer()) {
          this.clearUser()
          this.setData({memberError:error.message})
          return
        }
        const forbidden = error.status === 403 || error.status === 401
        const clear = forbidden ? { rows:[], total:0, pages:0, filters:tabs({}), viewer:null } : {}
        this.setData({ error:error.message, forbidden, ...clear })
      } finally {
        if (seq === this.sequence) {
          this.loading = false
          if (this.data.fetching) this.setData({fetching:false})
        }
      }
    },
    reload() { if (!this.loading) this.load('show') },
    filter(e) {
      this.setData({filter:e.currentTarget.dataset.key, page:0, rows:[], notice:''})
      this.load('change')
    },
    move(e) {
      const page = this.data.page + Number(e.currentTarget.dataset.step)
      if (page < 0 || page >= this.data.pages) return
      this.setData({page, rows:[], notice:''})
      wx.pageScrollTo({scrollTop:0, duration:0})
      this.load('change')
    },
    history(e) {
      const i = e.currentTarget.dataset.index
      const row = this.data.rows[i]
      if (!row) return
      if (row.expanded) this.expanded.delete(row.id)
      else this.expanded.add(row.id)
      this.setData({ ['rows[' + i + '].expanded']:!row.expanded })
    },
    copyId() {
      if (this.data.viewer) wx.setClipboardData({data:this.data.viewer.userId})
    },
    apply() { wx.switchTab({url:'/pages/apply/index'}) },
    open(e) {
      const { id, status } = e.currentTarget.dataset
      const row = this.data.rows.find(r => r.id === id)
      if (!row || this.data.editor || this.data.paying) return
      const appeal = status === 'appealed'
      const approve = status === 'approved'
      if (appeal ? !row.canAppeal : !row.canReview) return
      // Freeze the snapshot while editing. The server guards the revision on save.
      this.sequence++
      this.loading = false
      const title = appeal ? '发起申诉' : row.verb + (approve ? '通过' : '不通过')
      this.setData({ editingError:'', stale:false, notice:'', fetching:false,
        editor:{ row, status, title, note:'', length:0, actionId:api.uuid(),
          label:noteLabels[status], optional:approve,
          quote:approve && ['dev', 'wechat'].includes(row.source), amount:'',
          placeholder:appeal ? '请补充理由或说明情况' : approve ? '可以写给申请人的意见' : '请说明未通过的原因',
          confirm:appeal ? '提交申诉' : approve ? '确认通过' : '确认不通过' }
      })
    },
    amount(e) {
      if (!this.data.saving) this.setData({'editor.amount':e.detail.value, editingError:''})
    },
    async payment(e) {
      const { id, action } = e.currentTarget.dataset
      const row = this.data.rows.find(item => item.id === id)
      const checking = action === 'query'
      if (inbox || this.data.editor || this.data.paying || !row || !row.bill ||
          !(checking ? row.bill.query : row.bill.pay)) return
      this.setData({paying:id, checking, notice:'', error:''})
      try {
        const message = await payOrCheck(row, checking)
        this.setData({notice:message})
        if (this.visible) wx.showModal({ title:'付款结果', content:message, showCancel:false, confirmColor:'#007f6b' })
      } catch (error) {
        this.setData({notice:error.message})
        if (this.visible) wx.showModal({ title:'请核对付款信息', content:error.message, showCancel:false, confirmColor:'#007f6b' })
      } finally {
        this.setData({paying:'', checking:false})
        if (this.visible) this.expireNotice()
        if (this.visible) this.load('change')
      }
    },
    input(e) {
      if (this.data.saving) return
      const letters = Array.from(e.detail.value).slice(0,500)
      const text = letters.join('')
      this.setData({'editor.note':text,'editor.length':letters.length, editingError:''})
      return text
    },
    close() {
      if (this.data.saving) return
      this.setData({editor:null, editingError:''})
      this.load('change')
    },
    async confirm() {
      const { editor, saving, stale } = this.data
      if (!editor || saving || stale) return
      const { row, status, actionId } = editor
      const note = editor.note.trim()
      if (!editor.optional && !note) return this.setData({editingError:'请填写' + editor.label + '。'})
      const fields = { requestId:row.id, revision:row.revision, actionId, status, note }
      if (editor.quote) {
        fields.amountFen = parseAmount(editor.amount)
        if (fields.amountFen > 0 && row.payMode === 'off') {
          return this.setData({editingError:'在线收款未开通，暂时不能提交收费申请。'})
        }
        if (fields.amountFen === null) return this.setData({editingError:'请填写 0 至 999999.99 元，最多两位小数。免费请填 0。'})
      }
      this.setData({saving:true, editingError:''})
      try {
        const result = await api.request('/requests/actions', fields)
        if (result.status !== status) throw new Error('请刷新后核对最新记录。')
        const notice = status === 'appealed' ? '申诉已提交，等待负责人复审。' : row.verb + '结果已保存。'
        this.setData({editor:null, notice, page:0, filter:'all'})
        if (this.visible) this.expireNotice()
        if (this.visible) {
          wx.pageScrollTo({scrollTop:0,duration:0})
          this.load('change')
        }
      } catch (error) {
        this.setData({editingError:error.message, stale:[401,403,404,409].includes(error.status)})
      } finally {
        this.setData({saving:false})
      }
    },
    swallow() {}
  }
}

module.exports = queue
