const { apiBase, smsPreview } = require('../config')

// Account credentials only cross the configured HTTPS endpoint or the local
// developer-tools loopback. Never put a token in URLs, page data or storage.
module.exports = function workshop(uuid) {
  let active = null
  let generation = 0
  const expired = () => Object.assign(new Error('登录已失效，请重新登录。'), { status:401 })
  function send(path, data, session) {
    return new Promise((resolve, reject) => {
      const local = /^http:\/\/(127\.0\.0\.1|localhost):\d+\/api(?:\/mini)?$/.test(apiBase)
      if (local) {
        const device = wx.getDeviceInfo ? wx.getDeviceInfo() : wx.getSystemInfoSync()
        if (device.platform !== 'devtools') return reject(new Error('请在真机版中配置安全的工坊后台。'))
      } else if (!/^https:\/\/[a-z0-9.-]+\/api(?:\/mini)?$/i.test(apiBase)) {
        return reject(new Error('请检查工坊的 HTTPS 后台配置。'))
      }
      const header = { 'Content-Type':'application/json', 'X-LayerForge-Client':'miniprogram' }
      if (session) {
        header['X-Dayin-Account'] = session.userId
        header['X-LayerForge-Session'] = session.token
      }
      wx.request({
        url:apiBase+(session && session.smsPreview ? '/phone':'')+path, header, timeout:16000, method:data?'POST':'GET', ...(data ? {data} : {}),
        success(res) {
          const body=res.data
          if (res.statusCode>=200 && res.statusCode<300 && body && typeof body==='object') return resolve(body)
          if (res.statusCode===401 && session) return reject(expired())
          const reason=body && typeof body.error==='string' ? body.error : '工坊暂时没有响应，请稍后再试。'
          reject(Object.assign(new Error(reason),{status:res.statusCode}))
        },
        fail:()=>reject(new Error(local?'连不上本机后台，请先启动 LayerForge。':'网络连接失败，请检查网络后重试。'))
      })
    })
  }
  function getViewer() {
    if (!active) return null
    const {userId,username,role,hasRecovery,isOwner}=active
    return {userId,username,role,hasRecovery,isOwner:role==='admin' && isOwner===true,local:!!active.smsPreview,
      ...(active.smsPreview ? {smsPreview:true} : {})}
  }
  function clear() {
    generation++
    active=null
    Object.assign(getApp().globalData,{agreed:false,receipt:'',previewColor:'',resetDraft:true})
  }
  function install(result) {
    if (!result.userId || !result.username || !result.token || !['admin','child','member'].includes(result.role))
      throw new Error('工坊登录信息无效，请重试。')
    generation++
    active=result
    return getViewer()
  }
  async function login(input) {
    if (!input || !['login','register','reset'].includes(input.action)) throw new Error('请输入账号和密码。')
    const epoch=generation
    const result=await send('/account',input)
    if (epoch!==generation) throw expired()
    return install(result)
  }
  function supportsPhone() {
    if (!smsPreview || !/^http:\/\/127\.0\.0\.1:\d+\/api\/mini$/.test(apiBase)) return false
    const info=wx.getDeviceInfo ? wx.getDeviceInfo() : wx.getSystemInfoSync()
    return info.platform==='devtools'
  }
  async function phone(input,stillActive) {
    if (!supportsPhone() || active) throw new Error('请先退出账号，并在微信开发者工具中体验。')
    const epoch=generation
    const result=await send('/phone',input)
    if (epoch!==generation || !stillActive()) throw expired()
    if (input.action!=='verify') return result
    if (!result.smsPreview || result.role!=='member' || result.isOwner) throw new Error('登录信息无效，请重试。')
    return install(result)
  }
  async function request(path,data) {
    if (!active) throw expired()
    const epoch=generation
    try {
      const result=await send(path,data,active)
      if (epoch!==generation) throw expired()
      return result
    } catch(error) {
      if (error.status===401 && epoch===generation) clear()
      throw error
    }
  }
  async function refreshViewer() {
    const info=await request('/account')
    if(!active || info.userId!==active.userId) { clear(); throw expired() }
    Object.assign(active,info)
    return getViewer()
  }
  async function changePassword(current,password) {
    const info=await request('/account',{action:'password',current,password})
    if(!active || info.userId!==active.userId) { clear(); throw expired() }
    return install(info)
  }
  async function recovery(current) {
    const result=await request('/account',{action:'recovery',current})
    if(active) active.hasRecovery=true
    return result.recovery
  }
  async function logout() {
    const session=active
    clear()
    if (session) {
      try { await send('/account',{action:'logout'},session) }
      catch(error) { if (error.status!==401) throw new Error('已退出本机。网络异常，请在其他设备上修改密码以退出所有登录。') }
    }
  }
  return { uuid,request,getViewer,refreshViewer,login,restore:async()=>getViewer(),logout,changePassword,recovery,supportsPhone,phone }
}
