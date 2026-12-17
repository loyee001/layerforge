'use strict';
// 仅用于 Node 业务后端。小程序前端只应收到 wx.requestPayment 的参数。
const { createHmac, randomBytes, timingSafeEqual } = require('node:crypto');

class LoyeePayError extends Error {
  constructor(code, message, status = 502) {
    super(message);
    this.name = 'LoyeePayError';
    this.code = code;
    this.status = status;
  }
}

function authError() {
  throw new LoyeePayError('INVALID_SIGNATURE', '支付服务签名或时间戳无效', 401);
}

function digest({ projectId, secret, path, rawBody, timestamp, nonce }) {
  if (
    typeof secret !== 'string' ||
    !secret ||
    typeof projectId !== 'string' ||
    !/^[a-zA-Z0-9_.:-]{1,64}$/.test(projectId) ||
    typeof path !== 'string' ||
    !/^\/[^\s?#]*$/.test(path) ||
    !/^\d{10}$/.test(timestamp) ||
    typeof nonce !== 'string' ||
    !/^[a-zA-Z0-9_-]{16,64}$/.test(nonce) ||
    !(typeof rawBody === 'string' || Buffer.isBuffer(rawBody))
  )
    authError();
  return createHmac('sha256', secret)
    .update([projectId, timestamp, nonce, 'POST', path, ''].join('\n'))
    .update(rawBody)
    .update('\n')
    .digest();
}

function signHeaders({
  projectId,
  secret,
  path,
  rawBody,
  timestamp = Math.floor(Date.now() / 1000),
  nonce = randomBytes(16).toString('hex'),
}) {
  const signature = digest({ projectId, secret, path, rawBody, timestamp, nonce });
  return {
    'x-project-id': projectId,
    'x-timestamp': String(timestamp),
    'x-nonce': nonce,
    'x-signature': signature.toString('hex'),
  };
}

// headers 可传入 Node IncomingMessage.headers 或 Web Headers。业务层另按事件 id 持久去重。
function verifyHeaders({ projectId, secret, path, rawBody, headers }) {
  const read = (name) => {
    if (typeof headers?.get === 'function') return headers.get(name);
    const keys = Object.keys(headers || {}).filter((k) => k.toLowerCase() === name);
    return keys.length === 1 ? headers[keys[0]] : undefined;
  };
  const timestamp = read('x-timestamp'),
    nonce = read('x-nonce'),
    signature = read('x-signature');
  if (
    read('x-project-id') !== projectId ||
    typeof timestamp !== 'string' ||
    Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp)) > 300 ||
    typeof signature !== 'string' ||
    !/^[a-fA-F0-9]{64}$/.test(signature)
  )
    authError();
  const expected = digest({ projectId, secret, path, rawBody, timestamp, nonce });
  if (!timingSafeEqual(expected, Buffer.from(signature, 'hex'))) authError();
  return true;
}

function createClient({ baseUrl, projectId, secret, fetchImpl = fetch, timeoutMs = 15000 }) {
  const url = new URL(baseUrl);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== '/' ||
    !(url.protocol === 'https:' || (local && url.protocol === 'http:'))
  ) {
    throw new TypeError('支付服务地址须为 HTTPS 根地址，仅本机调试可使用 HTTP');
  }
  if (!projectId || typeof secret !== 'string' || !secret) throw new TypeError('缺少项目凭证');
  async function post(path, data) {
    const rawBody = JSON.stringify(data);
    const headers = signHeaders({ projectId, secret, path, rawBody });
    let res, body;
    try {
      res = await fetchImpl(url.origin + path, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: rawBody,
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      });
      body = await res.json();
    } catch {
      // 收款和退款请求超时后不得自动换号重试。
      throw new LoyeePayError('UPSTREAM_UNCERTAIN', '支付服务响应异常，请用原单号查单确认');
    }
    if (!res.ok) {
      throw new LoyeePayError(
        body?.error?.code || 'UPSTREAM_ERROR',
        body?.error?.message || '支付服务请求失败',
        res.status,
      );
    }
    if (!body?.data || typeof body.data !== 'object') {
      throw new LoyeePayError('INVALID_RESPONSE', '支付服务未返回有效数据');
    }
    return body.data;
  }
  function notification(headers, rawBody, path) {
    verifyHeaders({ projectId, secret, path, rawBody, headers });
    let event;
    try {
      event = JSON.parse(rawBody.toString());
    } catch {
      throw new LoyeePayError('MALFORMED_EVENT', '通知正文无效', 400);
    }
    if (
      event?.projectId !== projectId ||
      event.order?.projectId !== projectId ||
      typeof event.id !== 'string' ||
      !event.id ||
      event.id.length > 160 ||
      typeof event.type !== 'string' ||
      (event.refund && event.refund.projectId !== projectId)
    ) {
      throw new LoyeePayError('INVALID_EVENT', '通知项目或事件编号无效', 400);
    }
    return event;
  }
  return Object.freeze({
    createPayment: (data) => post('/api/pay/create', data),
    queryPayment: (orderId) => post('/api/pay/query', { orderId }),
    closePayment: (orderId) => post('/api/pay/close', { orderId }),
    createRefund: (data) => post('/api/refund/create', data),
    queryRefund: (refundId) => post('/api/refund/query', { refundId }),
    notification,
  });
}

module.exports = { signHeaders, verifyHeaders, createClient, LoyeePayError };
