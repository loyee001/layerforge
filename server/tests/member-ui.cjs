// UI tests run on a random loopback port. No account, charge or application
// in the workshop's own database is touched.
const {chromium}=require("playwright");
const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {once}=require("node:events");
const {randomBytes,randomUUID,createHash}=require("node:crypto");
const {mkdtempSync,mkdirSync,rmSync}=require("node:fs");
const {tmpdir}=require("node:os");
const {join}=require("node:path");
const {DatabaseSync}=require("node:sqlite");
const tmp=mkdtempSync(join(tmpdir(),"dayin-member-ui-"));
const dbPath=join(tmp,"preview.sqlite");
const password=()=>randomBytes(16).toString("hex");
const first=password(),second=password(),third=password(),owner=password();
Object.assign(process.env,{DAYIN_DB_PATH:dbPath,DAYIN_ALLOW_DEV:"1",DAYIN_PAY_MODE:"demo",
  DAYIN_ADMIN_PASSWORD:owner,DAYIN_DEV_OWNER_ID:"",WECHAT_OWNER_ID:"",WECHAT_APP_ID:"",WECHAT_APP_SECRET:"",
  LOYEE_PAY_URL:"",LOYEE_PAY_PROJECT_ID:"",LOYEE_PAY_MCH_ID:"",LOYEE_PAY_SECRET:"",
  NEXT_TELEMETRY_DISABLED:"1",NODE_ENV:"production"});
