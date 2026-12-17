// npm run build && node tests/payments.mjs
// All databases, credentials and callbacks are disposable. Only loopback HTTP
// is permitted. To relocate the Loyee Pay source set LOYEE_PAY_SOURCE_DIR.
import assert from "node:assert/strict";
import { randomUUID, randomBytes } from "node:crypto";
import { EventEmitter, once } from "node:events";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import https from "node:https";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Readable } from "node:stream";
import { fileURLToPath, pathToFileURL } from "node:url";
import sdk from "../lib/payment-sdk.cjs";

const root = fileURLToPath(new URL("..",import.meta.url));
const centerDir = process.env.LOYEE_PAY_SOURCE_DIR || resolve(root, "../../../loyee-pay");
const src = file => pathToFileURL(join(centerDir,"src",file));
if (!existsSync(join(root,".next/BUILD_ID"))) throw new Error("请先在 server 目录运行 npm run build。");
const dir = mkdtempSync(join(tmpdir(), "dayin-pay-"));
const password = randomBytes(24).toString("hex");
const database = join(dir,"app.sqlite");
const appid = "wx" + randomBytes(8).toString("hex");
const openid = "o_" + randomBytes(12).toString("hex");
const notify = "/api/loyee-pay/notify";
const projectId = "dayin";
const noCenter = { LOYEE_PAY_URL:"", LOYEE_PAY_MCH_ID:"", LOYEE_PAY_SECRET:"", LOYEE_PAY_PROJECT_ID:"" };
Object.assign(process.env, {
  ...noCenter, NODE_ENV:"production", NEXT_TELEMETRY_DISABLED:"1", DAYIN_DB_PATH:database,
  DAYIN_ALLOW_DEV:"1", DAYIN_ADMIN_PASSWORD:password, DAYIN_PAY_MODE:"demo",
  WECHAT_APP_ID:appid, WECHAT_APP_SECRET:randomUUID(), DAYIN_OPENID_KEY:randomUUID(),
  WECHAT_OWNER_ID:"", DAYIN_DEV_OWNER_ID:"",
});
const originalGet = https.get;
const originalFetch = globalThis.fetch;
let testGateway, appBase, appServer, center;
https.get = (url, options, callback) => {
  assert.equal(url.origin+url.pathname, "https://api.weixin.qq.com/sns/jscode2session");
  assert.equal(url.searchParams.get("appid"), appid);
  const body = Readable.from([JSON.stringify({ openid })]);
  body.statusCode = 200;
  queueMicrotask(() => callback(body));
  return new EventEmitter();
};
syncBuiltinESMExports();
globalThis.fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.origin === "https://pay.invalid" && testGateway) {
    return originalFetch(testGateway + url.pathname, init);
  }
  assert.equal(url.hostname, "127.0.0.1", "tests never leave loopback");
  return originalFetch(input, init);
};
const next = (await import("next")).default;
const app = next({ dev:false, dir:root, hostname:"127.0.0.1" });

async function serve(server) {
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  return "http://127.0.0.1:" + server.address().port;
}
let admin, applicant, other;
async function call(path, data, headers={}, status=200) {
  const response = await fetch(appBase + "/api/" + path, {
    method:data ? "POST" : "GET", body:data ? JSON.stringify(data) : undefined,
    headers:{ "content-type":"application/json", ...headers },
    signal:AbortSignal.timeout(10000),
  });
  assert.equal(response.status,status,path+" expected "+status+", got "+response.status);
  const result = await response.json();
  for (const value of [openid, "provider_key", "transaction_id", password, process.env.LOYEE_PAY_SECRET]) {
    if (value) assert.ok(!JSON.stringify(result).includes(value),"private payment data leaked");
  }
  if (data?.password) admin = { cookie:response.headers.get("set-cookie").split(";")[0] };
  return result;
}
const login = async data => ({ authorization:"Bearer " + (await call("session",data)).token });
const pay = (requestId,action,status=200,headers=applicant,extra={}) =>
  call("payments",{requestId,action,...extra},headers,status);
