// Real Next.js + SQLite, real Mini Program page handlers, disposable identities.
// The transport shim below emulates wx.request, not the WeChat rendering engine.
import assert from "node:assert/strict";
import {randomUUID,randomBytes,scryptSync} from "node:crypto";
import {mkdtempSync,rmSync} from "node:fs";
import {createRequire} from "node:module";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {createServer} from "node:http";
import {once} from "node:events";
import next from "next";
const require=createRequire(import.meta.url);
const dir=mkdtempSync(join(tmpdir(),"layerforge-"));
const seed=randomBytes(20).toString("base64url");
const salt=randomBytes(16);
const digest=scryptSync(seed,salt,32,{N:32768,r:8,p:3,maxmem:64*1024*1024});
const encoded=["scrypt-v1",salt.toString("hex"),digest.toString("hex")].join("$");
Object.assign(process.env,{NODE_ENV:"production",NEXT_TELEMETRY_DISABLED:"1",
  LAYERFORGE_SYNC_ORIGIN:"",LAYERFORGE_PREVIEW:"",LAYERFORGE_ADMIN_HASH:Buffer.from(encoded).toString("base64url"),
  DAYIN_ALLOW_DEV:"0",DAYIN_DB_PATH:join(dir,"test.sqlite"),DAYIN_PAY_MODE:"off",DAYIN_ADMIN_PASSWORD:randomUUID()});