const next=require("next")({dev:false,dir:process.cwd(),hostname:"127.0.0.1"});
const errors=[];
let server,browser,base,db;
const shot=async (p,name)=>p.screenshot({path:"outputs/"+name+".png",fullPage:!(await p.locator("dialog[open]").count())});
const locator=(p,selector)=>p.locator(selector);
const text=(p,t)=>p.getByText(t,{exact:true});
const button=(p,t)=>p.getByRole("button",{name:t,exact:true});
const visible=async (p,t)=>text(p,t).first().waitFor({state:"visible"});
const press=(p,t)=>button(p,t).click();
const fill=(p,id,value)=>p.locator("#auth-"+id).fill(value);
async function tab(width,context){
  const ctx=context||await browser.newContext({viewport:{width,height:width<600?855:910},locale:"zh-CN"});
  const page=await ctx.newPage();
  page.on("pageerror",e=>errors.push(e.message));
  page.setDefaultTimeout(7500);
  return page;
}
async function fits(p){
  const dims=await p.evaluate(()=>{
    const dialog=document.querySelector("dialog[open]");
    return [document.documentElement.scrollWidth-innerWidth,dialog?dialog.scrollWidth-dialog.clientWidth:0];
  });
  assert.ok(dims.every(d=>d<=1),"horizontal overflow: "+dims.join(","));
}
async function form(p,name,pw,register=false) {
  if(register)await press(p,"立即注册");
  await fill(p,"name",name);
  await fill(p,"password",pw);
  if(register) await fill(p,"confirm",pw);
  await locator(p,".member-form button[type=submit]").click();
}
async function signout(p){
  await p.locator(".member-button").click();
  await press(p,"退出登录");
  await p.locator(".member-button[aria-label=登录]").waitFor();
}
async function layout(){
  await Promise.all([320,390,641,768,821,940,1330].map(async width=>{
    const p=await tab(width);
    try{
      await p.goto(base+"/login");
      await visible(p,"登录造物工坊");
      await fits(p);
      if(width===1330 || width===390) await shot(p,"member-login-"+width);
      await press(p,"立即注册");
      await fits(p);
      await press(p,"返回登录");
      await press(p,"忘记密码？");
      await fits(p);
      await p.locator(".brand").click();
      await p.locator(".daily-button").waitFor();
      await fits(p);
      await p.locator(".member-button").click();
      await p.locator(".account-sheet[open]").waitFor();
      await fits(p);
      await press(p,"立即注册");
      await fits(p);
      if(width===390)await shot(p,"member-register");
    }finally{await p.context().close();}
  }));
  console.log("PASS responsive sign-in, registration and recovery at seven widths from 320 to 1330");
}
async function main(){
  const name="栗子同学";
  const a=await tab(1260);
  await a.goto(base+"/#mine");
  await visible(a,"登录造物工坊");
  await form(a,name,first,true);
  await visible(a,"还没有打印申请");
  await a.locator(".daily-button").click();
  await visible(a,"签到成功，获得 4 点成长值");
  await fits(a);
  await press(a,"关闭窗口");
  const b=await tab(390);
  await b.goto(base+"/login");
  await form(b,name,password());
  await visible(b,"用户名或密码不正确。");
  await form(b,name,first);
  await visible(b,"今日已签到");
  assert.equal(await b.locator(".point-copy b").innerText(),"4");
  await b.locator(".points-summary").click();
  await visible(b,"今天已签到，明天可领 5 点");
  await press(b,"关闭窗口");
  await b.locator(".brand").click();
  await b.locator(".submit").waitFor();
  const add=async (label)=>{
    await b.locator(".agree input").check();
    await b.locator("#name").fill(label);
    await b.locator('.swatch').filter({hasText:"白色"}).click();
    await b.locator(".submit").click();
  };
  for (const label of ["桌牌支架","小象书签","鲸鱼笔筒"]){
    await add(label);
    await visible(b,"申请已提交");
    await press(b,"继续申请");
  }
  await visible(b,"还差 1 点成长值，明天可继续签到。");
  await fits(b);
  await shot(b,"member-shortfall");
  await add("第四件作品");
  await visible(b,"今天已签到，明天可领 5 点");
  assert.match(await b.locator(".account-sheet .member-help").innerText(),/第 12 天起每天领 15 点/);
  await press(b,"关闭窗口");
  await press(a,"刷新");
  await visible(a,"鲸鱼笔筒");
  assert.equal(await a.locator("article.record").count(),3);
  db=new DatabaseSync(dbPath);
  db.prepare("UPDATE daily_checkins SET day='2020-01-12',created_at=?").run(Date.UTC(2020,0,12));
  await b.locator(".points-summary").click();
  await press(b,"立即签到，领取 5 点");
  await visible(b,"签到成功，获得 5 点成长值");
  await press(b,"关闭窗口");
  await b.locator(".submit").click();
  await visible(b,"确认使用 5 点成长值？");
  await fits(b);
  await shot(b,"member-debit-confirm");
  await press(b,"取消");
  assert.equal(await b.locator("#name").inputValue(),"第四件作品");
  assert.equal(await b.locator(".point-copy b").innerText(),"9");
  await b.locator(".submit").click();
  await press(b,"确认提交");
  await visible(b,"申请已提交");
  await b.locator(".success a").click();
  await visible(b,"第四件作品");
  await visible(b,"网页 · 已用 5 点成长值");
  await b.locator(".points-summary").click();
  await b.locator(".growth-history summary").click();
  await visible(b,"-5");
  await fits(b);
  await press(b,"关闭窗口");
  assert.equal(await b.locator(".point-copy b").innerText(),"4");
  console.log("PASS same account on two independent browsers, check-in, first three, shortfall, cancel and debit, history");

  const c=await tab(1260,a.context());
  await c.goto(base+"/#mine");
  await visible(c,"第四件作品");
  await signout(a);
  await visible(c,"登录造物工坊");
  assert.equal(await c.locator("article.record").count(),0);
  await form(c,"另一位用户",password(),true);
  await visible(c,"还没有打印申请");
  await visible(a,"还没有打印申请");
  await signout(c);
  await visible(a,"登录造物工坊");
  await form(a,name,first);
  await visible(a,"第四件作品");
  await a.locator(".member-button").click();
  await press(a,"修改密码");
  await fill(a,"current",first);
  await fill(a,"password",second);
  await fill(a,"confirm",second);
  await press(a,"确认修改");
  await visible(a,"密码已更新。其他浏览器已退出，请重新生成找回码。");
  await press(b,"刷新");
  await visible(b,"登录造物工坊");
  assert.equal(await b.locator("article.record").count(),0);
  await press(a,"生成找回码");
  await fill(a,"current",second);
  await press(a,"生成找回码");
  const recovery=await a.locator(".recovery-value").innerText();
  await press(a,"关闭窗口");
  await signout(a);
  await press(a,"忘记密码？");
  await fill(a,"name",name);
  await fill(a,"recovery",recovery);
  await fill(a,"password",third);
  await fill(a,"confirm",third);
  await press(a,"重设密码并登录");
  await visible(a,"第四件作品");
  console.log("PASS cross-tab signout, second account isolation, password change and recovery");

  const old=randomBytes(32).toString("hex"),id=randomUUID();
  db.prepare("INSERT INTO users VALUES(?,?,?)").run(id,"web",createHash("sha256").update("web:"+old).digest("hex"));
  db.prepare("INSERT INTO print_requests(id,user_id,name,color,speed,created_at,rules_version,quality_confirmed) VALUES (?,?,?,?,?,?,?,?)")
    .run(randomUUID(),id,"旧浏览器里的作品","薄荷绿",66,new Date().toISOString(),"prior",0);
  await a.evaluate(key=>localStorage.setItem("dayin:guest:v2",key),old);
  await a.reload();
  await a.locator(".legacy-hint").click();
  await press(a,"确认导入我的申请");
  await visible(a,"已导入，请到「我的申请」查看。");
  await press(a,"关闭窗口");
  await visible(a,"旧浏览器里的作品");
  assert.equal(await a.evaluate(()=>localStorage.getItem("dayin:guest:v2")),null);
  const api=async(path,data,token)=>{
    const resp=await fetch(base+"/api"+path,{method:"POST",headers:{"content-type":"application/json",
      ...(token?{authorization:"Bearer "+token}:{})},body:JSON.stringify(data)});
    assert.equal(resp.status,200);
    return resp.json();
  };
  const {token}=await api("/session",{devId:randomUUID()});
  const {code,pending}=await api("/link",{action:"start"},token);
  await a.locator(".member-button").click();
  await press(a,"关联微信小程序");
  await a.locator("#pair-code").fill(code);
  await press(a,"发送关联请求");
  await visible(a,"取消关联请求");
  await api("/link",{action:"confirm",nonce:pending.nonce},token);
  await visible(a,"关联成功，两端可共同查看申请和成长值。");
  await press(a,"解除关联");
  await press(a,"确认解除关联");
  await visible(a,"已解除关联，原申请仍保留在提交它的账号里。");
  await press(a,"关闭窗口");
  await a.goto(base+"/inbox");
  await a.locator("#operator-pw").fill(owner);
  await press(a,"进入审核后台");
  await visible(a,"第四件作品");
  const card=a.locator(".record").filter({hasText:"第四件作品"});
  assert.match(await card.innerText(),/栗子同学/);
  await fits(a);
  await press(a,"退出");
  await a.locator("#operator-pw").waitFor();
  await a.goto(base+"/#mine");
  await visible(a,"第四件作品");
  await fits(a);
  console.log("PASS browser import, pairing and unlink, operator attribution, independent logout");
  assert.deepEqual(errors,[]);
}
(async()=>{
  mkdirSync("outputs",{recursive:true});
  try {
    await next.prepare();
    server=createServer(next.getRequestHandler());
    server.listen(0,"127.0.0.1");await once(server,"listening");
    base="http://127.0.0.1:"+server.address().port;
    browser=await chromium.launch({channel:"chrome",headless:true,args:["--enable-unsafe-swiftshader"]});
    await layout();await main();
  } finally {
    db?.close(); await browser?.close();
    if(server?.listening){server.closeAllConnections();await new Promise(r=>server.close(r));}
    await next.close();rmSync(tmp,{recursive:true,force:true});
  }
})().catch(error=>{console.error(error);process.exitCode=1});
