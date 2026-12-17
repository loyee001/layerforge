const { apiBase, devSession } = require('../config')
let current = null
let signingIn = null
const remember = devSession ? 'dayin.dev.signed.v1' : 'dayin.wechat.signed.v1'
let generation = 0
function savedUser() {
  try { return wx.getStorageSync(remember) || '' } catch { return '' }
}
function required(message='请先登录工坊。') {
  const error = new Error(message)
  error.status = 401
  return error
}

// Idempotency keys, not authentication credentials.
function uuid() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, letter => {
    const n = Math.floor(Math.random() * 16)
    return (letter === 'x' ? n : (n & 3) | 8).toString(16)
  })
}

function postCode() {
  if (devSession) {
    const platform = wx.getDeviceInfo ? wx.getDeviceInfo().platform : wx.getSystemInfoSync().platform
    if (platform !== 'devtools' || !/^http:\/\/(localhost|127\.0\.0\.1):\d+\/api$/.test(apiBase)) {
      throw new Error('此版本仅供开发者工具本地调试。真机需关闭模拟登录并配置 HTTPS 后台。')
    }
    const key = 'dayin.simulator.v1'
    let devId = wx.getStorageSync(key)
    if (!devId) {
      devId = uuid()
      wx.setStorageSync(key, devId)
    }
    return { devId }
  }
  if (!/^https:\/\//.test(apiBase)) throw new Error('微信登录需要 HTTPS 后台。')
  return new Promise((resolve, reject) => {
    const failed = () => reject(new Error('微信登录失败，请稍后重试。'))
    wx.login({ timeout:10000, success:result => result.code ? resolve({ code:result.code }) : failed(), fail:failed })
  })
}

function send(path, data, token, method) {
  return new Promise((resolve, reject) => {
    const header = { 'Content-Type':'application/json' }
    if (token) header.Authorization = 'Bearer ' + token
    wx.request({
      url:apiBase + path, method:method || (data ? 'POST' : 'GET'), ...(data ? {data} : {}), header, timeout:12000,
      success(res) {
        const body = res.data
        if (res.statusCode >= 200 && res.statusCode < 300 && body && typeof body === 'object') {
          resolve(body)
        } else {
          const error = new Error((body && body.error) || '工坊暂时没有响应，请稍后重试。')
          error.status = res.statusCode
          reject(error)
        }
      },
      fail() {
        reject(new Error(devSession ? '连不上本地工坊，请确认后台已经启动。' : '网络连接失败，请检查网络后重试。'))
      }
    })
  })
}

async function signIn(epoch, expected) {
  const result = await send('/session', await postCode())
  if (!result.token || !result.userId || result.mode !== (devSession ? 'dev':'wechat')) {
    throw new Error('暂时无法登录工坊，请稍后重试。')
  }
  if (epoch !== generation || (expected && expected !== result.userId)) {
    if (epoch === generation) forget()
    throw required('微信账号已切换，请确认后重新登录。')
  }
  // Only remember login intent and the public workshop ID. Tokens stay in memory.
  try { wx.setStorageSync(remember,result.userId) } catch {}
  current = result
  return result
}

async function session(explicit=false, expected=savedUser()) {
  if (current) return current
  if (!explicit && !expected && !signingIn) throw required()
  if (!signingIn) signingIn = signIn(generation,explicit?'':expected)
  const attempt = signingIn
  try {
    return await attempt
  } finally {
    if (signingIn === attempt) signingIn = null
  }
}

async function request(path, data) {
  const original = await session()
  const epoch = generation
  try {
    const result = await send(path, data, original.token)
    if (epoch !== generation) throw required()
    return result
  } catch (error) {
    if (error.status !== 401 || epoch !== generation) throw error
    if (current === original) current = null
    const renewed = await session(false,original.userId)
    if (renewed.userId !== original.userId || epoch!==generation) throw required()
    const result = await send(path, data, renewed.token)
    if (epoch!==generation) throw required()
    return result
  }
}

function getViewer() {
  if (!current) return null
  return { userId:current.userId, isOwner:current.isOwner === true, local:current.mode === 'dev' }
}

// Refresh role assignments when the tab is revisited or pulled down.
async function refreshViewer() {
  if (!current) await session()
  else {
    const info = await request('/session')
    if (current && info.userId === current.userId) current.isOwner = info.isOwner
  }
  return getViewer()
}

function forget() {
  generation++
  current = null
  signingIn = null
  try { wx.setStorageSync(remember,'') } catch {}
}
async function login() {
  await session(true)
  return getViewer()
}
async function restore() {
  if (!current && !savedUser()) return null
  await session()
  return getViewer()
}
async function logout() {
  const token = current && current.token
  if (token) {
    try { await send('/session',null,token,'DELETE') }
    catch (error) { if (error.status !== 401) throw error }
  }
  forget()
  const state = getApp().globalData
  Object.assign(state,{agreed:false, receipt:'', previewColor:'', resetDraft:true})
}

module.exports = require("../config").workshop ? require("./workshop")(uuid) : { uuid, request, getViewer, refreshViewer, login, restore, logout }
