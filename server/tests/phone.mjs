// Only the disposable SQLite fixture below knows the challenge and OTP.
// Never call a real provider, production website or a user's inbox.
import assert from "node:assert/strict";
import {createDecipheriv,createHmac,randomBytes,randomInt,randomUUID} from "node:crypto";
import {createServer} from "node:http";
import {mkdtempSync,rmSync,writeFileSync,existsSync} from "node:fs";
import {join,resolve} from "node:path";
import {tmpdir} from "node:os";
import {once} from "node:events";
import {DatabaseSync} from "node:sqlite";
import {createRequire} from "node:module";
import {spawnSync} from "node:child_process";
import next from "next";
const require=createRequire(import.meta.url);
const home=mkdtempSync(join(tmpdir(),"layerforge-phone-"));
const key=randomBytes(32);
writeFileSync(join(home,"desktop.key"),key,{mode:0o600});
Object.assign(process.env,{NODE_ENV:"production",NEXT_TELEMETRY_DISABLED:"1",
  DAYIN_ALLOW_DEV:"0",DAYIN_PAY_MODE:"off",DAYIN_DB_PATH:join(home,"separate.sqlite"),
  LAYERFORGE_SYNC_ORIGIN:"",LAYERFORGE_ADMIN_HASH:"",LAYERFORGE_SMS_PREVIEW_DIR:home,
  LAYERFORGE_SMS_PREVIEW:"0"});
