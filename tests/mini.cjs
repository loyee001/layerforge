// Run node tests/mini.cjs with no network, IDE, accounts or payment credentials.
// Add --integration after building server/ to connect the page JS to a separate
// Next.js on loopback with an isolated SQLite DB and simulated payment only.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const root = path.join(__dirname, '../miniprogram')
const mini = file => require(path.join(root,file))
const tick = () => new Promise(resolve => setImmediate(resolve))
const tap = dataset => ({currentTarget:{dataset}})
const input = value => ({detail:{value}})
const config = mini('config')
const modal = []
const sent = []
const storage = new Map()
let mock, accept = true, loginCalls = 0, cashierResult = 'success'
const app = {globalData:{}}
global.getApp = () => app
global.wx = {
  getDeviceInfo:() => ({platform:'devtools'}),
  getStorageSync:key => storage.get(key),
  setStorageSync:(key, value) => storage.set(key,value),
  showModal(options) {
    modal.push(options)
    options.success?.({confirm:accept, cancel:!accept})
    options.complete?.()
  },
  login({success}) { loginCalls++; success({code:'temporary-test-code'}) },
  request(options) {
    const endpoint = options.url.slice(config.apiBase.length)
    sent.push([endpoint, options.data, options.header.Authorization])
    const response = mock(endpoint, options.data, options.header)
    if (response === null) return options.fail()
    options.success({statusCode:response.http || 200, data:response})
  },
  requestPayment(options) {
    assert.equal(options.package, 'prepay_id=mock')
    sent.push(['cashier'])
    if (cashierResult === 'success') options.success({})
    else options.fail({errMsg:cashierResult})
  },
  switchTab(){}, pageScrollTo(){}, stopPullDownRefresh(){}, setNavigationBarTitle(){}
}

function page(name) {
  let result
  global.Page = options => { result = options }
  const file = path.join(root,'pages', name, 'index.js')
  delete require.cache[file]
  require(file)
  result.setData = update => {
    for (const [key, value] of Object.entries(update)) {
      const parts = key.replace(/\[(\d+)\]/g, '.$1').split('.')
      let obj = result.data
      for (const part of parts.slice(0,-1)) obj = obj[part]
      obj[parts.at(-1)] = value
    }
  }
  return result
}

function reset(local) {
  Object.assign(config, {workshop:false, devSession:local, apiBase:local ? 'http://127.0.0.1:4317/api' : 'https://workshop.invalid/api'})
  for (const file of ['api','queue','payments','member']) delete require.cache[require.resolve(path.join(root,'lib',file))]
  storage.clear()
  sent.length = 0
  modal.length = 0
  accept = true
}
function basics() {
  const manifest = mini('app.json')
  for (const p of manifest.pages) {
    for(const ext of ['js','json','wxss','wxml']) assert(fs.statSync(path.join(root,p+'.'+ext)).size)
  }
  for (const item of manifest.tabBar.list) {
    for (const key of ['iconPath','selectedIconPath']) assert(fs.statSync(path.join(root,item[key])).size < 40960)
  }
  const {chapters,rules} = mini('lib/rules')
  assert.equal(chapters.length,10)
  assert.equal(rules.length,100)
  assert.match(rules[7].text,/12 天起每次领 15 点/)
  assert.match(rules[88].text,/扣 5 点/)
  assert.equal(new Set(rules.map(r=>r.name)).size,100)
  const menu = page('rules')
  const detail = page('rule')
  for (const [i, rule] of rules.entries()) {
    assert.equal(rule.num,i+1)
    detail.onLoad({num:String(rule.num)})
    assert.equal(detail.data.rule.name,rule.name)
    assert(rule.text.length)
  }
  menu.update(input('124%'))
  assert(menu.data.groups.flatMap(g=>g.entries).some(x=>x.num === 54))
  menu.update(input('付款'))
  assert(menu.data.groups.flatMap(g=>g.entries).some(x=>x.num === 90))
  menu.clearSearch()
  assert.equal(menu.data.count,100)
  const { software, axesAt, fit, tint, yaw0, pitch0 } = mini('lib/renderer')
  const points = new Float32Array(mini('lib/mesh')).map((n,i) => (n-(i%3===2?3250:0))/6500)
  const frame = []
  const viewer = software({
    createImageData:(w,h) => ({width:w,height:h,data:new Uint8ClampedArray(w*h*4)}),
    putImageData:p => frame.push(Buffer.from(p.data))
  }, points)
  for (const angle of [yaw0,1.1]) viewer.draw({
    width:300,height:300,axes:axesAt(angle,pitch0),zoom:230,
    center:fit(points).center,color:tint('#54c9ae')
  })
  assert(frame[0].filter(n=>n).length > 15000)
  assert(!frame[0].equals(frame[1]))
  console.log('PASS manifest, rules and title links, search, native canvas mesh')
}

