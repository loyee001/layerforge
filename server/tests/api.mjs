// Run "npm run build && npm test" from server/. No running server is required.
// This process uses a disposable SQLite file, an OS-assigned loopback port,
// and a local fake for WeChat's remote code exchange. No real login is sent.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { EventEmitter, once } from "node:events";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import https from "node:https";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
if (!existsSync(join(root, ".next/BUILD_ID"))) {
  throw new Error("先在 server 目录运行 npm run build，再运行 npm test。");
}

const dir = mkdtempSync(join(tmpdir(), "dayin-api-"));
const database = join(dir, "test.sqlite");
const password = randomBytes(24).toString("hex");
const openid = randomUUID();
const providerSecret = randomUUID();
Object.assign(process.env, {
  NODE_ENV: "production",
  NEXT_TELEMETRY_DISABLED: "1",
  DAYIN_DB_PATH: database,
  DAYIN_ALLOW_DEV: "1",
  DAYIN_ADMIN_PASSWORD: password,
  DAYIN_PAY_MODE: "demo",
  DAYIN_OPENID_KEY: randomBytes(32).toString("hex"),
  LOYEE_PAY_URL: "",
  LOYEE_PAY_PROJECT_ID: "",
  LOYEE_PAY_MCH_ID: "",
  LOYEE_PAY_SECRET: "",
  WECHAT_APP_ID: "wx-test",
  WECHAT_APP_SECRET: providerSecret,
  DAYIN_DEV_OWNER_ID: "",
  WECHAT_OWNER_ID: "",
});

const realGet = https.get;
let exchanges = 0;
https.get = function mockCodeExchange(url, opts, callback) {
  assert.equal(url.origin + url.pathname, "https://api.weixin.qq.com/sns/jscode2session");
  assert.equal(url.searchParams.get("appid"), "wx-test");
  assert.equal(url.searchParams.get("secret"), providerSecret);
  assert.equal(url.searchParams.get("grant_type"), "authorization_code");
  const code = url.searchParams.get("js_code");
  const body = code === "invalid" ? { errcode:40029 } : { openid, session_key:randomUUID() };
  const response = Readable.from([JSON.stringify(body)]);
  response.statusCode = 200;
  exchanges++;
  queueMicrotask(() => callback(response));
  return new EventEmitter();
};
syncBuiltinESMExports();

const next = (await import("next")).default;
const app = next({ dev:false, dir:root, hostname:"127.0.0.1" });
let server, base;
let calls = 0;
async function call(method, path, headers = {}, data, expected = 200) {
  const resp = await fetch(base + path, {
    method,
    headers:{ "content-type":"application/json", ...headers },
    body:data === undefined ? undefined : JSON.stringify(data),
    signal:AbortSignal.timeout(10_000),
    redirect:"error",
  });
  assert.equal(resp.status, expected, method + " " + path + " expected " + expected + ", got " + resp.status);
  assert.match(resp.headers.get("cache-control"), /no-store/);
  const body = await resp.json();
  if (expected >= 400) assert.equal(typeof body.error, "string");
  const raw = JSON.stringify(body);
  for (const part of [openid, password, providerSecret, "openid", "session_key", "identity_hash", "actor_id"]) {
    assert.ok(!raw.includes(part), "API must never return private identifiers or credentials");
  }
  calls++;
  return { body, cookie:resp.headers.get("set-cookie") };
}

const login = async (data, status=200, headers={}) => call("POST", "/session", headers, data, status);
const bearer = token => ({ authorization:"Bearer " + token });
const who = async (headers, expected=200) => (await call("GET", "/session", headers, undefined, expected)).body;
const list = async (headers, query="filter=all", expected=200) =>
  (await call("GET", "/requests?" + query, headers, undefined, expected)).body;
const submit = async (headers, data, expected=201) =>
  (await call("POST", "/requests", headers, data, expected)).body;
const action = async (headers, data, expected=201) =>
  (await call("POST", "/requests/actions", headers, data, expected)).body;
const request = () => ({
  id:randomUUID(), name:"小熊笔筒", material:"PLA",colors:["黑色","黄色"], speed:100, rulesAccepted:true, qualityConfirmed:false,
});
const decision = (row, revision, status, note="") => ({
  requestId:row.id, actionId:randomUUID(), revision, status, note,
});