const app=next({dir:process.cwd(),dev:false,hostname:"127.0.0.1"});
await app.prepare();
const server=createServer(app.getRequestHandler());
server.listen(0,"127.0.0.1");
await once(server,"listening");
const base="http://127.0.0.1:"+server.address().port+"/api/mini";
const phone=()=>"1"+String(randomInt(3000000000,9999999999));
const input=phone(), other=phone();
const image={action:"image",phone:input};
let db;
const digest=(...parts)=>createHmac("sha256",key).update(JSON.stringify(parts)).digest("hex");
async function call(data,status=200,headers={},path="/phone") {
  const res=await fetch(base+path,{headers:{"content-type":"application/json","x-layerforge-client":"miniprogram",...headers},
    method:data?"POST":"GET",body:data?JSON.stringify(data):undefined,redirect:"error"});
  assert.equal(res.headers.has("set-cookie"),false);
  const json=await res.json();
  if(status!==null) assert.equal(res.status,status,path+" "+(json?.error||""));
  assert.ok(res.headers.get("cache-control").includes("no-store"));
  assert.ok(!JSON.stringify(json).includes(input));
  return {status:res.status,json};
}
// Set a deterministic answer in the throwaway test database. No test flag,
// constant challenge, plaintext answer or debug endpoint exists on the server.
function fixture(ticket) {
  const answer=String(randomInt(10000)).padStart(4,"0");
  const row=db.prepare("SELECT phone,source FROM phone_images WHERE ticket=?").get(ticket);
  const proof=digest("image",row.phone,row.source,ticket,answer);
  assert.equal(db.prepare("UPDATE phone_images SET proof=? WHERE ticket=?").run(proof,ticket).changes,1);
  return answer;
}
function inbox(ticket) {
  const item=db.prepare("SELECT envelope,proof FROM phone_codes WHERE ticket=?").get(ticket);
  const bytes=Buffer.from(item.envelope);
  const secret=createHmac("sha256",key).update("layerforge:desktop:v1").digest();
  const plain=createDecipheriv("aes-256-gcm",secret,bytes.subarray(0,12));
  plain.setAuthTag(bytes.subarray(-16));plain.setAAD(Buffer.from(ticket));
  const msg=JSON.parse(Buffer.concat([plain.update(bytes.subarray(12,-16)),plain.final()]).toString());
  assert.ok(/^\d{6}$/.test(msg.code));
  assert.equal(item.proof.length,64);
  assert.equal(msg.suffix,input.slice(-4));
  return msg.code;
}
function age() {
  db.prepare("UPDATE phone_limits SET stamp=stamp-61000").run();
}
async function send() {
  const {ticket}=(await call(image)).json;
  const result=(await call({action:"send",phone:input,code:fixture(ticket),ticket})).json;
  assert.deepEqual(Object.keys(result).sort(),["delivery","expiresIn","resendIn","ticket"]);
  return {phone:input,action:"verify",ticket:result.ticket,code:inbox(result.ticket)};
}
function auth(session) {
  return {"x-dayin-account":session.userId,"x-layerforge-session":session.token};
}
try {
  await call(image,403);
  process.env.LAYERFORGE_SMS_PREVIEW="1";
  await call(image,403,{origin:"https://outside.invalid"});
  await call(image,403,{"x-forwarded-for":"203.0.113.9"});
  await call(image,403,{"x-forwarded-proto":"https"});
  await call(image,403,{"x-forwarded-host":"outside.invalid"});
  await call(image,403,{"cf-connecting-ip":"203.0.113.2"});
  await call({...image,phone:"123"},400);
  await call({...image,role:"admin"},400);
  await call(image,400,{"x-layerforge-session":"not-a-session"});
  await call({action:"send",phone:input},400);
  await call({action:"verify",phone:input},400);
  const first=(await call(image)).json;
  assert.deepEqual(Object.keys(first).sort(),["expiresIn","image","ticket"]);
  assert.ok(first.image.startsWith("data:image/png;base64,iVBOR"));
  db=new DatabaseSync(join(home,"trial.sqlite"));
  const challenge={action:"send",phone:input,ticket:first.ticket,code:fixture(first.ticket)};
  await call({...challenge,phone:other},400);
  await call({...challenge,code:"bad"},400);
  await call(challenge,400);
  const stale=(await call(image)).json.ticket;
  const code=fixture(stale);
  db.prepare("UPDATE phone_images SET expires=1").run();
  await call({...challenge,ticket:stale,code},400);
  assert.equal(db.prepare("SELECT count(*) n FROM phone_codes").get().n,0);
  age();
  const id=(await call(image)).json.ticket;
  const body={action:"send",phone:input,ticket:id,code:fixture(id)};
  const sent=await Promise.all([call(body,null),call(body,null)]);
  assert.deepEqual(sent.map(r=>r.status).sort(),[200,400]);
  const msg=sent.find(r=>r.status===200).json;
  assert.equal(msg.expiresIn,300);assert.equal(msg.resendIn,60);
  const otp=inbox(msg.ticket);
  const swift=process.env.LAYERFORGE_TEST_INBOX || resolve("../.local/LayerForge 验证码.app/Contents/MacOS/LayerForgeInbox");
  if(process.platform==="darwin" && existsSync(swift)) {
    const check=spawnSync(swift,["--self-check",home],{stdio:"ignore"});
    assert.equal(check.status,0,"Swift inbox did not decrypt the test message");
    console.log("PASS native macOS inbox decrypts the disposable message");
  }
  await call(image,429);
  const verify={action:"verify",phone:input,ticket:msg.ticket,code:otp};
  await call({...verify,phone:other},400);
  const wrong={...verify,code:otp==="000000"?"111111":"000000"};
  for(let i=0;i<5;i++) await call(wrong,400);
  await call(verify,400);
  assert.equal(db.prepare("SELECT count(*) n FROM phone_codes").get().n,0);
  age();
  const expired=await send();
  db.prepare("UPDATE phone_codes SET expires=0").run();
  await call(expired,400);
  age();
  const replaced=await send();
  age();
  const final=await send();
  await call(replaced,400);
  const pair=await Promise.all([call(final,null),call(final,null)]);
  assert.deepEqual(pair.map(r=>r.status).sort(),[200,400]);
  const user=pair.find(r=>r.status===200).json;
  assert.ok(user.smsPreview&&!user.isOwner&&user.role==="member");
  assert.equal(db.prepare("SELECT count(*) n FROM phone_codes").get().n,0);
  assert.equal(db.prepare("SELECT count(*) n FROM accounts").get().n,1);
  console.log("PASS image refresh, wrong number, one-use, countdown, expiry, fifth error, resend and concurrent verification");
  const headers=auth(user);
  await call(null,403,headers,"/phone/team");
  await call({action:"login",username:"admin"},403,headers,"/phone/account");
  await call(null,403,headers,"/phone/requests?inbox=1");
  await call(null,401,headers,"/growth");
  const regular=(await call({action:"register",username:"正常"+randomBytes(4).toString("hex"),password:randomUUID()},200,{},"/account")).json;
  await call(null,401,auth(regular),"/phone/growth");
  const [preview,normal]=await Promise.all([call({},200,headers,"/phone/growth"),call(null,200,auth(regular),"/growth")]);
  assert.equal(preview.json.balance,4);assert.equal(normal.json.balance,0);
  const order={id:randomUUID(),name:"测试名牌",material:"PLA",colors:["黄色","黑色","白色"],speed:100,growthCost:0,rulesAccepted:true};
  await call({...order,material:"PETG"},400,headers,"/phone/requests");
  await call({...order,colors:["蓝色"]},400,headers,"/phone/requests");
  const receipt=(await call(order,201,headers,"/phone/requests")).json;
  assert.equal(receipt.color,"黑色、白色、黄色");assert.equal(receipt.material,"PLA");
  assert.equal((await call({...order,colors:[...order.colors].reverse()},200,headers,"/phone/requests")).json.id,receipt.id);
  assert.equal((await call(null,200,auth(regular),"/requests?filter=all")).json.rows.length,0);
  await call({action:"logout"},200,headers,"/phone/account");
  await call(null,401,headers,"/phone/growth");
  console.log("PASS separate accounts, privileges, balances and multi-color applications");
  age();
  const settings=require("../../miniprogram/config.js");
  Object.assign(settings,{apiBase:base,workshop:true,smsPreview:true});
  let page,back=false,last;
  global.getApp=()=>({globalData:{}});
  global.Page=p=>{page=p};
  global.getCurrentPages=()=>[{},{}];
  global.wx={getDeviceInfo:()=>({platform:"devtools"}),setNavigationBarTitle(){},
    navigateBack:o=>{back=true;o.success?.()},showToast:()=>{},setStorageSync:()=>assert.fail("No persisted credentials"),
    async request(o) {
      assert.ok(o.url.startsWith(base+"/phone"));
      const res=await fetch(o.url,{method:o.method,headers:o.header,body:o.data?JSON.stringify(o.data):undefined});
      const data=await res.json();last=data;
      o.success({statusCode:res.status,data});
    }
  };
  require("../../miniprogram/pages/account/index.js");
  const api=require("../../miniprogram/lib/api.js");
  page.setData=patch=>{Object.assign(page.data,patch);assert.ok(!page.data.viewer?.token)};
  page.onLoad();page.onShow();
  assert.equal(page.data.mode,"phone");
  const event=value=>({detail:{value}});
  page.phoneInput(event(input));await page.newImage();
  assert.ok(page.data.image);page.imageInput(event(fixture(last.ticket)));
  await page.sendCode();
  assert.ok(page.data.sent && page.data.cooldown>0);
  page.otpInput(event(inbox(last.ticket)));await page.verifyCode();
  assert.ok(back);assert.equal(api.getViewer().userId,user.userId);
  assert.equal((await api.request("/growth")).balance,4);
  assert.equal((await api.request("/requests?filter=all")).rows[0].id,order.id);
  await api.logout();page.onUnload();
  age();
  await call(image,429);
  db.prepare("DELETE FROM phone_limits").run();
  for(let k=0;k<20;k++) await call({action:"image",phone:phone()});
  await call({action:"image",phone:phone()},429,{"x-forwarded-for":"::1"});
  db.prepare("DELETE FROM phone_limits").run();
  const eventRow=db.prepare("INSERT INTO phone_limits VALUES('sent',?,?,?)");
  for(let k=0;k<100;k++) eventRow.run("random"+k,"sample"+k,Date.now()-3600001);
  await call(image,429);
  process.env.LAYERFORGE_SMS_PREVIEW="0";
  await call(image,403);
  console.log("PASS real page handler, return login, source throttling, rolling phone/site budgets, closed mode");
} finally {
  if(db) db.close();
  server.closeAllConnections();
  await new Promise(ok=>server.close(ok));
  await app.close();
  rmSync(home,{recursive:true,force:true});
}
