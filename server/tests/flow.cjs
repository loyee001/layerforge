// Set NODE_PATH to a Playwright installation before running against the local preview.
const {chromium}=require("playwright");
const assert=require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const { once } = require("node:events");
const { createServer } = require("node:http");
const dir=fs.mkdtempSync(require("node:path").join(require("node:os").tmpdir(),"dayin-ui-"));
const password=crypto.randomBytes(24).toString("hex");
Object.assign(process.env,{
  NODE_ENV:"production",NEXT_TELEMETRY_DISABLED:"1",DAYIN_ADMIN_PASSWORD:password,DAYIN_ALLOW_DEV:"1",
  DAYIN_PAY_MODE:"demo", DAYIN_DB_PATH:dir+"/ui.sqlite", WECHAT_APP_ID:"",WECHAT_APP_SECRET:"",
  LOYEE_PAY_URL:"",LOYEE_PAY_PROJECT_ID:"",LOYEE_PAY_SECRET:"",LOYEE_PAY_MCH_ID:""
});
let base;
const offline=true;
const happy=async (browser,width)=>{
 const page=await browser.newPage({viewport:{width,height:width<720?844:880},locale:'zh-CN'});
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 page.setDefaultTimeout(6000);
 const $=sel=>page.locator(sel);
 const choose=pct=>page.getByRole('button',{name:new RegExp('^'+pct+'%')});
 const selected=async pct=>assert.equal(await choose(pct).getAttribute('aria-pressed'),'true');
 const path='outputs/'+width;
 try {
 await page.goto(base,{waitUntil:'domcontentloaded',timeout:30000});
 await $('.stage canvas').first().waitFor({timeout:20000});
 assert.equal(await $('input[type=file]').count(),0);
 assert.equal(await $('#name').isDisabled(),true);
 assert.equal(await $('.submit').isDisabled(),true);
 assert.equal(await $('.speeds button').count(),4);
 assert.equal(await $('.swatch').count(),3);
 assert.equal(await $('.material-options input:checked').inputValue(),'PLA');
 assert.equal(await $('.material-options label:not(.available) input:disabled').count(),3);
 await selected(100);
 await $('.agree a').click();
 await $('.rules-index').waitFor();
 assert.equal(await $('.rules-index a').count(),100);
 assert.equal(await $('.rules-text article').count(),100);
 assert.equal(await $('.rules-agree').isDisabled(),true);
 await $('.rules-search input').fill('124%');
 await $('.rules-index a[href="#rule-54"]').click();
 await $('#rule-54[data-active=true]').waitFor();
 assert(await $('#rule-54').evaluate(el=>{const r=el.getBoundingClientRect();return r.y>0&&r.bottom<innerHeight;}));
 await page.screenshot({path:path+'-rules.png'});
 await $('.rules-bar a').click();
 await $('.rules-search input').fill('');
 await $('.rules-index a').last().click();
 await $('#rule-100[data-active=true]').waitFor();
 await $('.rules-footer input').check();
 await $('.rules-agree').click();
 assert.equal(await $('.agree input').isChecked(),true);
 await $('.submit').click();
 assert.match(await $('.error').textContent(),/名称/);
 await $('#name').fill('小恐龙笔筒');
 await $('.submit').click();
 assert.match(await $('.order .error').innerText(),/至少选择一种/);
 for (const tone of ['黄色','白色','黑色','白色']) await $('.swatch').filter({hasText:tone}).click();
 assert.equal(await $('.swatch input:checked').count(),2);
 assert.equal(await $('.material-options input:enabled').count(),1);
 await choose(66).click(); await selected(66);
 assert.equal(await $('.warning').isVisible(),false);
 await choose(124).click();
 await $('.warning[open]').waitFor();
 assert.match(await $('.warning').textContent(),/可能影响打印质量/);
 await page.screenshot({path:path+'-quality.png'});
 await $('.warning .secondary').click();
 await selected(66);
 await choose(124).click();
 await $('.warning .primary').click();
 await selected(124);
 await choose(166).click();
 await $('.warning[open]').waitFor();
 await page.keyboard.press('Escape');
 await selected(124);
 await choose(166).click();
 await $('.warning .primary').click();
 await selected(166);
 await $('.agree input').uncheck();
 assert.equal(await $('#name').isDisabled(),true);
 assert.equal(await $('.submit').isDisabled(),true);
 await $('.agree input').check();
 await $('button[aria-label="放大预览"]').click();
 await $('.big[open] canvas').waitFor();
 await $('button[aria-label="退出放大"]').click();
 await page.screenshot({path:path+'-selected.png',fullPage:true});
 if(offline){
   await $('.submit').click();
   await $('.account-sheet[open] #auth-name').waitFor();
   await page.getByText('立即注册',{exact:true}).click();
   const memberPass=crypto.randomBytes(20).toString('hex');
   await $('#auth-name').fill('小工匠'+width);
   await $('#auth-password').fill(memberPass);
   await $('#auth-confirm').fill(memberPass);
   await $('.member-form button[type=submit]').click();
   await page.getByText('还可免费申请 3 次',{exact:true}).waitFor();
   assert.equal(await $('#name').inputValue(),'小恐龙笔筒');
   await selected(166);
   await $('.daily-button').click();
   await page.getByText('签到成功，获得 4 点成长值').waitFor();
   await page.screenshot({path:path+'-checkin.png'});
   await $('.account-sheet .close').click();
   const post = page.waitForResponse(r=>r.url().includes('/api/requests')&&r.request().method()==='POST');
   await $('.submit').click();
   const reply=await post;
   const data=await reply.json();
   assert.equal(reply.status(),201,JSON.stringify(data));
   assert.equal(data.speed,166);
   assert.deepEqual(data.colors,['黑色','黄色']);
   assert.equal(data.material,'PLA');
   assert.equal(data.growthCost,0);
   await $('.success[open]').waitFor();
   await $('.success a').click();
   await $('.record h2').first().waitFor();
   assert.equal(await $('.record h2').first().textContent(),'小恐龙笔筒');
   await page.reload();
   await $('.record h2').first().waitFor();
   assert.equal(await $('.record h2').count(),1);
   await $('.brand').click();
   await $('#name').waitFor();
   assert.equal(await $('#name').isDisabled(),true);
 }
 await page.goto(base+'/inbox');
 await $('#operator-pw').waitFor({timeout:18000});
 assert.equal(await $('.record').count(),0);
 assert.deepEqual(errors,[]);
 console.log('PASS: form, consent, speed, preview, rules, inbox, width',width);
 }catch(e){console.log(errors); await page.screenshot({path:path+'-error.png'});throw e}
 finally { await page.close(); }
};
// Use the real native page JS, replacing only the WeChat platform transport/controls.
function mini() {
  const app={globalData:{}}, storage=new Map();
  const settings=require("../../miniprogram/config.js");
  settings.apiBase=base+"/api"; settings.devSession=true; settings.workshop=false;
  let form;
  global.getApp=()=>app;
  global.Page=page=>{form=page;};
  global.wx={
    getDeviceInfo:()=>({platform:"devtools"}),
    getStorageSync:k=>storage.get(k),setStorageSync:(k,v)=>storage.set(k,v),
    switchTab(){},pageScrollTo(){},
    showModal(options){options.success?.({confirm:true}); options.complete?.();},
    async request(options){
      assert(options.url.startsWith(base+"/api/"));
      try {
        const r=await fetch(options.url,{method:options.method,headers:options.header,body:JSON.stringify(options.data)});
        options.success({statusCode:r.status,data:await r.json()});
      } catch(e){options.fail(e);}
    }
  };
  require("../../miniprogram/pages/apply/index.js");
  const mine=require("../../miniprogram/lib/queue.js")(false);
  for(const target of [form,mine]) target.setData=function(values) {
    for (const [key,value] of Object.entries(values)) {
      const parts=key.split("."),leaf=parts.pop();
      parts.reduce((obj,k)=>obj[k],this.data)[leaf]=value;
    }
  };
  mine.visible=true; mine.expanded=new Set();
  return {form,mine};
}