async function run() {
  await who({},401);
  await list({},"inbox=1",401);
  await login({ password:"wrong" },401);
  await login({ password },403,{ origin:"https://other.invalid" });
  await login({password},415,{"content-type":"text/plain"});
  await login({ password, isOwner:true },400);
  const desktop = await login({ password },200,{ origin:new URL(base).origin });
  assert.equal(desktop.body.mode,"owner");
  assert.equal(desktop.body.isOwner,true);
  assert.ok(!desktop.body.token);
  assert.match(desktop.cookie,/HttpOnly/);
  assert.match(desktop.cookie,/SameSite=Strict/);
  const admin = { cookie:desktop.cookie.split(";")[0] };
  const adminId = (await who(admin)).userId;
  await who({ ...admin, authorization:"Bearer invalid" },401);
  await who({ ...admin, "sec-fetch-site":"cross-site" },403);
  await submit(admin,request(),403);
  await list(admin,"filter=all",403);

  const visitorKey = randomBytes(32).toString("hex");
  await login({visitorKey},400);
  const reg = {action:"register",username:"小工匠",password:randomBytes(16).toString("hex")};
  const web = await call("POST","/account",admin,reg);
  assert.match(web.cookie,/dayin_member=.*HttpOnly; SameSite=Strict/);
  assert.equal(web.body.isOwner,false);
  const webAuth = { cookie:admin.cookie+"; "+web.cookie.split(";")[0],"x-dayin-account":web.body.userId };
  assert.equal((await who(webAuth)).mode,"web");
  assert.equal((await who(admin)).userId,adminId);
  assert.equal((await call("POST","/account",{}, {...reg,action:"login"})).body.userId,web.body.userId);
  await login({visitorKey:visitorKey.slice(1)},400);
  await list(webAuth,"inbox=1",403);

  const devId = randomUUID();
  const sim = (await login({ devId })).body;
  const device = bearer(sim.token);
  const sameDevice = bearer((await login({ devId })).body.token);
  assert.equal((await who(sameDevice)).userId,sim.userId);
  assert.notEqual(sim.userId,devId);
  assert.equal(sim.isOwner,false);
  await login({devId},403,{"x-forwarded-proto":"https"});
  await login({devId},403,{"x-forwarded-for":"192.0.2.2"});
  await who({...device,"x-forwarded-host":"outside.invalid"},401);
  process.env.DAYIN_ALLOW_DEV = "0";
  await who(device,401);
  await login({devId},403);
  process.env.DAYIN_ALLOW_DEV = "1";

  await login({code:"invalid"},401);
  const wx = (await login({code:"temporary-code-1"})).body;
  const wx2 = (await login({code:"temporary-code-2"})).body;
  assert.equal(exchanges,3);
  assert.equal(wx.mode,"wechat");
  assert.notEqual(wx.token,wx2.token);
  assert.equal(wx.userId,wx2.userId);
  const wxAuth = bearer(wx.token);
  await list(wxAuth,"inbox=1",403);
  process.env.WECHAT_OWNER_ID = wx.userId;
  assert.equal((await who(wxAuth)).isOwner,true);
  assert.equal((await list(wxAuth,"inbox=1")).counts.all,0);
  process.env.WECHAT_OWNER_ID = web.body.userId;
  assert.equal((await who(wxAuth)).isOwner,false);
  assert.equal((await who(webAuth)).isOwner,false);
  process.env.WECHAT_OWNER_ID = "";
  console.log("PASS independent member and owner cookies, local simulator and mocked wx.login");

  const item = request();
  for (const change of [
    { id:"not-a-uuid" }, { name:"  " }, { name:"换\n行" }, { name:"长".repeat(81) },
    { speed:120 }, { speed:124 }, { speed:166 }, { speed:"66" }, { color:"蓝" }, {colors:[]}, {colors:["黑色","黑色"]}, {colors:["白色","天空蓝"]}, {colors:"黄色"}, {material:"ABS"}, {material:null},
    { rulesAccepted:false }, { rulesAccepted:"true" }, { status:"approved" }, { qualityConfirmed:1 },
  ]) await submit(device, { ...item, ...change },400);
  await submit(device, { ...item, name:"长".repeat(3000) },413);
  item.speed = 166;
  item.qualityConfirmed = true;
  const received = await submit(device,item);
  assert.equal(received.status,"pending");
  assert.equal(received.revision,0);
  assert.equal(received.source,"dev");
  assert.equal(received.payMode,"demo");
  assert.equal(received.payStatus,"none");
  assert.equal(received.amountFen,0);
  assert.deepEqual(await submit(sameDevice,item,200),received);
  await submit(device,{...item,name:"另一件物品"},409);
  await submit(webAuth,item,409);
  assert.equal((await list(webAuth)).counts.all,0);
  await list(device,"inbox=1",403);
  await list(admin,"inbox=1&filter=stale",400);
  await list(admin,"inbox=1&offset=-1",400);
  const inbox = await list(admin,"inbox=1&filter=pending");
  assert.deepEqual(inbox.rows,[received]);
  assert.deepEqual(inbox.counts,{all:1,pending:1,approved:0,rejected:0,appealed:0});
  console.log("PASS valid fields, required consent, speed confirmations, retries, cross-device inbox");

  const decline = decision(item,0,"rejected","请确认物品尺寸。");
  const appeal = decision(item,1,"appealed","高度为十厘米。");
  await action(device,decline,403);
  await action(webAuth,decline,403);
  await action(device,decision(item,0,"appealed","提前申诉"),409);
  await action(admin,{...decline,note:""},400);
  await action(admin,{...decline,amountFen:100},400);
  await action(admin,decline);
  await action(admin,decline,200);
  await action(admin,{...decline,note:"已改动"},409);
  await action(admin,{...decision(item,0,"approved"),amountFen:0},409);
  await action(admin,appeal,403);
  await action(webAuth,appeal,404);
  await action(device,{...appeal,note:" "},400);
  await action(device,{...appeal,note:"长".repeat(501)},400);
  await action(device,appeal);
  await action(device,appeal,200);
  await action(device,decision(item,2,"appealed","重复"),409);
  assert.equal((await list(admin,"inbox=1&filter=appealed")).rows[0].events[1].note,appeal.note);
  process.env.WECHAT_OWNER_ID = wx.userId;
  await action(wxAuth,decision(item,2,"rejected","请补充直径。"));
  await action(device,decision(item,3,"appealed","直径八厘米。"));
  await action(admin,decision(item,4,"approved","已确认。"),400);
  await action(admin,{...decision(item,4,"approved","已确认。"),amountFen:0});
  await action(device,decision(item,5,"appealed","重新申诉"),409);
  const complete = (await list(sameDevice)).rows[0];
  assert.deepEqual(complete.events.map(e=>e.status),["rejected","appealed","rejected","appealed","approved"]);
  assert.ok(!JSON.stringify(complete).match(/actionId|action_id|userId|user_id|owner/));
  assert.deepEqual(await submit(sameDevice,item,200),complete);
  assert.equal(complete.payMode,"off");
  assert.equal(complete.payStatus,"none");
  assert.equal(complete.amountFen,0);
  console.log("PASS owner-only decisions, appeals and repeat reviews, stale updates, complete history");

  const webItem = request();
  assert.equal((await submit(webAuth,webItem)).payMode,"off");
  await action(admin,{ ...decision(webItem,0,"approved"), amountFen:1 },409);
  assert.equal((await list(device)).counts.all,1);
  assert.equal((await list(admin,"inbox=1")).counts.all,2);
  const pair = await Promise.all(["approved","rejected"].map(status =>
    fetch(base + "/requests/actions", {
      method:"POST", headers:{...admin,"content-type":"application/json"},
      body:JSON.stringify(decision(webItem,0,status,"已核对")),
    })));
  assert.deepEqual(pair.map(r=>r.status).sort(),[201,409]);
  assert.equal((await list(webAuth)).rows[0].events.length,1);

  const payable = request();
  await submit(device,payable);
  await action(admin,decision(payable,0,"approved"),400);
  const paidDecision = { ...decision(payable,0,"approved"), amountFen:1234 };
  for (const amountFen of [-1, 100000000, 1.5, "10", null]) {
    await action(admin,{ ...paidDecision,amountFen },400);
  }
  await action(device,paidDecision,403);
  process.env.DAYIN_PAY_MODE = "off";
  await action(admin,paidDecision,409);
  process.env.DAYIN_PAY_MODE = "demo";
  await action(admin,paidDecision);
  await action(admin,paidDecision,200);
  await action(admin,{ ...paidDecision,amountFen:100 },409);
  const due = (await list(device)).rows.find(row => row.id === payable.id);
  assert.equal(due.payMode,"demo");
  assert.equal(due.payStatus,"unpaid");
  assert.equal(due.amountFen,1234);
  assert.equal(due.refundedFen,0);
  process.env.DAYIN_PAY_MODE = "wechat";
  const real = request();
  assert.equal((await submit(wxAuth,real)).payMode,"off"); // Missing WeChat Pay settings.
  await action(admin,decision(real,0,"approved"),400);
  await action(admin,{...decision(real,0,"approved"),amountFen:1},409);
  process.env.DAYIN_PAY_MODE = "demo";
  await action(admin,{...decision(real,0,"approved"),amountFen:1},409);
  await action(admin,{...decision(real,0,"approved"),amountFen:0});
  console.log("PASS amount validation, atomic demo order, price replay protection and real/demo isolation");
  // Exercise the original throughput limit with enough prior daily credits.
  const pointsDb = new DatabaseSync(database);
  for (let i=0;i<3;i++) {
    pointsDb.prepare("INSERT INTO daily_checkins(user_id,day,points,created_at) VALUES(?,?,?,?)")
      .run(sim.userId,"2020-01-0"+(i+1),i+4,Date.UTC(2020,0,i+1));
  }
  pointsDb.close();
  for (let i=0; i<4; i++) await submit(device,{...request(),growthCost:i ? 5 : 0});
  await submit(device,request(),429);
  for (let i=0; i<5; i++) {
    const guest = bearer((await login({devId:randomUUID()})).body.token);
    for (let j=0;j<3;j++) await submit(guest,request());
  }
  process.env.DAYIN_DEV_OWNER_ID = sim.userId;
  assert.equal((await who(device)).isOwner,true);
  const page1 = await list(device,"inbox=1");
  const page2 = await list(device,"inbox=1&offset=20");
  assert.equal(page1.counts.all,23);
  assert.equal(page1.rows.length,20);
  assert.equal(page2.rows.length,3);
  assert.equal(new Set([...page1.rows,...page2.rows].map(r=>r.id)).size,23);
  process.env.DAYIN_DEV_OWNER_ID = "";
  await list(device,"inbox=1",403);

  const file = new DatabaseSync(database, { readOnly:true });
  assert.equal(file.prepare("SELECT count(*) AS n FROM print_requests").get().n,23);
  assert.equal(file.prepare("SELECT count(*) AS n FROM review_events").get().n,8);
  assert.equal(file.prepare("SELECT count(*) AS n FROM payment_orders").get().n,1);
  const payer = file.prepare("SELECT openid_sealed FROM wechat_payers WHERE user_id=?").get(wx.userId);
  assert.ok(payer?.openid_sealed && !payer.openid_sealed.includes(openid));
  assert.ok(!file.prepare("SELECT 1 FROM sessions WHERE token_hash = ?").get(sim.token));
  assert.deepEqual(file.prepare("PRAGMA foreign_key_check").all(),[]);
  file.close();
  await call("DELETE","/account",webAuth);
  await who(webAuth,401);
  assert.equal((await who(admin)).isOwner,true);
  await call("DELETE","/session",admin);
  await who(admin,401);
  for (let i=0;i<9;i++) await login({password:"bad"},401);
  await login({password:"bad"},429);
  console.log("PASS SQLite isolation, concurrent decisions, pagination, rate limiting and logout");
  console.log("PASS " + calls + " HTTP checks");
}

try {
  await app.prepare();
  server = createServer(app.getRequestHandler());
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  base = "http://127.0.0.1:" + server.address().port + "/api";
  await run();
} catch (error) {
  console.error(error);
  process.exitCode=1;
} finally {
  if (server?.listening) {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
  await app.close();
  https.get = realGet;
  syncBuiltinESMExports();
  rmSync(dir,{ recursive:true, force:true });
}
