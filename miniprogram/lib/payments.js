const { request } = require('./api')
const { devSession } = require('../config')

const statusLabels = {
  unpaid:'待付款', paid:'已付款', closed:'订单已关闭', refunded:'已退款', partial_refund:'部分退款'
}
function yuan(fen) {
  return Math.floor(fen / 100) + '.' + String(fen % 100).padStart(2, '0')
}

// Parse a decimal string once, without rounding floats or treating an empty input as free.
function parseAmount(value) {
  const text = String(value).trim()
  if (!/^(0|[1-9]\d{0,5})(\.\d{1,2})?$/.test(text)) return null
  const parts = text.split('.')
  return Number(parts[0]) * 100 + Number(((parts[1] || '') + '00').slice(0,2))
}

function refund(row) {
  if (!['refunded', 'partial_refund'].includes(row.payStatus)) return ''
  const value = row.refundedFen
  if (!Number.isSafeInteger(value) || value <= 0 || value > row.amountFen) return ''
  return '已退 ¥' + yuan(value) + '，实付 ¥' + yuan(row.amountFen - value)
}

function bill(row, inbox) {
  const { source, amountFen, payStatus, payMode } = row
  if (row.status !== 'approved') return null
  if (source === 'mini') return {label:'已登记，打印费用另行沟通'}
  if (source === 'web') return {label:'网页登记，费用另行沟通'}
  if (amountFen === 0) return {label:'免费，无需付款'}
  if (!Number.isSafeInteger(amountFen) || amountFen < 0) return {label:'金额待确认'}
  const simulated = payMode === 'demo'
  const available = (source === 'dev' && simulated && devSession) ||
    (source === 'wechat' && payMode === 'wechat' && !devSession)
  const pay = !inbox && available && payStatus === 'unpaid'
  const query = !inbox && available && ['unpaid','paid','partial_refund'].includes(payStatus)
  const amount = '¥' + yuan(amountFen)
  const label = (simulated ? '模拟 · ' : '') + (statusLabels[payStatus] || '待确认')
  const tip = payStatus === 'unpaid' && (payMode === 'off' || (!inbox && !available))
    ? '在线收款未开通，请联系工坊负责人。'
    : simulated ? '仅模拟流程，不会扣款。' : ''
  return { label, amount, pay, query, tip, refund:refund(row), button:simulated ? '模拟支付' : '微信支付' }
}

function call(requestId, action) {
  return request('/payments', { requestId, action })
}

function confirmPayment(row, demo) {
  return new Promise(resolve => {
    const name = row.name + ' · ' + row.number
    wx.showModal({
      title:(demo ? '模拟支付' : '微信支付') + ' ¥' + yuan(row.amountFen),
      content:name + '\n' + (demo ? '仅供本地调试，不会扣款。' : '请核对作品和金额，在微信收银台确认后扣款。'),
      confirmText:demo ? '确认模拟' : '去支付',
      confirmColor:'#007f6b', cancelText:'取消',
      success:res => resolve(res.confirm), fail:() => resolve(false)
    })
  })
}

function cashier(payment) {
  const {timeStamp, nonceStr, package:order, paySign, signType} = payment || {}
  if (!timeStamp || !nonceStr || !order || !paySign || signType !== 'RSA') {
    throw new Error('支付参数不完整，请稍后查询付款状态。')
  }
  return new Promise(resolve => {
    wx.requestPayment({
      timeStamp, nonceStr, package:order, paySign, signType,
      success:() => resolve('sent'),
      fail:err => resolve(/cancel/i.test(err.errMsg || '') ? 'cancel' : 'failed')
    })
  })
}

async function payOrCheck(row, checkOnly) {
  const access = bill(row, false)
  if (!access || !(checkOnly ? access.query : access.pay)) throw new Error('该申请目前无法付款或查单。')
  const demo = row.payMode === 'demo'
  const prefix = demo ? '模拟支付 · ' : ''
  let attempted = ''
  if (!checkOnly) {
    const created = await call(row.id, 'create')
    if (created.amountFen !== row.amountFen || created.payMode !== row.payMode) {
      throw new Error('付款信息已更新，请核对金额后再操作。')
    }
    if (created.payStatus === 'unpaid') {
      if (!await confirmPayment(row, demo)) return '已取消，本次没有发起付款。'
      try {
        if (demo) {
          await call(row.id,'simulate')
          attempted = 'sent'
        } else {
          attempted = await cashier(created.payment)
        }
      } catch (error) {
        attempted = 'failed'
      }
    }
  }

  // Never infer payment status from a client callback. Check even after cancellation.
  let result
  try {
    result = await call(row.id, 'query')
  } catch (error) {
    throw new Error('暂时无法核实付款结果，请稍后点「查询结果」，请勿重复支付。')
  }
  if (result.amountFen !== row.amountFen || result.payMode !== row.payMode) {
    throw new Error('付款信息有变化，请核对最新记录。')
  }
  if (result.payStatus === 'unpaid') {
    if (attempted === 'sent') return '正在等待付款确认，请稍后查询结果，请勿重复支付。'
    if (attempted === 'cancel') return '已取消付款，申请仍为待付款。'
    if (attempted === 'failed') return '付款未完成，请核对付款记录。'
  }
  if (refund(result)) return prefix + refund(result)
  return prefix + (statusLabels[result.payStatus] || '付款状态待确认') + ' · ¥' + yuan(result.amountFen)
}

module.exports = { bill, parseAmount, payOrCheck }
