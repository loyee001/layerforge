import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { allowDev, payerOpenId, type Identity } from "./auth";
import { transaction } from "./db";
import { HttpError } from "./http";
import { createClient, LoyeePayError } from "./payment-sdk.cjs";

const notifyPath = "/api/loyee-pay/notify";
const digest = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
type Mode = "demo" | "wechat";
type Action = "create" | "query" | "simulate";
type Status = "unpaid" | "paid" | "closed" | "partial_refund" | "refunded";
type Order = {
  request_id:string; user_id:string; order_id:string; mode:Mode; amount_fen:number; status:Status;
  provider_key:string|null; provider_order_id:string|null; transaction_id:string|null; refunded_fen:number;
};
type Provider = {
  mode:Mode; key:string; origin:string; projectId:string; mchid:string; appid:string;
  client:ReturnType<typeof createClient> | null;
};
type Fields = Record<string,unknown>;

function conflict(ok: unknown): asserts ok {
  if (!ok) throw new HttpError(409, "支付信息与原订单不符，请联系工坊负责人核查。");
}
function fields(data: unknown): asserts data is Fields {
  conflict(data && typeof data === "object" && !Array.isArray(data));
}
function code(data: unknown): data is string {
  return typeof data === "string" && /^[a-zA-Z0-9_.:-]{1,128}$/.test(data);
}

// No runtime fallback from WeChat to demo, or from Loyee Pay to a local receipt.
// The only standalone demo configuration has no payment-center variables at all.
function provider(): Provider | null {
  const env = process.env;
  const mode = env.DAYIN_PAY_MODE;
  if (mode !== "wechat" && mode !== "demo") return null;
  const baseUrl = env.LOYEE_PAY_URL?.trim() ?? "";
  const projectId = env.LOYEE_PAY_PROJECT_ID?.trim() ?? "";
  const secret = env.LOYEE_PAY_SECRET?.trim() ?? "";
  const mchid = env.LOYEE_PAY_MCH_ID?.trim() ?? "";
  const appid = env.WECHAT_APP_ID?.trim() ?? "";
  if (mode === "demo") {
    if (env.DAYIN_ALLOW_DEV !== "1") return null;
    if (!baseUrl && !projectId && !secret && !mchid) {
      return { mode, key:"local-demo", origin:"", projectId:"", mchid:"", appid:"", client:null };
    }
    if (!/^http:\/\/127\.0\.0\.1:\d{4,5}\/?$/.test(baseUrl) ||
        mchid !== "DEMO_MERCHANT" || !/^[\w-]{2,32}$/.test(appid)) return null;
  } else if (!baseUrl.startsWith("https://") || !/^wx[0-9a-f]{16}$/i.test(appid) ||
             !/^\d{6,32}$/.test(mchid) || !env.WECHAT_APP_SECRET?.trim() ||
             (env.DAYIN_OPENID_KEY?.trim() && env.DAYIN_OPENID_KEY.trim().length < 32)) return null;
  if (!/^[a-z][a-z0-9_-]{1,31}$/.test(projectId) || secret.length < 32) return null;
  try {
    const client = createClient({ baseUrl, secret, projectId });
    const origin = new URL(baseUrl).origin;
    const key = digest(JSON.stringify([mode, origin, projectId, mchid, appid]));
    return { mode, key, origin, projectId, mchid, appid, client };
  } catch {
    return null;
  }
}

export function availablePayMode(source:"wechat"|"dev"|"web"|"mini"): Mode | "off" {
  if(source==="mini") return "off";
  const mode = provider()?.mode;
  return (mode === "wechat" && source === "wechat") || (mode === "demo" && source === "dev") ? mode : "off";
}

function configured(request: Request) {
  const config = provider();
  if (!config) throw new HttpError(503, "工坊暂未开通收款，请联系负责人。");
  if (config.mode === "demo" && !allowDev(request)) throw new HttpError(403, "模拟付款仅限本机测试。");
  return config;
}

function findOrder(db:DatabaseSync, config:Provider, requestId:string, userId?:string): Order {
  const row = db.prepare(`SELECT p.*, r.user_id FROM payment_orders p
    JOIN print_requests r ON r.id = p.request_id JOIN users u ON u.id = r.user_id
    WHERE r.id = ? AND u.mode = ? AND p.amount_fen > 0 AND
      (SELECT status FROM review_events WHERE request_id = r.id ORDER BY revision DESC LIMIT 1) = 'approved'`)
    .get(requestId, config.mode === "wechat" ? "wechat" : "dev") as Order | undefined;
  if (!row || (userId && row.user_id !== userId)) {
    throw new HttpError(404, "没有找到可付款的申请。");
  }
  conflict(row.mode === config.mode && (!row.provider_key || row.provider_key === config.key));
  return row;
}

