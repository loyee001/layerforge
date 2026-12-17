"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { BookOpen, CircleCheck, Check, Gauge, Disc3, Palette, Send, TriangleAlert, X, Box, UserRound, PackageOpen, CalendarCheck2 } from "lucide-react";
import { colors, speeds, swatches, materials, type Color, type PrintRequest } from "./catalog";
import { memberFetch, useMember, useGrowth, type Member } from "./web-session";
import { Profile, Sheet, SignIn } from "./member";
import { GrowthBar, GrowthSheet } from "./growth";
import { Records, ticket } from "./records";
import { Preview } from "./preview";
import Artwork, { Dial } from "./art";
import Rules from "./rules";

type Speed = typeof speeds[number];
const speedNames = ["慢速","标准","快速","极速"];
const isRules = (hash:string) => /^#(rules|rule-([1-9]\d?|100))$/.test(hash);

export default function Studio({inbox=false,loginPage=false}: {inbox?:boolean;loginPage?:boolean}) {
  const session=useMember(!inbox);
  const user=session.user;
  const id=user?.userId;
  const rewards=useGrowth(id,session.version);
  const growth=rewards.info;
  const [popup,setPopup]=useState<"login"|"account"|"import"|"daily"|"cost"|"">("");
  const [award,setAward]=useState(0);
  const loginFor=useRef<"draft"|"daily"|"general">("general");
  const lastUser=useRef<string>("");
  const [section, setSection] = useState("apply");
  const [rules, setRules] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [name, setName] = useState("");
  const [selected, setSelected] = useState<Color[]>([]);
  const [speed, setSpeed] = useState<Speed>(100);
  const [pending, setPending] = useState<Speed | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState<PrintRequest | null>(null);
  const warning = useRef<HTMLDialogElement>(null);
  const success = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const retry = useRef({key:"",id:""});
  const apply = section === "apply" && !inbox && !loginPage;
  const showSignIn=!inbox && !apply && user===null;
  useEffect(()=>{
    if (user===undefined) return;
    if (lastUser.current && lastUser.current!==id) {
      setName("");setAccepted(false);setSpeed(100);setSelected([]);setReceipt(null);
      setPending(null);setMessage("");setPopup("");setAward(0);
      retry.current={key:"",id:""};
      warning.current?.close();
      success.current?.close();
    }
    lastUser.current=id||"";
    if (loginPage && id) window.location.replace("/#mine");
  },[id,user,loginPage]);
  function loggedIn(member:Member){
    session.changed(member);
    setPopup(loginFor.current==="daily"?"daily":"");
    if (loginFor.current==="draft") {
      requestAnimationFrame(()=>document.querySelector<HTMLButtonElement>(".submit")?.focus());
    }
    loginFor.current="general";
    setMessage("");
  }
  function login(reason:"general"|"draft"|"daily"){
    loginFor.current=reason;
    setPopup("login");
  }
  async function sign(){
    const result=await rewards.sync(true);
    if(result)setAward(result.awarded);
  }
  function daily(claim=false){
    setAward(0);
    if (!user) return login("daily");
    setPopup("daily");
    if (claim) void sign();
    else void rewards.sync();
  }
  useEffect(() => {
    function changePage() {
      const hash = window.location.hash;
      setRules(isRules(hash));
      if (!isRules(hash)) {
        setSection(hash === "#mine" ? "mine" : "apply");
        window.scrollTo(0, 0);
      }
    }
    changePage();
    window.addEventListener("hashchange",changePage);
    return ()=>window.removeEventListener("hashchange",changePage);
  }, []);
  function exitRules(agree:boolean) {
    if (agree) setAccepted(true);
    setRules(false);
    window.history.replaceState(null,"",inbox ? "/inbox" : loginPage?"/login":(apply ? "/" : "/#mine"));
    if (agree && apply) requestAnimationFrame(()=>input.current?.focus({preventScroll:true}));
  }
  function chooseSpeed(next:Speed) {
    if (next === speed || !accepted) return;
    if (next > 100) {
      setPending(next);
      warning.current?.showModal();
    } else setSpeed(next);
  }
  async function submit(event:FormEvent) {
    event.preventDefault();
    if (!accepted || busy || pending !== null) return;
    if (!name.trim()) {
      input.current?.focus();
      setMessage("请填写你想打印的物品名称。");
      return;
    }
    if (!selected.length) {
      setMessage("请至少选择一种打印颜色。");
      document.querySelector<HTMLInputElement>(".swatch input")?.focus();
      return;
    }
    if(!user)return login("draft");
    if (!growth) return daily();
    if (growth.cost) {
      if (growth.balance<growth.cost) return daily();
      setPopup("cost");
      return;
    }
    await sendRequest(0);
  }
  async function sendRequest(growthCost:number){
    if(!id || !accepted || !name.trim() || !selected.length || busy)return;
    setPopup("");
    const body = { name:name.trim(), material:"PLA", colors:selected, speed, rulesAccepted:accepted, qualityConfirmed:speed > 100,growthCost };
    const key = JSON.stringify([id,name.trim(),"PLA",selected,speed]);
    setBusy(true);
    setMessage("");
    try {
      if (retry.current.key !== key) retry.current = { key, id:crypto.randomUUID() };
      const response = await memberFetch(id,"/api/requests", {
        method:"POST", headers:{"Content-Type":"application/json"},
        body:JSON.stringify({...body,id:retry.current.id}),
      });
      const record = await response.json() as PrintRequest & {error?:string};
      if (!response.ok) {
        setMessage(record.error || "提交失败，请稍后重试。");
        return;
      }
      setReceipt(record);
      retry.current = {key:"",id:""};
      setName("");
      setSelected([]);
      setSpeed(100);
      setAccepted(false);
      success.current?.showModal();
    } catch {
      setMessage("网络连接不稳定，请先到“我的申请”核对记录，未收到时再重试。");
    } finally { setBusy(false);void rewards.sync(); }
  }
  return <>
    <header className="site-head">
      <div className={"wrap topbar"+(inbox?"":" with-member")}>
        <a href="/#apply" className="brand"><img width="36" height="38" alt="" src="/mark.svg"/>造物工坊</a>
        <nav className="main-nav" aria-label="主导航">
          <a href="/#apply" aria-current={apply ? "page":undefined}>打印申请</a>
          <a href="/#mine" aria-current={!inbox && !apply ? "page":undefined}>我的申请</a>
        </nav>
        <a href="#rules" className="guide"><BookOpen size={18}/>规则须知</a>
        <div className="divider"/>
        <a className="avatar" href="/inbox" title="审核申请和处理申诉" aria-current={inbox ? "page":undefined} aria-label="申请审核"><img src="/avatar.svg" width="36" height="36" alt=""/><b className="avatar-label"><span>申请</span>审核</b></a>
        {!inbox && <button type="button" className="member-button" disabled={busy}
          aria-label={user?"我的账号 "+user.username:"登录"}
          onClick={()=>user?setPopup("account"):showSignIn?document.getElementById("auth-name")?.focus():login("general")}>
          <UserRound size={16}/><span>{user?.username||"登录"}</span>{user&&<b>账号</b>}
        </button>}
      </div>
    </header>
    <main className="wrap">
      {!inbox&&user&&session.legacy>0 && <button type="button" className="legacy-hint" onClick={()=>setPopup("import")}>
        <PackageOpen size={18}/>本浏览器有 {session.legacy} 条旧申请 <b>查看导入方式</b></button>}
      {!inbox&&session.error&&<p role="alert" className="member-error">{session.error} <button className="member-link" onClick={()=>session.refresh()}>重试</button></p>}
      {showSignIn ? <SignIn success={loggedIn}/> : apply ? <>
        <div className="hero">
          <div className="hero-text">
            <h1>3D 打印申请</h1>
            <p>网页用于登记申请。如需微信付款，请在小程序提交。</p>
          </div>
          <Artwork/>
        </div>
        <GrowthBar rewards={rewards} loggedIn={!!user} open={daily}/>
        <div className="workspace">
          <form className="panel order" onSubmit={submit} noValidate>
            <div className={'agree' + (accepted ? ' checked':'')}>
              <label><input type="checkbox" checked={accepted} disabled={busy} onChange={event=>{setAccepted(event.target.checked);setMessage("");}}/>我已阅读并同意</label>
              <a href="#rules">《3D 打印规则须知》</a>
              <span>共 100 条</span>
            </div>
            <fieldset className="fields" aria-label="打印申请" disabled={!accepted || busy}>
              <div>
                <label className="field-title" htmlFor="name"><Box/>打印名称</label>
                <div className="name-input">
                  <input ref={input} id="name" type="text" autoComplete="off" placeholder="例如，一只背着书包的小恐龙" value={name}
                    onChange={e=>{setName([...e.target.value].slice(0,80).join(""));setMessage("");}} required/>
                  <span>{[...name].length}/80</span>
                </div>
              </div>
              <fieldset>
                <legend><span className="field-title"><Disc3/>打印耗材</span></legend>
                <div className="material-options">
                  {materials.map(m=><label key={m} className={m==="PLA"?"available":""}>
                    <input type="radio" name="material" value={m} readOnly checked={m==="PLA"} disabled={m!=="PLA"}/>
                    <b>{m}</b><small>{m==="PLA"?"已选择":"暂未开放"}</small>
                  </label>)}
                </div>
              </fieldset>
              <fieldset>
                <legend><span className="field-title"><Palette/>打印颜色<small className="multi-hint">可多选</small></span></legend>
                <div className="swatches">
                  {swatches.map(c => <label key={c} className={"swatch"+(selected.includes(c) ? " chosen":"")}>
                    <input type="checkbox" name="color" value={c} checked={selected.includes(c)} onChange={()=>{
                      setSelected(prev=>swatches.filter(item=>item===c?!prev.includes(item):prev.includes(item)));
                      setMessage("");
                    }}/>
                    <span className="chip" style={{background:colors[c]}}>{selected.includes(c) ? <Check size={18} strokeWidth={3} color={c==="黑色"?"white":"#243831"}/> : null}</span>
                    <span>{c}</span>
                  </label>)}
                </div>
              </fieldset>
              <fieldset>
                <legend><span className="field-title"><Gauge/>打印速度</span></legend>
                <div className="speeds">
                  {speeds.map((s,i)=><button key={s} type="button" aria-pressed={s===speed} onClick={()=>chooseSpeed(s)}>
                    <Dial index={i}/><span><b>{s}%</b><small>{speedNames[i]}</small></span>
                    {speed === s ? <Check className="chosen-check" size={16} strokeWidth={3}/> : null}
                  </button>)}
                </div>
              </fieldset>
              <div>
                {message && <p className="error" role="alert">{message}</p>}
                {growth && growth.cost>growth.balance && <div className="shortfall">还差 {growth.cost-growth.balance} 点成长值，{growth.checked?"明天可继续签到。":"可以先签到领取奖励。"}</div>}
                <button type="submit" className="primary submit">
                  {growth&&growth.balance<growth.cost?<CalendarCheck2 size={19}/>:<Send size={19}/>}
                  {busy?"正在提交…":!user?"登录后提交":!growth?"查看成长值":growth.cost===0?"提交申请 · 免成长值":
                    growth.balance<growth.cost?(growth.checked?"查看签到进度":"去签到"):"提交申请 · 5 点成长值"}
                </button>
              </div>
            </fieldset>
          </form>
          <Preview name={name.trim()} selected={selected} speed={speed}/>
        </div>
      </> : inbox ? <Records inbox/> : id ? <>
        <div className="mine-growth"><GrowthBar rewards={rewards} loggedIn open={daily}/></div>
        <Records key={id+"-"+session.version} inbox={false} memberId={id}/>
      </> : <p role="status" className="checking-session">正在读取账号…</p>}
    </main>
    {popup==="login"&&!user&&<SignIn success={loggedIn} close={()=>setPopup("")} hasDraft={!!name.trim()}/>}
    {(popup==="account"||popup==="import") && user&&<Profile session={session} user={user} initial={popup==="import"?"import":"home"} close={()=>setPopup("")}/>}
    {popup==="daily"&&user&&<GrowthSheet rewards={rewards} close={()=>setPopup("")} award={award} sign={sign}/>}
    {popup==="cost"&&user&&growth&&<Sheet title="确认使用成长值" close={()=>setPopup("")}>
      <h2>确认使用 5 点成长值？</h2>
      <p>提交「{name.trim()}」后，成长值将从 {growth.balance} 点变为 {Math.max(0,growth.balance-5)} 点。提交成功即扣除，申诉不再扣点。</p>
      <div className="pop-actions">
        <button className="secondary" onClick={()=>setPopup("")}>取消</button>
        <button className="primary" onClick={()=>sendRequest(5)} disabled={busy||growth.balance<5||growth.cost!==5}>确认提交</button>
      </div>
    </Sheet>}
    {rules && <Rules onClose={()=>exitRules(false)} onAgree={()=>exitRules(true)} accepted={accepted}/>}
    <dialog ref={warning} className="pop warning" aria-labelledby="quality" aria-describedby="risk" onClose={()=>setPending(null)}>
      <button type="button" aria-label="关闭提示" className="icon-button close" onClick={()=>warning.current?.close()}><X/></button>
      <div className="warning-icon"><TriangleAlert size={28}/></div>
      <h2 id="quality">确认使用 {pending}% 的打印速度？</h2>
      <p id="risk">提高速度可能影响打印质量，表面纹理和细节可能不够清晰。</p>
      <div className="pop-actions">
        <button type="button" className="secondary" onClick={()=>warning.current?.close()}>取消</button>
        <button type="button" className="primary" onClick={()=>{if (pending) setSpeed(pending);warning.current?.close();}}>确认使用</button>
      </div>
    </dialog>
    <dialog ref={success} className="pop success" aria-labelledby="submitted">
      <div className="success-icon"><CircleCheck size={32}/></div>
      <h2 id="submitted">申请已提交</h2>
      {receipt && <>
        <p>{receipt.name} · {receipt.material} · {receipt.color} · {receipt.speed}%</p>
        <strong>申请编号　{ticket(receipt)}</strong>
        <p>{receipt.growthCost?"已扣除 5 点成长值。":"本次申请免成长值。"}登录同一账号，在「我的申请」里查看审核结果或发起申诉。</p>
      </>}
      <div className="pop-actions">
        <button type="button" className="secondary" onClick={()=>success.current?.close()}>继续申请</button>
        <a className="primary" href="/#mine" onClick={()=>success.current?.close()}>我的申请</a>
      </div>
    </dialog>
  </>;
}