async function workflow() {
  reset(true)
  const errors = []
  const row = {source:'dev',createdAt:new Date().toISOString(),events:[],revision:0,
    status:'pending',amountFen:0,payStatus:'none',payMode:'demo',refundedFen:0}
  let retry = true, owner = false
  const identity = () => ({token:'dev-token',userId:'simulated-user',mode:'dev',isOwner:owner})
  mock = (endpoint, body, headers) => {
    if (endpoint === '/session') return identity()
    if (endpoint === '/growth') return {free:3,cost:0,balance:0,checked:false,todayReward:4}
    if (headers.Authorization !== 'Bearer dev-token') errors.push('invalid bearer')
    if (endpoint === '/requests') {
      Object.assign(row,body)
      if (retry) { retry=false; return null }
      return row
    }
    if (endpoint.startsWith('/requests?')) {
      const counts = {all:1, [row.status]:1}
      return {rows:[row],counts}
    }
    if (endpoint === '/requests/actions') {
      if (body.requestId !== row.id || body.revision !== row.revision) errors.push('stale action')
      row.status = body.status
      row.revision++
      row.events.push({revision:row.revision,createdAt:row.createdAt,status:row.status,note:body.note})
      if (body.amountFen) { row.amountFen = body.amountFen; row.payStatus = 'unpaid' }
      return {status:row.status,revision:row.revision}
    }
    if (endpoint === '/payments') {
      if (body.action === 'simulate') row.payStatus = 'paid'
      return row
    }
    errors.push('unknown route ' + endpoint)
    return null
  }
  const form = page('apply')
  await form.onShow()
  form.pickColor(tap({name:'白色'}))
  await form.submit()
  assert.equal(sent.length,0)
  assert.equal(form.data.color,'')
  form.toggleAgreement()
  form.editName(input('小熊笔筒'))
  form.pickColor(tap({name:'天空蓝'}))
  assert.deepEqual(form.data.selected,[])
  await form.submit()
  assert.match(form.data.error,/至少选择一种/)
  for(const name of ['黄色','黑色','白色','白色']) form.pickColor(tap({name}))
  assert.deepEqual(form.data.selected,['黑色','黄色'])
  for (const speed of [66,100]) form.pickSpeed(tap({speed}))
  assert.equal(modal.length,0)
  for (const speed of [124,166]) {
    const before = form.data.speed
    accept=false
    form.pickSpeed(tap({speed}))
    assert.equal(form.data.speed,before)
    assert.match(modal.at(-1).content,/可能影响打印质量/)
    accept=true
    form.pickSpeed(tap({speed}))
    assert.equal(form.data.speed,speed)
  }
  await form.submit()
  assert(form.data.viewer)
  assert.equal(row.id,undefined,'login alone must not submit')
  await form.submit()
  assert(form.data.error)
  const id = row.id
  await form.submit()
  assert.equal(row.id,id)
  assert.equal(row.speed,166)
  assert.equal(row.material,'PLA');assert.deepEqual(row.colors,['黑色','黄色'])
  assert(row.qualityConfirmed && row.rulesAccepted)
  assert.equal(form.data.agreed,false)
  assert.equal(loginCalls,0)
  assert.match(sent[0][1].devId,/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/)
  const mine = page('mine')
  const inbox = page('inbox')
  try {
    mine.onShow()
    await tick()
    assert.equal(mine.data.viewer.isOwner,false)
    assert.equal(mine.data.rows[0].canReview,false)
    owner=true
    inbox.onShow()
    await tick()
    assert.equal(inbox.data.rows[0].canReview,true)
    inbox.open(tap({id,status:'rejected'}))
    await inbox.confirm()
    assert(inbox.data.editingError)
    inbox.input(input('请说明尺寸'))
    await inbox.confirm()
    await mine.load('poll')
    assert.equal(mine.data.rows[0].canAppeal,true)
    mine.open(tap({id,status:'appealed'}))
    mine.input(input('高度 8 厘米'))
    await mine.confirm()
    await inbox.load('poll')
    assert.equal(inbox.data.rows[0].badge,'申诉待复审')
    inbox.open(tap({id,status:'approved'}))
    assert.equal(inbox.data.editor.title,'复审通过')
    assert(inbox.data.editor.quote)
    for (const value of ['','-5','1.234','1000000']) {
      inbox.amount(input(value))
      await inbox.confirm()
      assert(inbox.data.editingError)
      assert.equal(row.status,'appealed')
    }
    inbox.amount(input('12.09'))
    await inbox.confirm()
    await mine.load('poll')
    assert.equal(row.amountFen,1209)
    assert.equal(mine.data.rows[0].events.length,4)
    assert.equal(mine.data.rows[0].bill.button,'模拟支付')
    assert.equal(mine.data.rows[0].bill.amount,'¥12.09')
    accept=false
    await mine.payment(tap({id,action:'pay'}))
    assert.equal(row.payStatus,'unpaid')
    assert(!sent.some(([,data])=>data?.action==='simulate'))
    accept=true
    await mine.payment(tap({id,action:'pay'}))
    await inbox.load('poll')
    assert.deepEqual(sent.filter(([p])=>p==='/payments').slice(-3).map(([,data])=>data.action),['create','simulate','query'])
    assert.equal(row.payStatus,'paid')
    assert.match(inbox.data.rows[0].bill.label,/模拟.*已付款/)
    assert(!inbox.data.rows[0].bill.pay)
    assert(!sent.some(([p])=>p==='cashier'))
    assert(modal.some(m=>m.title.includes('12.09') && m.content.includes('不会扣款')))
    assert.deepEqual(errors,[])
  } finally { form.onHide(); mine.onHide(); inbox.onUnload() }
  console.log('PASS rules gate, 4 speeds, idempotent retry, reject, appeal, quote, demo payment and sync')
}