const submit = async (headers=applicant,growthCost=0) => (await call("requests",{
  id:randomUUID(), name:"铅笔收纳盒",material:"PLA",colors:["黑色","黄色"],speed:100,rulesAccepted:true,qualityConfirmed:false,growthCost,
},headers,201)).id;
const approve = (requestId,amountFen,status=201) => call("requests/actions",{
  requestId,actionId:randomUUID(),status:"approved",revision:0,note:"",amountFen
},admin,status);
const statusOf = async id => (await call("requests?inbox=1",null,admin)).rows.find(r=>r.id===id);
async function local() {
  await call("session",{password});
  applicant = await login({devId:randomUUID()});
  other = await login({devId:randomUUID()});
  const signup = await fetch(appBase+"/api/account",{method:"POST",headers:{"content-type":"application/json"},
    body:JSON.stringify({action:"register",username:"浏览器测试",password:randomBytes(24).toString("hex")})});
  assert.equal(signup.status,200);
  const browser = {cookie:signup.headers.get("set-cookie").split(";")[0],"x-dayin-account":(await signup.json()).userId};
  const web = await submit(browser);
  await approve(web, 100,409);
  const id = await submit();
  await pay(id,"create",404);
  await approve(id,3870);
  await pay(id,"create",401,{});
  await pay(id,"create",403,browser);
  await pay(id,"create",403,admin);
  await pay(id,"create",404,other);
  await pay(id,"create",400,applicant,{amountFen:1});
  await pay(id,"create",401,{...applicant,"x-forwarded-for":"198.51.100.7"});
  await pay(id,"simulate",409);
  const data = await pay(id,"create");
  assert.deepEqual(data,{payStatus:"unpaid",payMode:"demo",amountFen:3870,refundedFen:0});
  assert.equal((await pay(id,"query")).payStatus,"unpaid");
  await Promise.all([pay(id,"simulate"),pay(id,"simulate")]);
  assert.equal((await pay(id,"create")).payStatus,"paid");
  assert.equal((await statusOf(id)).payStatus,"paid");
  process.env.LOYEE_PAY_URL="https://pay.invalid";
  await pay(id,"simulate",503);
  Object.assign(process.env,noCenter);
  process.env.DAYIN_PAY_MODE="off";
  await pay(id,"query",503);
  process.env.DAYIN_PAY_MODE="demo";
  console.log("PASS local simulation only, payment authorization, immutable quote, repeat simulation, mode guard");
  return id;
}

// A separate, unseeded instance of the actual service. The fake gateway replaces
// only WeChat; the real SDK, auth, order processing and signed delivery still run.
async function launchService(wechat=false) {
  const { startApp } = await import(src("server.mjs"));
  const { settings } = await import(src("config.mjs"));
  const cfg = settings({ PAY_MODE:"demo", PAY_DATA_DIR:join(dir,wechat?"wx":"demo") });
  const webhook = appBase + notify;
  const merchant = wechat ? "1234567890" : cfg.mchid;
  const target = wechat ? "https://app.invalid"+notify : webhook;
  const gateway = {
    async prepay({openid:payer, total}) {
      assert.equal(payer,openid);
      assert.equal(total,1234);
      return {prepay_id:"TEST_PREPAY"};
    },
    payParams(app,payid) {
      assert.equal(app,appid);
      return { timeStamp:String(Math.floor(Date.now()/1000)), nonceStr:"TEST_NONCE",
        signType:"RSA", paySign:"VEVTVA==", package:"prepay_id="+payid, private:"never send me" };
    },
    async query(out_trade_no) {
      return {appid,mchid:merchant,out_trade_no,trade_state:"SUCCESS",transaction_id:"TEST_TRANSACTION",
        payer:{openid},amount:{total:1234,currency:"CNY"}};
    },
  };
  if (wechat) Object.assign(cfg,{mode:"wechat", mchid:merchant, webhooks:[target]});
  center = startApp(cfg, { seed:false, workers:false, gateway,
    send:(url,init) => { assert.equal(url,target); return fetch(webhook,init); }});
  const url = await serve(center.server);
  if (wechat) testGateway = url;
  const { secret } = center.s.addProject({ id:projectId, name:"打印联调", appid, webhook:target });
  Object.assign(process.env, { DAYIN_PAY_MODE:wechat?"wechat":"demo",
    LOYEE_PAY_URL:wechat?"https://pay.invalid":url, LOYEE_PAY_SECRET:secret,
    LOYEE_PAY_MCH_ID:merchant, LOYEE_PAY_PROJECT_ID:projectId });
  return { secret, client:sdk.createClient({baseUrl:url, projectId, secret}) };
}

