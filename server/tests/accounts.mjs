// Real Next handlers with a private SQLite database and synthetic Beijing days.
import assert from "node:assert/strict";
import {createHash,randomUUID,randomBytes} from "node:crypto";
import {once} from "node:events";
import {mkdtempSync,rmSync} from "node:fs";
import {createServer} from "node:http";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {DatabaseSync} from "node:sqlite";
import {fileURLToPath} from "node:url";
import next from "next";

const dir=mkdtempSync(join(tmpdir(),"dayin-members-"));
const dbPath=join(dir,"workshop.sqlite");
const secret=()=>randomBytes(20).toString("hex");
const password=secret(), ownerPassword=secret();
Object.assign(process.env,{NODE_ENV:"production",NEXT_TELEMETRY_DISABLED:"1",DAYIN_DB_PATH:dbPath,
  DAYIN_ALLOW_DEV:"1",DAYIN_PAY_MODE:"demo",DAYIN_ADMIN_PASSWORD:ownerPassword,DAYIN_DEV_OWNER_ID:"",
  WECHAT_APP_ID:"",WECHAT_APP_SECRET:"",WECHAT_OWNER_ID:"",LOYEE_PAY_URL:"",LOYEE_PAY_PROJECT_ID:"",
  LOYEE_PAY_MCH_ID:"",LOYEE_PAY_SECRET:""});
const app=next({dev:false,dir:fileURLToPath(new URL("..",import.meta.url)),hostname:"127.0.0.1"});
let base,db,server,calls=0;
const realNow=Date.now;
const sha=v=>createHash("sha256").update(v).digest("hex");
function timeAt(ms) {
  const diff=ms-realNow();
  Date.now=()=>realNow()+diff;
}

async function call(path,headers={},body,status=200,method=body===undefined?"GET":"POST"){
  const response=await fetch(base+path,{method,headers:{"content-type":"application/json",...headers},
    body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(12000)});
  const data=await response.json();
  assert.equal(response.status,status,path+" "+method+" "+(data?.error||""));
  assert.match(response.headers.get("cache-control"),/no-store/);
  const raw=JSON.stringify(data);
  for(const needle of [password,ownerPassword,"recovery_hash","password_hash","identity_hash","app_user_id","token_hash"]){
    assert.ok(!raw.includes(needle));
  }
  calls++;
  const cookie=response.headers.get("set-cookie");
  return {data,cookie};
}
function member(result) {
  assert.match(result.cookie,/^dayin_member=.*HttpOnly; SameSite=Strict/);
  assert.ok(!result.data.token && !result.data.isOwner);
  return {cookie:result.cookie.split(";")[0],"x-dayin-account":result.data.userId};
}
const post=async(path,headers,body,status=200)=>(await call(path,headers,body,status)).data;
const list=async h=>(await call("/requests",h)).data.rows;
const stats=(h,claim=false)=>post("/growth",h,claim?{}:undefined);
const login=(action,username,pw=password,extra={},status=200,headers={})=>call("/account",headers,{username,password:pw,action,...extra},status);
const mini=async devId=>{
  const {data}=await call("/session",{},{devId});
  return {authorization:"Bearer "+data.token};
};
const item=(name="小书架")=>({id:randomUUID(),name,speed:100,material:"PLA",colors:["黑色","黄色"],rulesAccepted:true,growthCost:0});
const apply=(h,row,status=201)=>post("/requests",h,row,status);
const link=(h,action,details={},status=200)=>post("/link",h,action?{action,...details}:undefined,status);