function summary(row: Order) {
  return { payStatus:row.status, payMode:row.mode, amountFen:row.amount_fen, refundedFen:row.refunded_fen };
}

function matchAccount(config:Provider, data:Fields, row:Order) {
  conflict(row.provider_key === config.key && config.projectId === data.projectId &&
    data.orderId === row.order_id && config.appid === data.appid && config.mode === data.mode &&
    config.mchid === data.mchid && code(data.outTradeNo) &&
    (!row.provider_order_id || row.provider_order_id === data.outTradeNo));
}

// Process signed notifications and authenticated query responses through one
// write path. A delayed response must never undo a payment or subsequent refund.
function apply(db:DatabaseSync, config:Provider, row:Order, remote:unknown) {
  fields(remote);
  matchAccount(config, remote, row);
  const { status, transactionId, outTradeNo, refundedAmount } = remote;
  conflict(remote.amount === row.amount_fen && remote.openid === payerOpenId(row.user_id) &&
    code(outTradeNo) && typeof refundedAmount === "number" && Number.isSafeInteger(refundedAmount) &&
    refundedAmount >= 0 && refundedAmount <= row.amount_fen);
  let next: Status;
  if (status === "PAID") {
    conflict(code(transactionId) && (!row.transaction_id || row.transaction_id === transactionId) && row.status !== "closed");
    next = refundedAmount === row.amount_fen ? "refunded" : refundedAmount > 0 ? "partial_refund" : "paid";
    if (refundedAmount < row.refunded_fen) return row;
  } else {
    conflict(!transactionId && refundedAmount === 0);
    if (status === "CLOSED") {
      conflict(!row.transaction_id);
      next = "closed";
    } else {
      conflict(status === "PENDING" || status === "CREATING");
      if (row.status !== "unpaid") return row;
      next = "unpaid";
    }
  }
  // A provider transaction must belong to one order in this database.
  if (transactionId) {
    conflict(!db.prepare("SELECT 1 FROM payment_orders WHERE transaction_id = ? AND request_id != ?")
      .get(String(transactionId), row.request_id));
  }
  db.prepare(`UPDATE payment_orders SET provider_order_id=?, transaction_id=?, status=?,
    refunded_fen=?, updated_at=? WHERE request_id=?`)
    .run(outTradeNo, typeof transactionId === "string" ? transactionId : null, next,
      refundedAmount, new Date().toISOString(), row.request_id);
  return { ...row, status:next, refunded_fen:refundedAmount };
}

function cashier(value:unknown) {
  fields(value);
  const { timeStamp, nonceStr, package:pkg, signType, paySign } = value;
  conflict(typeof timeStamp === "string" && /^\d{10}$/.test(timeStamp) && code(nonceStr) &&
    typeof pkg === "string" && /^prepay_id=[^\s]{1,256}$/.test(pkg) && signType === "RSA" &&
    typeof paySign === "string" && /^[a-zA-Z0-9+/]+=*$/.test(paySign));
  return { timeStamp, nonceStr, package:pkg, signType, paySign };
}

async function simulate(config:Provider, row:Order) {
  conflict(config.mode === "demo" && config.client && row.provider_order_id);
  const result = await fetch(config.origin + "/api/admin/demo", {
    method:"POST", redirect:"error", cache:"no-store", signal:AbortSignal.timeout(5000),
    headers:{ "Content-Type":"application/json" },
    body:JSON.stringify({ projectId:config.projectId, orderId:row.order_id, action:"pay" }),
  });
  if (!result.ok) throw new HttpError(502, "模拟付款结果未知，请刷新后查单。");
  return (await result.json()).data;
}