const app=next({dev:false,dir:fileURLToPath(new URL("..",import.meta.url)),hostname:"127.0.0.1"});
await app.prepare();
const server=createServer(app.getRequestHandler());
server.listen(0,"127.0.0.1");
await once(server,"listening");
const root="http://127.0.0.1:"+server.address().port+"/api/",nativeRoot=root+"mini/";
try {
const client={"x-layerforge-client":"miniprogram"};
async function call(path,body,headers=client,status=200) {
  const native=headers["x-layerforge-client"];
  const response=await fetch((native?nativeRoot:root)+path,{headers:{"Content-Type":"application/json",...headers},
    ...(body?{method:"POST",body:JSON.stringify(body)}:{})});
  let data;
  try {data=await response.json()}catch{throw Error("Invalid result for "+path+" status "+response.status)}
  assert.equal(response.status,status,path+" "+(data?.error||""));
  if(native) assert.equal(response.headers.get("set-cookie"),null);
  const cookie=response.headers.get("set-cookie")?.split(";")[0];
  if(!native) assert.equal(data?.token,undefined);
  assert.ok(!JSON.stringify(data).includes(seed));
  const auth=data?.userId && {"x-dayin-account":data.userId,...(native?{...client,"x-layerforge-session":data.token}:{cookie})};
  return {data,auth};
}
const login=(username,password,native=true,status=200)=>call("account",{action:"login",username,password},native?client:{},status);

await call("account",{action:"register",username:"ＡＤＭＩＮ",password:randomUUID()},client,400);
await call("account",{action:"login",username:"admin",password:seed},{...client,origin:"https://other.invalid"},403);
const {auth:a,data:admin}=await login("admin",seed);
await call("session",null,client,404);
await call("team",null,{...client,cookie:"dayin_member="+a["x-layerforge-session"],"x-dayin-account":admin.userId},401);
await call("growth",null,{cookie:"dayin_member="+a["x-layerforge-session"],"x-dayin-account":admin.userId},401);
assert.equal(admin.role,"admin");assert.equal(admin.isOwner,true);
const user="账号"+randomUUID().slice(0,8), password=randomUUID();
const {data:child}=await call("team",{action:"create",username:user,password},a,201);
const {auth:w}=await login(user,password,false), {auth:n,data:who}=await login(user,password);
assert.equal(w["x-dayin-account"],who.userId); assert.equal(who.role,'child');assert.equal(who.isOwner,false);
await call("team",{action:"create",username:user,password},a,409);
await call("team",{action:"create",username:"测试用户",password,role:"admin"},a,400);
await call("team",{action:"disable",id:admin.userId},a,404);
await call("team",null,n,403);
await call("team",{action:"disable",id:admin.userId},n,403);
await call("requests?filter=all&inbox=1",null,n,403);
await call("team",null,{...client,cookie:w.cookie,"x-dayin-account":who.userId},401);
await call("team",null,{...a,"x-dayin-account":who.userId},401);
const {data:someone}=await call("account",{action:"register",username:user+"新",password},client);
await call("team",{action:"reset",id:someone.userId,password},a,404);
const list=(await call("team",null,a)).data.rows;assert.ok(list.some(r=>r.id===child.id&&r.disabled===0));
assert.ok(!list.some(r=>r.id===someone.userId));assert.ok(!JSON.stringify(list).includes("hash"));
console.log("PASS admin provisioning, scoped child creation, no role escalation and independent browser/native sessions");
const rewards=await Promise.all([call("growth",{},n),call("growth",{},w)]);
assert.equal(rewards.reduce((s,r)=>s+r.data.awarded,0),4);
assert.deepEqual((await call("growth",null,w)).data,(await call("growth",null,n)).data);
const request={name:"跨端测试",material:"PLA",colors:["黑色","黄色"],speed:124,rulesAccepted:true,id:randomUUID(),growthCost:0};
await call("requests",request,n,400);
for(const bad of [{material:"PETG"},{material:"TPU"},{material:"ABS"},{material:null},{colors:[]},{colors:["黑色","黑色"]},{colors:["白色","绿色"]},{colors:["天空蓝"]}]) {
  await call("requests",{...request,qualityConfirmed:true,...bad},n,400);
}
const multi=await call("requests",{...request,qualityConfirmed:true},n,201);
assert.equal(multi.data.material,"PLA");assert.deepEqual(multi.data.colors,["黑色","黄色"]);
await call("requests",{...request,colors:["黄色","黑色"],qualityConfirmed:true},n,200);
await call("requests",{...request,colors:["白色"],qualityConfirmed:true},n,409);
assert.equal((await call("growth",null,n)).data.free,2);
const lookup=async(h,inbox=false)=>(await call("requests?filter=all"+(inbox?"&inbox=1":""),null,h)).data.rows.find(x=>x.id===request.id);
assert.equal((await lookup(a,true)).applicantName,user);
assert.deepEqual((await lookup(a,true)).colors,["黑色","黄色"]);assert.equal((await lookup(w)).material,"PLA");
assert.equal((await lookup(w)).status,"pending");
assert.equal((await lookup(w)).source,"mini");
const act=(auth,status,revision,note,code=201)=>call("requests/actions",{actionId:randomUUID(),requestId:request.id,status,revision,note},auth,code);
await act(n,"approved",0,"",403);
await act(a,"rejected",0,"请补充用途");
await act(w,"appealed",1,"课程示范");
assert.equal((await lookup(n)).status,"appealed");
await act(a,"approved",2,"可以制作");
assert.equal((await lookup(w)).status,"approved");
assert.equal((await lookup(n)).events.length,3);
console.log("PASS shared check-in, confirmation, review, appeal and re-review with preserved history");
await call("team",{action:"disable",id:child.id},a);
await call("growth",null,n,401);await call("growth",null,w,401);
await login(user,password,true,401);await login(user,password,false,401);
await call("team",{action:"enable",id:child.id},a);
await call("growth",null,n,401);
const {auth:x}=await login(user,password);const {auth:y}=await login(user,password,false);
const secret=(await call("account",{action:"recovery",current:password},x)).data.recovery;
const newPass=randomUUID();
await call("team",{action:"reset",id:child.id,password:newPass},a);
await call("growth",null,x,401);await call("growth",null,y,401);
await login(user,password,true,401);
await call("account",{action:"reset",username:user,password,recovery:secret},client,401);
const {auth:last}=await login(user,newPass);
assert.equal((await lookup(last)).status,"approved");
assert.equal((await call("growth",null,last)).data.balance,4);
await call("account",{action:"logout"},last);
await call("growth",null,last,401);
await call("account",{action:"logout"},a);
await call("team",null,a,401);
console.log("PASS disable, enable, reset, revoke sessions and recovery code, preserve data, logout");

const settings=require("../../miniprogram/config.js");
Object.assign(settings,{workshop:true,devSession:false,apiBase:nativeRoot.slice(0,-1)});
const appState={globalData:{}};
const navigation=[],dialogs=[];
let allow=true;
global.getApp=()=>appState;
global.getCurrentPages=()=>[{},{}];
global.wx={
  getDeviceInfo:()=>({platform:"devtools"}),
  switchTab:o=>navigation.push(o.url),navigateTo:o=>navigation.push(o.url),
  navigateBack:o=>o.success?.(),setNavigationBarTitle:()=>{},showToast:()=>{},pageScrollTo:()=>{},
  showModal:o=>{dialogs.push(o.title);o.success({confirm:allow});o.complete?.()},
  setStorageSync:()=>assert.fail("must not persist tokens"),login:()=>assert.fail("password flow must not call wx.login"),
  request:async o=>{
    assert(o.url.startsWith(nativeRoot));
    assert(!o.header.Authorization && !o.header.cookie);
    const res=await fetch(o.url,{method:o.method,headers:o.header,body:o.data&&JSON.stringify(o.data),redirect:"error"});
    assert(!res.headers.get("set-cookie"));
    o.success({statusCode:res.status,data:await res.json()});
  }
};
const page=name=>{
  let instance;
  global.Page=p=>{instance=p};
  const id=require.resolve("../../miniprogram/pages/"+name+"/index.js");
  delete require.cache[id];require(id);
  instance.data=structuredClone(instance.data);
  instance.setData=changes=>{
    for(const [key,value] of Object.entries(changes)) {
      const parts=key.split(".");let target=instance.data;
      for(const field of parts.slice(0,-1)) target=target[field];
      target[parts.at(-1)]=value;
    }
    assert(!JSON.stringify(instance.data).includes(seed));
    assert(!instance.data.viewer?.token);
  };
  return instance;
};
const api=require("../../miniprogram/lib/api");
const event=value=>({detail:{value}});
const tap=dataset=>({currentTarget:{dataset}});
const account=page("account"),manager=page("team"),form=page("apply");
await form.onShow();form.signIn();form.onHide();
assert.equal(navigation.at(-1),"/pages/account/index");
account.onLoad();
account.select("login");
await account.submit(event({username:"admin",password:seed}));
assert.equal(navigation.at(-1),"/pages/mine/index");
assert.equal(api.getViewer().isOwner,true);
await manager.onShow();assert.equal(manager.data.authorized,true);
const name="学员"+randomUUID().slice(0,7), initial=randomUUID(), replacement=randomUUID();
manager.edit(tap({}));
await manager.submit(event({username:name,password:initial,confirmation:"wrong"}));
assert.match(manager.data.error,/不一致/);
await manager.submit(event({username:name,password:initial,confirmation:initial}));
manager.search(event(name));
assert.equal(manager.data.shown.length,1);
const id=manager.data.shown[0].id;
await manager.toggle(tap({id}));assert.ok(manager.data.shown[0].disabled);
await manager.toggle(tap({id}));assert.ok(!manager.data.shown[0].disabled);
manager.edit(tap({id}));
await manager.submit(event({password:replacement,confirmation:replacement}));
assert.equal(manager.data.editor,null);
manager.onHide();
await api.logout();
await account.submit(event({username:name,password:replacement}));
assert.equal(api.getViewer().role,"child");
await manager.onShow();assert.equal(manager.data.authorized,false);
assert.equal(manager.data.rows.length,0);
await form.onShow();form.onHide();
await form.checkIn();
assert.equal(form.data.growth.balance,4);
form.toggleAgreement();form.editName(event("卡片支架"));
for(const name of ["白色","黄色","黑色"]) form.pickColor(tap({name}));
allow=false;form.pickSpeed(tap({speed:124}));assert.equal(form.data.speed,100);
allow=true;form.pickSpeed(tap({speed:166}));assert.equal(form.data.speed,166);
await form.submit();assert.equal(form.data.growth.free,2);
assert.match(dialogs.at(-1),/已提交/);
const row=(await api.request("/requests?filter=all")).rows.at(0);
assert.equal(row.source,"mini");
assert.equal(row.speed,166);
assert.equal(row.material,"PLA");assert.deepEqual(row.colors,["黑色","白色","黄色"]);
const {auth:web}=await login(name,replacement,false);
assert.equal((await lookupOwn(web)).id,row.id);
async function lookupOwn(headers){return (await call("requests?filter=all",null,headers)).data.rows[0]}
const {auth:operator}=await login("admin",seed);
await call("requests/actions",{requestId:row.id,actionId:randomUUID(),status:"rejected",revision:0,note:"请说明用途"},operator,201);
const mine=page("mine");
mine.visible=true;mine.expanded=new Set();await mine.load("show");
mine.open(tap({id:row.id,status:"appealed"}));mine.input(event("课堂展示"));mine.visible=false;
await mine.confirm();assert.equal(mine.data.editor,null);
assert.equal((await lookupOwn(web)).status,"appealed");
await api.logout();
await api.login({action:"login",username:"admin",password:seed});
const inbox=page("inbox");
inbox.visible=true;inbox.expanded=new Set();await inbox.load("show");
inbox.open(tap({id:row.id,status:"approved"}));assert.equal(inbox.data.editor.title,"复审通过");
assert.equal(inbox.data.editor.quote,false);
inbox.visible=false;await inbox.confirm();assert.equal(inbox.data.editor,null);
assert.equal((await lookupOwn(web)).status,"approved");
const config=page("account");config.onLoad();
const rotated=randomUUID();
await config.submit(event({current:seed,password:rotated,confirmation:rotated}));
assert.equal(config.data.error,"");assert.equal(api.getViewer().isOwner,true);
await call("team",null,operator,401);
await api.logout();
await login("admin",seed,true,401);
const {auth:renewed}=await login("admin",rotated);
await call("team",null,renewed);
console.log("PASS native pages: admin entry, scoped team, search, reset, login, check-in, application, appeal, final review and seed rotation");
} finally {
  server.closeAllConnections();
  await new Promise(resolve=>server.close(resolve));
  await app.close();
  rmSync(dir,{recursive:true,force:true});
}