async function accounts(){
  assert.equal((await call("/account")).data,null);
  await call("/growth",{},undefined,401);
  await call("/growth",{},{},401);
  await call("/requests",{},item(),401);
  await login("register","a",password,{},400);
  await login("register","管理员",password,{},400);
  await login("register","木木","short",{},400);
  await login("register","木木",password,{isOwner:true},400);
  await login("register","木木",password,{},403,{origin:"https://untrusted.invalid"});
  await login("register","用户甲",password,{},403,{"x-forwarded-for":"192.0.2.1"});
  const anna=member(await login("register","木木01"));
  const another=member(await login("login","木木01"));
  assert.equal(anna["x-dayin-account"],another["x-dayin-account"]);
  const bob=member(await login("register","Alice_12"));
  await login("register","aLice_12",password,{},409);
  await login("login","alice_12","nope",{},401);
  await login("login","unknown",password,{},401);
  const both=await call("/session",anna,{password:ownerPassword});
  const owner={cookie:both.cookie.split(";")[0]+"; "+anna.cookie};
  assert.equal((await call("/account",owner)).data.username,"木木01");
  assert.equal((await call("/session",owner)).data.isOwner,true);
  await call("/growth",owner,{},403);
  await call("/requests?inbox=1",{...owner,"x-dayin-account":anna["x-dayin-account"]},undefined,403);
  await call("/requests",{...anna,"x-dayin-account":bob["x-dayin-account"]},item(),401);
  await call("/growth",{...anna,origin:"https://untrusted.invalid"},{},403);
  await call("/growth",anna,{day:"2026-04-10",points:999},400);
  const first=await apply(anna,item());
  assert.equal((await list(another))[0].id,first.id);
  assert.equal((await list(bob)).length,0);
  assert.equal((await call("/requests?inbox=1",owner)).data.rows[0].applicantName,"木木01");
  assert.equal((await list(anna))[0].applicantName,undefined);
  const hashes=db.prepare("SELECT password_hash FROM accounts").all();
  assert.equal(hashes.length,2);
  assert.notEqual(hashes[0].password_hash,hashes[1].password_hash);
  assert.ok(hashes.every(r=>r.password_hash.startsWith("scrypt-v1$") && !r.password_hash.includes(password)));
  console.log("PASS registration, cross-browser login, private records, cookie separation and identity checks");

  const original=secret()+secret().slice(0,24),legacy=randomUUID();
  const visitor=randomUUID(),token=randomBytes(32).toString("base64url");
  db.prepare("INSERT INTO users VALUES(?,?,?)").run(visitor,"web",sha("web:"+original));
  db.prepare("INSERT INTO sessions VALUES(?,?,?)").run(sha("bearer:"+token),visitor,Date.now()+60_000);
  db.prepare("INSERT INTO print_requests(id,user_id,name,color,speed,created_at,rules_version,quality_confirmed) VALUES(?,?,?,?,?,?,?,?)").run(legacy,visitor,"之前的一件作品","薄荷绿",100,new Date().toISOString(),"prior",0);
  await call("/session",{},{visitorKey:original},400);
  await call("/requests",{authorization:"Bearer "+token},undefined,401);
  const oldCheck={action:"legacy",visitorKey:original};
  assert.equal((await post("/account",anna,oldCheck)).count,1);
  assert.equal((await list(anna)).length,1);
  assert.equal((await post("/account",anna,{...oldCheck,action:"import"})).count,1);
  assert.equal((await post("/account",bob,{...oldCheck,action:"import"})).count,0);
  assert.ok((await list(another)).some(r=>r.id===legacy));
  assert.equal((await stats(another)).free,1);
  assert.equal(db.prepare("SELECT user_id FROM print_requests WHERE id=?").get(legacy).user_id,visitor);
  console.log("PASS one-time legacy import, history intact, browser keys cannot sign in");

  const device=await mini(randomUUID()),other=await mini(randomUUID());
  const day=await stats(device,true);
  assert.equal(day.awarded,4);
  const started=await link(device,"start");
  assert.match(started.code,/^\d{8}$/);
  const requested=await link(anna,"connect",{code:started.code});
  assert.equal(requested.pending.username,"木木01");
  assert.equal((await list(device)).length,0);
  await link(bob,"connect",{code:started.code},400);
  await link(device,"confirm",{nonce:"wrong"},400);
  await link(other,"confirm",{nonce:requested.pending.nonce},400);
  const pending=await link(device);
  await link(device,"confirm",{nonce:pending.pending.nonce});
  assert.equal((await link(another)).linked,"dev");
  assert.equal((await stats(anna,true)).awarded,0);
  assert.equal((await stats(anna)).balance,4);
  assert.equal((await list(device)).length,2);
  const miniItem=await apply(device,item());
  assert.equal((await stats(anna)).free,0);
  await call("/requests?inbox=1",anna,undefined,403);
  await post("/payments",anna,{requestId:miniItem.id,action:"create"},403);
  const decision=(status,revision)=>({requestId:miniItem.id,status,revision,actionId:randomUUID(),note:"请核对"});
  await post("/requests/actions",owner,decision("rejected",0),201);
  await post("/requests/actions",bob,decision("appealed",1),404);
  await post("/requests/actions",anna,decision("appealed",1),201);
  assert.equal((await stats(anna)).balance,4);
  await link(anna,"unlink");
  assert.equal((await list(another)).length,2);
  assert.equal((await list(device)).length,1);
  assert.equal((await stats(anna)).balance,0);
  assert.equal((await stats(device)).balance,4);
  const second=await link(device,"start");
  db.prepare("UPDATE link_requests SET expires=0").run();
  await link(anna,"connect",{code:second.code},400);
  console.log("PASS consent on both devices, one-use linking, linked history, check-in sharing, appeals, unlink and expiry");

  await post("/account",another,{action:"password",current:"no",password:secret()},400);
  const changed=secret();
  const next=member(await call("/account",anna,{action:"password",current:password,password:changed}));
  await call("/requests",another,undefined,401);
  await call("/requests",anna,undefined,401);
  await login("login","木木01",password,{},401);
  const recover=(await post("/account",next,{action:"recovery",current:changed})).recovery;
  assert.equal(recover.length,39);
  assert.ok(!JSON.stringify(db.prepare("SELECT * FROM accounts").all()).includes(recover));
  const restored=member(await login("reset","木木01",password,{recovery:recover}));
  await login("reset","木木01",password,{recovery:recover},401);
  await call("/requests",next,undefined,401);
  assert.equal((await list(restored)).length,2);
  const end=await call("/account",restored,undefined,200,"DELETE");
  assert.match(end.cookie,/Max-Age=0/);
  await call("/growth",restored,undefined,401);
  assert.equal((await call("/session",owner)).data.isOwner,true);
  for(let i=0;i<10;i++)await login("login","limited",secret(),{},401);
  await login("login","limited",secret(),{},429);
  console.log("PASS password rotation, one-time recovery, session revocation, logout and throttling");
}