export async function checkout(request:Request, identity:Identity, requestId:string, action:Action) {
  const config = configured(request);
  if (config.mode === "demo" ? identity.mode !== "dev" : identity.mode !== "wechat" || action === "simulate") {
    throw new HttpError(403, "当前账号不能使用这个支付方式。");
  }
  // Lock the merchant and the provider before contacting the center. Lost
  // responses always retry the same immutable order with the same recipient.
  const row = transaction("write", db => {
    const item = findOrder(db, config, requestId, identity.userId);
    if (action === "simulate" && !item.provider_order_id) throw new HttpError(409, "请先发起模拟付款。");
    if (action === "create" && !item.provider_key) {
      const localNo = config.client ? null : "DEMO_" + item.order_id;
      db.prepare("UPDATE payment_orders SET provider_key=?, provider_order_id=?, updated_at=? WHERE request_id=?")
        .run(config.key, localNo, new Date().toISOString(), requestId);
    }
    if (!config.client && action === "simulate" && item.status === "unpaid") {
      // Only a dev user on loopback with the standalone demo enabled can reach this branch.
      conflict(config.mode === "demo" && item.provider_key === "local-demo");
      db.prepare("UPDATE payment_orders SET transaction_id=?, status='paid', updated_at=? WHERE request_id=?")
        .run("SIM_" + item.order_id, new Date().toISOString(), requestId);
    }
    return findOrder(db, config, requestId, identity.userId);
  });

  if (!config.client || !row.provider_key || (action !== "query" && row.status !== "unpaid")) return summary(row);
  let remote:unknown, params:unknown;
  try {
    if (action === "create") {
      const result = await config.client.createPayment({
        orderId:row.order_id, amount:row.amount_fen, openid:payerOpenId(row.user_id),
        description:"造物工坊 3D打印 " + requestId.slice(0,8).toUpperCase(),
      });
      remote = result.order;
      params = result.payment;
    } else {
      remote = action === "simulate" ? await simulate(config, row) : await config.client.queryPayment(row.order_id);
    }
  } catch (error) {
    if (error instanceof HttpError) throw error;
    // Never infer failure or settle an order just from the cashier UI.
    throw new HttpError(502, "尚未确认收款结果，请稍后查询原申请，勿重复提交。");
  }

  const latest = transaction("write", db => apply(db, config, findOrder(db, config, requestId, identity.userId), remote));
  if (action === "create" && config.mode === "wechat" && latest.status === "unpaid") {
    fields(remote);
    if (remote.status !== "PENDING") throw new HttpError(409, "支付订单准备中，请稍后重试。");
    return { ...summary(latest), payment:cashier(params) };
  }
  return summary(latest);
}

function validateEvent(config:Provider, row:Order, event:Fields) {
  const { order, refund, type } = event;
  fields(order);
  if (type === "payment.success" || type === "payment.closed") {
    conflict(!refund && order.status === (type === "payment.success" ? "PAID" : "CLOSED"));
    return;
  }
  fields(refund);
  matchAccount(config, refund, row);
  conflict((type === "refund.success" || type === "refund.closed" || type === "refund.abnormal") &&
    order.status === "PAID" && refund.status === type.slice(7).toUpperCase() &&
    refund.outTradeNo === order.outTradeNo && code(refund.refundId) && code(refund.outRefundNo) &&
    code(refund.wechatRefundId) && typeof refund.amount === "number" && Number.isSafeInteger(refund.amount) &&
    refund.amount > 0 && refund.amount <= row.amount_fen);
  if (type === "refund.success") conflict(typeof order.refundedAmount === "number" && order.refundedAmount >= refund.amount);
}

export function receivePayment(request:Request, raw:Buffer) {
  const config = configured(request);
  if (!config.client) throw new HttpError(403, "本地独立演示不接收支付通知。");
  const url = new URL(request.url);
  if (url.pathname !== notifyPath || url.search) throw new HttpError(400, "通知路径无效。");
  let event:Fields;
  try {
    event = config.client.notification(request.headers, raw, notifyPath);
  } catch (error) {
    throw new HttpError(error instanceof LoyeePayError && error.status === 401 ? 401 : 400, "支付通知无效。");
  }
  const { order, id } = event;
  fields(order);
  const { orderId } = order;
  conflict(code(orderId) && typeof id === "string");
  const hash = digest(raw);
  transaction("write", db => {
    const ref = db.prepare("SELECT request_id FROM payment_orders WHERE order_id=?").get(orderId);
    if (!ref) throw new HttpError(404, "没有找到对应的支付订单。");
    const row = findOrder(db, config, String(ref.request_id));
    const prior = db.prepare("SELECT request_id,body_hash FROM payment_events WHERE event_id=?").get(id);
    if (prior) {
      conflict(prior.request_id === row.request_id && prior.body_hash === hash);
      return;
    }
    validateEvent(config, row, event);
    apply(db, config, row, order);
    db.prepare("INSERT INTO payment_events (event_id, request_id, body_hash, received_at) VALUES (?,?,?,?)")
      .run(id, row.request_id, hash, new Date().toISOString());
  });
}