async function cashier() {
  reset(false)
  const {parseAmount,bill,payOrCheck} = mini('lib/payments')
  for(const [input,fen] of [['0',0],['0.01',1],['999999.99',99999999],['',null],['-0',null],['1e2',null]]) {
    assert.equal(parseAmount(input),fen)
  }
  const row = {status:'approved',source:'wechat',amountFen:350,refundedFen:0,payStatus:'unpaid',payMode:'wechat',
    id:'test',number:'DY-00000000',name:'小熊笔筒'}
  assert(!bill(row,true).pay)
  assert(!bill({...row,source:'web'},false).pay)
  assert(!bill({...row,payMode:'off'},false).pay)
  assert(!bill({...row,amountFen:0},false).pay)
  assert.match(bill({...row,payStatus:'partial_refund',refundedFen:100},true).refund,/已退 ¥1.00，实付 ¥2.50/)
  let status = 'unpaid', expired = true, queryFailure = false
  mock = (endpoint, data) => {
    if (endpoint === '/session') {
      assert.equal(data.code,'temporary-test-code')
      return {token:'mock',userId:'mock',mode:'wechat',isOwner:false}
    }
    if (expired) { expired = false; return {http:401,error:'expired'} }
    if (data.action === 'query' && queryFailure) return null
    return {
      ...row,payStatus:data.action === 'query' ? status : 'unpaid',
      payment:{ timeStamp:'1000000000', nonceStr:'test', package:'prepay_id=mock', signType:'RSA',paySign:'test' }
    }
  }
  const actions = () => sent.filter(([p])=>p!=='/session').map(([p,data])=>data?.action || p)
  await mini('lib/api').login()
  assert.match(await payOrCheck(row,false),/等待付款确认/)
  assert.deepEqual(actions(),['create','create','cashier','query'])
  assert.equal(loginCalls,2)
  for (const result of ['cancel','failed','success']) {
    sent.length=0
    cashierResult=result
    status = result === 'success' ? 'paid' : 'unpaid'
    const text = await payOrCheck(row,false)
    assert.match(text,result === 'cancel' ? /取消/ : result === 'success' ? /已付款/ : /未完成/)
    assert.deepEqual(actions(),['create','cashier','query'])
  }
  queryFailure=true
  await assert.rejects(()=>payOrCheck(row,false),/请勿重复支付/)
  console.log('PASS amount validation, disabled charges, refunds, login renewal and WeChat cashier callback mocks')
}