async function integration(localId) {
  const { secret, client } = await launchService();
  await pay(localId,"query",409); // An order bound to standalone mode cannot migrate.
  const id = await submit();
  await approve(id,731);
  const retry = await Promise.all([pay(id,"create"),pay(id,"create")]);
  assert.deepEqual(retry[0],retry[1]);
  assert.equal(center.s.one("SELECT count(*) AS n FROM orders").n,1);
  const { orderId } = center.s.one("SELECT orderId FROM orders");
  const created = await client.queryPayment(orderId);
  assert.equal(created.amount,731);
  assert.equal((await pay(id,"simulate")).payStatus,"paid");
  const paid = await client.queryPayment(orderId);
  assert.equal(paid.status,"PAID");
  const envelope = JSON.parse(center.s.one("SELECT body FROM events WHERE type='payment.success'").body);
  async function deliver(event,status,invalid=false) {
    const rawBody = JSON.stringify(event);
    const headers = sdk.signHeaders({ projectId, secret, path:notify, rawBody });
    const response = await fetch(appBase + notify,{
      method:"POST", headers:{...headers,"content-type":"application/json"},
      body:invalid ? rawBody+" " : rawBody,
    });
    assert.equal(response.status,status,"signed webhook rejection/acceptance");
  }
  await deliver(envelope,401,true);
  for (const delta of [{amount:1},{openid:"other"},{mchid:"other"},{appid:"other"},{mode:"wechat"},
    {outTradeNo:"changed"},{transactionId:"other"},{refundedAmount:2000}]) {
    await deliver({...envelope,order:{...paid,...delta}},409);
  }
  await center.delivery.tick();
  assert.equal(center.s.one("SELECT status FROM events").status,"SENT");
  await deliver(envelope,204);
  await deliver({...envelope,order:{...envelope.order,refundedAmount:1}},409);
  assert.equal((await pay(id,"query")).payStatus,"paid");
  const refund = async amount => {
    await client.createRefund({orderId,refundId:randomUUID(),amount});
    await center.delivery.tick();
    return statusOf(id);
  };
  assert.equal((await refund(31)).payStatus,"partial_refund");
  assert.equal((await refund(700)).payStatus,"refunded");
  await deliver({...envelope,id:randomUUID()},204);
  assert.equal((await pay(id,"query")).refundedFen,731);
  const closed = await submit();
  await approve(closed,5000);
  await pay(closed,"create");
  const otherOrder = center.s.one("SELECT orderId FROM orders WHERE orderId != ?",orderId);
  await client.closePayment(otherOrder.orderId);
  await center.delivery.tick();
  assert.equal((await pay(closed,"create")).payStatus,"closed");
  // The cashier can be closed before the app ever queries. A genuine signed
  // notification alone must be enough, while a forged notification is not.
  const member = await call("session",null,applicant);
  const seed = new DatabaseSync(database);
  seed.prepare("INSERT INTO daily_checkins(user_id,day,points,created_at) VALUES(?,?,?,?)")
    .run(member.userId,"2020-01-01",4,Date.UTC(2020,0,1));
  seed.close();
  await call("growth",{},applicant);
  const asyncId = await submit(applicant,5);
  await approve(asyncId, 400);
  await pay(asyncId,"create");
  const { orderId:asyncOrder } = center.s.one("SELECT orderId FROM orders WHERE amount=400");
  center.payments.demoPay(center.s.project(projectId), asyncOrder);
  const event = JSON.parse(center.s.one("SELECT body FROM events WHERE orderId=?",asyncOrder).body);
  await deliver({...event,order:{...event.order,amount:401}},409);
  await deliver({...event,order:{...event.order,transactionId:paid.transactionId}},409);
  assert.equal((await statusOf(asyncId)).payStatus,"unpaid");
  await center.delivery.tick();
  assert.equal((await statusOf(asyncId)).payStatus,"paid");
  assert.equal(center.s.one("SELECT count(*) n FROM events WHERE status!='SENT'").n,0);
  console.log("PASS isolated Loyee Pay server, one order on retry, verified webhooks, duplicate & late delivery, refunds and close");
  await center.stop();
  center = undefined;
}
async function wechatBranch() {
  await launchService(true);
  const wx = await login({code:"TEST_LOGIN_ONLY"});
  const id = await submit(wx);
  process.env.LOYEE_PAY_SECRET="";
  await approve(id,1234,409);
  await pay(id,"create",503,wx);
  process.env.LOYEE_PAY_SECRET = center.s.secret(center.s.project(projectId));
  await approve(id,1234);
  await pay(id,"simulate",403,wx);
  await pay(id,"create",403,applicant);
  const params = await pay(id,"create",200,wx);
  assert.equal(params.payMode,"wechat");
  assert.equal(params.payStatus,"unpaid");
  assert.equal(params.payment.package,"prepay_id=TEST_PREPAY");
  assert.ok(!params.payment.private);
  assert.equal((await statusOf(id)).payStatus,"unpaid");
  assert.equal((await pay(id,"query",200,wx)).payStatus,"paid");
  await center.delivery.tick();
  assert.equal(center.s.one("SELECT status FROM events").status,"SENT");
  assert.equal((await statusOf(id)).payStatus,"paid");
  console.log("PASS isolated WeChat branch with mocked code exchange & gateway, no real traffic or funds");
}

try {
  await app.prepare();
  appServer = createServer(app.getRequestHandler());
  appBase = await serve(appServer);
  const localId = await local();
  if (existsSync(src("server.mjs"))) {
    await integration(localId);
    await wechatBranch();
    const db = new DatabaseSync(database, {readOnly:true});
    assert.equal(db.prepare("SELECT count(*) n FROM payment_events").get().n,7);
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
    db.close();
  } else {
    console.log("SKIP Loyee Pay integration: set LOYEE_PAY_SOURCE_DIR to existing service source.");
  }
} catch (error) {
  console.error(error);
  process.exitCode=1;
} finally {
  if (center) await center.stop();
  if (appServer?.listening) {
    appServer.closeAllConnections();
    await new Promise(done=>appServer.close(done));
  }
  await app.close();
  globalThis.fetch = originalFetch;
  https.get = originalGet;
  syncBuiltinESMExports();
  rmSync(dir,{recursive:true, force:true});
}