async function balances(){
  const midnight=Date.UTC(2027,1,2,16,0,0);
  timeAt(midnight-25_000);
  const dev=randomUUID(),one=await mini(dev),two=await mini(dev);
  const g0=await stats(one);
  assert.equal(g0.today,"2027-02-02");
  assert.equal(g0.nextReset,midnight);
  assert.equal(g0.free,3);
  const all=await Promise.all([one,two,one,two,one].map(user=>stats(user,true)));
  assert.equal(all.reduce((n,r)=>n+r.awarded,0),4);
  assert.equal((await stats(one)).days,1);
  for(let i=0;i<3;i++){
    const record=item();
    const a=await apply(one,record);
    assert.equal(a.growthCost,0);
    assert.deepEqual(await apply(two,record,200),a);
    assert.equal((await stats(one)).free,2-i);
  }
  const fourth={...item(),growthCost:5};
  assert.match((await apply(one,fourth,409)).error,/还差 1 点/);
  assert.equal((await list(one)).length,3);
  assert.equal((await stats(one)).balance,4);
  timeAt(midnight+5000);
  const g2=await stats(two,true);
  assert.equal(g2.today,"2027-02-03");
  assert.equal(g2.awarded,5);
  assert.equal(g2.balance,9);
  await apply(one,item(),409);
  await apply(one,{...fourth,qualityConfirmed:false,speed:166},400);
  assert.equal((await stats(one)).balance,9);
  const attempt=async (record,h)=>fetch(base+"/requests",{method:"POST",headers:{...h,"content-type":"application/json"},body:JSON.stringify(record)});
  const results=await Promise.all([attempt(fourth,one),attempt(fourth,two),attempt(fourth,two)]);
  assert.deepEqual(results.map(x=>x.status).sort(),[200,200,201]);
  for (const r of results) assert.equal((await r.json()).growthCost,5);
  assert.equal((await stats(two)).balance,4);
  assert.equal((await list(one)).length,4);
  let earned=9;
  for(let day=3;day<=15;day++){
    timeAt(midnight+86400000*(day-1)+1000); // Includes one deliberately missed day.
    const current=await stats(day%2?one:two,true);
    assert.equal(current.days,day);
    const gift=Math.min(15,day+3);
    assert.equal(current.awarded,gift);
    assert.equal(current.nextReward,Math.min(15,day+4));
    earned+=gift;
    assert.equal(current.balance,earned-5);
    assert.equal((await stats(one,true)).awarded,0);
  }
  const last=await stats(one);
  assert.equal(last.days,15);
  assert.equal(last.balance,154);
  assert.equal(last.history.length,8);
  console.log("PASS Beijing midnight, concurrent check-ins, third/fourth submission, shortfall, retries, skipped day, rewards through day 15");

  const wx=await mini(randomUUID()),linked=member(await login("register","星星"));
  await stats(linked,true);
  await apply(linked,item()); await apply(wx,item()); await apply(wx,item());
  const pair=await link(wx,"start");
  const req=await link(linked,"connect",{code:pair.code});
  await link(wx,"confirm",{nonce:req.pending.nonce});
  assert.equal((await stats(wx,true)).awarded,0);
  timeAt(midnight+86400000*15+1000);
  assert.equal((await stats(wx,true)).awarded,5);
  const costed=()=>({...item(),growthCost:5});
  const res=await Promise.all([attempt(costed(),linked),attempt(costed(),wx)]);
  assert.deepEqual(res.map(r=>r.status).sort(),[201,409]);
  assert.equal((await stats(wx)).balance,4);
  assert.equal((await stats(linked)).balance,4);
  assert.equal((await stats(linked)).total,4);
  assert.equal((await stats(linked)).history[0].delta,-5);
  await link(wx,"unlink");
  const a=(await stats(linked)).balance,b=(await stats(wx)).balance;
  assert.ok(a>=0 && b>=0 && a+b===4);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
  console.log("PASS linked allowance and concurrent spending, no duplicate debits or negative balances");
}

try {
  await app.prepare();
  server=createServer(app.getRequestHandler());
  server.listen(0,"127.0.0.1"); await once(server,"listening");
  base="http://127.0.0.1:"+server.address().port+"/api";
  await mini(randomUUID());
  db=new DatabaseSync(dbPath);
  await accounts();
  await balances();
  console.log("PASS "+calls+" account and growth HTTP assertions");
} catch(e) {
  console.error(e);process.exitCode=1;
} finally {
  Date.now=realNow;db?.close();
  if(server?.listening){server.closeAllConnections();await new Promise(done=>server.close(done));}
  await app.close();
  rmSync(dir,{recursive:true,force:true});
}