async function integration() {
  reset(true)
  const http = require('node:http')
  const { randomBytes, randomUUID } = require('node:crypto')
  const dir = path.join(__dirname, '../server')
  assert(fs.existsSync(path.join(dir,'.next/BUILD_ID')), '先在 server 目录运行 npm run build。')
  const work = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'dayin-mini-'))
  const password = randomBytes(24).toString('hex')
  Object.assign(process.env, {
    NODE_ENV:'production', NEXT_TELEMETRY_DISABLED:'1',
    DAYIN_DB_PATH:path.join(work,'test.sqlite'), DAYIN_ALLOW_DEV:'1', DAYIN_PAY_MODE:'demo',
    DAYIN_ADMIN_PASSWORD:password, DAYIN_DEV_OWNER_ID:'', WECHAT_OWNER_ID:'',
    LOYEE_PAY_URL:'', LOYEE_PAY_PROJECT_ID:'', LOYEE_PAY_MCH_ID:'', LOYEE_PAY_SECRET:'',
    WECHAT_APP_ID:'', WECHAT_APP_SECRET:''
  })
  const next = require('../server/node_modules/next')
  const serverApp = next({dev:false,dir,hostname:'127.0.0.1'})
  let server, mine, daily, linking
  try {
    await serverApp.prepare()
    server = http.createServer(serverApp.getRequestHandler())
    await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
    const apiBase = 'http://127.0.0.1:' + server.address().port + '/api'
    config.apiBase = apiBase
    wx.request = async o => {
      assert(o.url.startsWith(apiBase+'/'))
      try {
        const r = await fetch(o.url,{method:o.method,headers:o.header,body:o.data && JSON.stringify(o.data),redirect:'error'})
        o.success({statusCode:r.status,data:await r.json()})
      } catch { o.fail() }
    }
    const form = page('apply')
    await form.onShow()
    assert.equal(form.data.viewer,null)
    await form.signIn()
    assert.equal(form.data.viewer.local,true)
    assert.equal(form.data.growth.free,3)
    form.onHide()
    form.toggleAgreement()
    form.editName(input('圆形笔筒'));form.pickColor(tap({name:'白色'}))
    form.pickSpeed(tap({speed:166}))
    await form.submit()
    assert(!form.data.error,form.data.error)
    const auth = await fetch(apiBase+'/session',{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password})
    })
    assert(auth.ok)
    const cookie = auth.headers.get('set-cookie').split(';')[0]
    const owner = async (route,body) => {
      const r = await fetch(apiBase+route,{
        method:body?'POST':'GET', headers:{'Content-Type':'application/json',cookie},
        body:body && JSON.stringify(body)
      })
      const data = await r.json()
      assert(r.ok,data.error)
      return data
    }
    const first = (await owner('/requests?inbox=1')).rows[0]
    assert.equal(first.speed,166)
    assert.equal(first.source,'dev')
    assert.equal(first.payMode,'demo')
    const act = (revision,status,fields) => owner('/requests/actions',{
      actionId:randomUUID(),requestId:first.id,status,revision,...fields
    })
    await act(0,'rejected',{note:'请补充尺寸'})
    mine = page('mine')
    async function ready() {
      for (let i=0; i<250 && mine.loading; i++) await new Promise(resolve => setTimeout(resolve,30))
      assert(!mine.loading)
      assert(!mine.data.error,mine.data.error)
    }
    mine.onShow()
    await ready()
    assert(mine.data.rows[0].canAppeal)
    mine.open(tap({id:first.id,status:'appealed'}))
    mine.input(input('高度 12 厘米'))
    await mine.confirm()
    await ready()
    assert.equal(mine.data.rows[0].status,'appealed')
    await act(2,'approved',{note:'尺寸已确认',amountFen:1288})
    await mine.load('poll')
    assert(mine.data.rows[0].bill.pay)
    await mine.payment(tap({id:first.id,action:'pay'}))
    await ready()
    assert.equal(mine.data.rows[0].payStatus,'paid')
    const final = (await owner('/requests?inbox=1')).rows[0]
    assert.equal(final.payStatus,'paid')
    assert.equal(final.amountFen,1288)
    assert.equal(final.events.length,3)
    console.log('PASS Mini Program page JS, Next.js, temporary SQLite, independent owner, appeal, second review and demo payment')

    daily=page('growth')
    await daily.onShow()
    assert.equal(daily.data.calendar.length,12)
    assert.equal(daily.data.growth.free,2)
    await Promise.all([daily.claim(),daily.claim()])
    assert.equal(daily.data.bonus,4)
    assert.equal(daily.data.growth.balance,4)
    await daily.claim()
    assert.equal(daily.data.growth.days,1)
    daily.onHide()
    const saved=mine.data.viewer.userId
    await mine.signOut()
    assert.equal(mine.data.signedOut,true)
    assert.equal(mine.data.rows.length,0)
    await mine.load('show')
    assert.equal(mine.data.viewer,null)
    await assert.rejects(()=>mini('lib/api').request('/requests'),/登录/)
    await mine.signIn()
    assert.equal(mine.data.viewer.userId,saved)
    assert.equal(mine.data.growth.balance,4)
    assert.equal(mine.data.rows[0].payStatus,'paid')

    linking=page('connect')
    await linking.onShow()
    await linking.start()
    assert.match(linking.data.code,/^[0-9]{8}$/)
    const reg=await fetch(apiBase+'/account',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({action:'register',username:'关联测试',password:randomBytes(20).toString('hex')})})
    assert(reg.ok)
    const web={'Content-Type':'application/json',cookie:reg.headers.get('set-cookie').split(';')[0],'X-Dayin-Account':(await reg.json()).userId}
    const sent=await fetch(apiBase+'/link',{method:'POST',headers:web,body:JSON.stringify({action:'connect',code:linking.data.code})})
    assert(sent.ok)
    await linking.update()
    assert.equal(linking.data.pending.username,'关联测试')
    await linking.confirm()
    assert.equal(linking.data.linked,'dev')
    const webStats=async()=> (await fetch(apiBase+'/growth',{headers:web})).json()
    assert.equal((await webStats()).balance,4)
    assert.equal((await webStats()).free,2)
    linking.onHide()
    await form.onShow()
    form.onHide()
    for (const name of ['彩色花盆','圆角笔筒']){
      form.toggleAgreement()
      form.editName(input(name));form.pickColor(tap({name:'白色'}))
      await form.submit()
      assert.equal(form.data.error,'')
    }
    assert.equal(form.data.growth.free,0)
    form.toggleAgreement()
    form.editName(input('积木收纳盒'));form.pickColor(tap({name:'白色'}))
    let url=''
    wx.navigateTo=opts=>{url=opts.url}
    await form.submit()
    assert.match(form.data.error,/还差 1 点/)
    assert.equal(url,'/pages/growth/index')
    const {DatabaseSync}=require('node:sqlite')
    const sql=new DatabaseSync(process.env.DAYIN_DB_PATH)
    sql.prepare("UPDATE daily_checkins SET day='2020-01-01',created_at=?").run(Date.UTC(2020,0,1))
    sql.close()
    await daily.onShow()
    await daily.claim()
    assert.equal(daily.data.growth.balance,9)
    daily.onHide()
    accept=false
    await form.submit()
    assert.match(modal.at(-1).title,/5 点/)
    assert.equal((await webStats()).balance,9)
    assert.equal(form.data.name,'积木收纳盒')
    accept=true
    await form.submit()
    assert.equal((await webStats()).balance,4)
    assert.equal(form.data.growth.total,4)
    assert.equal(form.data.name,'')
    await linking.update('unlink')
    assert.equal((await webStats()).total,0)
    assert.equal((await webStats()).balance,0)
    console.log('PASS explicit mini login, logout, linking, check-in, insufficient balance, cancel and spend five')
  } finally {
    daily?.onHide()
    linking?.onHide()
    mine?.onHide()
    if (server) {
      server.closeAllConnections()
      await new Promise(resolve => server.close(resolve))
    }
    await serverApp.close()
    fs.rmSync(work,{recursive:true,force:true})
  }
}

async function main() {
  basics()
  await workflow()
  await cashier()
  if (process.argv.includes("--integration")) await integration()
}
main().catch(error => {console.error(error);process.exitCode=1})