async function cross(browser) {
 const ctx=await browser.newContext({viewport:{width:1300,height:870},locale:"zh-CN"});
 const owner=await ctx.newPage();
 const errors=[]; owner.on("pageerror",e=>errors.push(e.message));
 owner.setDefaultTimeout(12500);
 const shot=async name=>owner.screenshot({path:"outputs/"+name+".png",fullPage:true});
 await owner.goto(base+"/inbox");
 await owner.locator("#operator-pw").waitFor();
 await shot("login");
 await owner.locator("#operator-pw").fill(password);
 await owner.locator(".operator button[type=submit]").click();
 await owner.locator(".sync").waitFor();
 const {form,mine}=mini(),name="桌面收纳筒";
 const tap=dataset=>({currentTarget:{dataset}});
 await form.onShow();await form.signIn();form.onHide();
 form.toggleAgreement();form.editName({detail:{value:name}});
 form.pickColor(tap({name:"黄色"}));form.pickSpeed(tap({speed:124}));
 await form.submit();
 assert(!form.data.error,form.data.error);
 const card=owner.locator("article.record").filter({hasText:name});
 await card.waitFor();
 assert.match(await card.innerText(),/124%/);
 await shot("received");
 await card.locator(".no").click();
 await owner.locator("#review-note").fill("请说明高度。");
 await owner.locator("dialog.decision button[type=submit]").click();
 await card.getByText("未通过",{exact:true}).waitFor();
 await mine.load("show");
 assert(mine.data.rows[0].canAppeal);
 const id=mine.data.rows[0].id;
 mine.open(tap({id,status:"appealed"}));
 mine.input({detail:{value:"希望高 8 厘米。"}});
 await mine.confirm();assert(!mine.data.editingError,mine.data.editingError);
 await card.getByText("申诉待复审",{exact:true}).waitFor();
 await card.locator("summary").click();
 await card.locator(".yes").click();
 const price=owner.locator("#price");await price.fill("0.001");
 await owner.locator("dialog.decision button[type=submit]").click();
 await owner.locator("dialog.decision .error").waitFor();
 await price.fill("6.50");
 await owner.locator("#review-note").fill("尺寸已确认。");
 await shot("quote");
 await owner.locator("dialog.decision button[type=submit]").click();
 await card.getByText("模拟 · 待付款",{exact:true}).waitFor();
 await mine.load("show");
 assert.equal(mine.data.rows[0].amountFen,650);
 await mine.payment(tap({id,action:"pay"}));
 await card.getByText("模拟 · 已付款",{exact:true}).waitFor();
 await mine.load("show");assert.equal(mine.data.rows[0].payStatus,"paid");
 assert.equal(mine.data.rows[0].events.length,4);
 await shot("paid");
 for(const width of [932,720,390,320]){
   await owner.setViewportSize({width,height:880});
   assert(await owner.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),String(width));
   if(width===390)await shot("paid-mobile");
 }
 await owner.getByRole("button",{name:"退出",exact:true}).click();
 await owner.locator("#operator-pw").waitFor();
 assert.equal(await owner.locator("article.record").count(),0);
 assert.deepEqual(errors,[]);
 await ctx.close();
 console.log("PASS isolated native client -> running Next.js -> automatic browser delivery -> rejection -> appeal -> quote -> simulated payment -> automatic receipt -> logout");
}
(async()=>{
 fs.mkdirSync("outputs",{recursive:true});
 const app=require("next")({dev:false,dir:process.cwd(),hostname:"127.0.0.1"});
 let server,browser;
 try {
   await app.prepare();
   server=createServer(app.getRequestHandler());server.listen(0,"127.0.0.1");
   await once(server,"listening"); base="http://127.0.0.1:"+server.address().port;
   browser=await chromium.launch({channel:"chrome",headless:true,args:["--enable-unsafe-swiftshader"]});
   await Promise.all([happy(browser,1400),happy(browser,390)]);
   await cross(browser);
 } finally {
   await browser?.close();
   if(server){server.closeAllConnections();server.close()}
   await app.close();
   fs.rmSync(dir,{recursive:true,force:true});
 }
})().catch(e=>{console.error(e);process.exitCode=1});
