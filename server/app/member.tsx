import {useEffect, useRef, useState, type FormEvent, type ReactNode} from "react";
import {ArrowLeft, ArrowRight, CalendarCheck2, Check, ChevronRight, CircleUserRound, Copy, Eye, EyeOff, KeyRound, Link2, LockKeyhole, LogOut, PackageOpen, ShieldCheck, UserRound, X} from "lucide-react";
import {call,type Member,type Session} from "./web-session";
import Artwork from "./art";
import "./member.css";

export function Sheet({title,children,close,locked=false}:{title:string;children:ReactNode;close:()=>void;locked?:boolean}){
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const item=dialog.current!;
    item.showModal();
    return ()=>item.close();
  },[]);
  return <dialog className="pop account-sheet" ref={dialog} aria-label={title} onCancel={e=>{e.preventDefault();if(!locked)close();}}>
    <button type="button" className="icon-button close" disabled={locked} aria-label="关闭窗口" onClick={close}><X/></button>
    {children}
  </dialog>;
}

function Password({name,label,auto="new-password",tip="8～128 个字符"}:{
  name:string;label:string;auto?:string;tip?:string
}){
  const [show,setShow]=useState(false);
  return <div className="member-field">
    <label htmlFor={"auth-"+name}>{label}</label>
    <div className="key-input">
      <LockKeyhole size={18}/><input name={name} id={"auth-"+name} required type={show?"text":"password"}
        placeholder={tip} autoComplete={auto} maxLength={256}/>
      <button type="button" aria-label={(show?"隐藏":"显示")+label} onClick={()=>setShow(!show)}>
        {show?<EyeOff size={18}/>:<Eye size={18}/>}
      </button>
    </div>
  </div>;
}

type Phase="login"|"register"|"reset";
const title={login:"登录造物工坊",register:"注册工坊账号",reset:"找回密码"};
const cta={login:"登录",register:"注册并登录",reset:"重设密码并登录"};
export function SignIn({success,close,initial="login",hasDraft=false}:{
  success:(user:Member)=>void;close?:()=>void;initial?:Phase;hasDraft?:boolean
}){
  const [phase,setPhase]=useState<Phase>(initial);
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const [name,setName]=useState("");
  const login=phase==="login";
  function switchTo(next:Phase){
    setError("");
    setPhase(next);
  }
  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(busy)return;
    const values=new FormData(e.currentTarget);
    const username=String(values.get("username")||"").trim();
    const password=String(values.get("password")||"");
    if(!username||!password)return setError("请填写用户名和密码。");
    if(!login && [...password].length<8)return setError("密码至少需要 8 个字符。");
    if(!login && values.get("confirm")!==password)return setError("两次输入的密码不一致。");
    const recovery=String(values.get("recovery")||"").trim();
    if(phase==="reset"&&!recovery)return setError("请填写保存的找回码。");
    setBusy(true);setError("");
    try {
      const member=await call<Member>("/api/account",undefined,{action:phase,username,password,...(phase==="reset"?{recovery}:{})});
      success(member);
    } catch (err) {setError((err as Error).message);}
    finally {setBusy(false);}
  }
  const body=<div className="member-form">
    <div className="member-kicker"><CircleUserRound size={17}/>申请人账号</div>
    <h1>{title[phase]}</h1>
    <p className="member-subtitle">{login ? hasDraft?"登录后可以继续提交刚才填写的申请。":"登录后可签到、提交申请和查看审核进度。"
      :phase==="register"?"用户名会展示给负责人，建议使用昵称。":"输入账号里生成过的找回码，使用后它将失效。"}</p>
    <form onSubmit={submit} noValidate>
      <fieldset disabled={busy}>
        <div className="member-field">
          <label htmlFor="auth-name">用户名</label>
          <div className="key-input">
            <UserRound size={18}/><input autoComplete="username" autoCapitalize="none" autoFocus={!!close}
              value={name} onChange={e=>setName(e.target.value)} name="username" id="auth-name" maxLength={48}
              placeholder={phase==="register"?"2～24 个字，如小宇同学":"请输入用户名"} required/>
          </div>
        </div>
        {phase==="reset" && <div className="member-field">
          <label htmlFor="auth-recovery">找回码</label>
          <div className="key-input"><KeyRound size={18}/><input id="auth-recovery" name="recovery"
            autoComplete="off" spellCheck={false} placeholder="输入或粘贴找回码" maxLength={64}/></div>
        </div>}
        <Password key={phase} name="password" label={phase==="reset"?"新密码":"密码"}
          auto={login?"current-password":"new-password"} tip={login?"请输入密码":"至少 8 个字符"}/>
        {!login && <Password name="confirm" label="确认密码" tip="再输入一次密码"/>}
        {login && <div className="reset-line"><button className="member-link" type="button" onClick={()=>switchTo("reset")}>忘记密码？</button></div>}
        {error && <div className="member-error" role="alert">{error}</div>}
        <button type="submit" className="primary member-cta">{busy?"请稍候…":cta[phase]}<ArrowRight size={17}/></button>
        <div className="auth-options">{login?"还没有账号？":phase==="register"?"已经有账号？":""}
          <button type="button" className="member-link" onClick={()=>switchTo(login?"register":"login")}>
            {login?"立即注册":"返回登录"}
          </button>
        </div>
      </fieldset>
    </form>
  </div>;
  if(close)return <Sheet title={title[phase]} close={close} locked={busy}>{body}</Sheet>;
  return <section className="panel member-entry">
    <div className="operator-art">
      <Artwork/>
      <div className="entry-benefits"><CalendarCheck2 size={19}/>每日签到领成长值</div>
    </div>
    {body}
  </section>;
}

type Mode="home"|"password"|"recovery"|"link"|"import";
type LinkInfo = {linked:Member["linked"];pending:null|{username:string;expires:number}};
const titles={home:"我的账号",password:"修改密码",recovery:"密码找回码",link:"关联微信小程序",import:"导入旧申请"};

export function Profile({session,user,close,initial="home"}:{
  session:Session;user:Member;close:()=>void;initial?:Mode
}){
  const [mode,setMode]=useState<Mode>(initial);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [busy,setBusy]=useState(false);
  const [recovery,setRecovery]=useState("");
  const [link,setLink]=useState<LinkInfo>({linked:user.linked,pending:null});
  const [confirmUnlink,setConfirmUnlink]=useState(false);
  const id=user.userId;
  function go(next:Mode, message=""){
    setMode(next);setNotice(message);setError("");setRecovery("");setConfirmUnlink(false);
  }
  useEffect(()=>{
    if(mode!=="link"||busy)return;
    let live=true;
    const read=async()=>{
      try{
        const next=await call<LinkInfo>("/api/link",id);
        if(!live)return;
        setLink(next);
        if(next.linked!==user.linked){
          session.changed({...user,linked:next.linked});
          setNotice(next.linked?"关联成功，两端可共同查看申请和成长值。":"已解除关联。");
        }
      }catch(e){if(live)setError((e as Error).message);}
    };
    void read();
    const timer=setInterval(()=>{if(!document.hidden)void read();},3000);
    return ()=>{live=false;clearInterval(timer);};
  },[id,mode,busy,user.linked]);
  async function act(task:()=>Promise<void>){
    if (busy)return;
    setBusy(true);setNotice("");setError("");
    try{await task();}catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  function linkAction(action:string,code?:string){
    void act(async()=>{
      const next=await call<LinkInfo>("/api/link",id,{action,code});
      setLink(next);setConfirmUnlink(false);
      if (action==="unlink") {
        session.changed({...user,linked:null});
        setNotice("已解除关联，原申请仍保留在提交它的账号里。");
      }
    });
  }
  function passwordAction(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    const data=new FormData(e.currentTarget);
    const current=data.get("current");
    if(!current)return setError("请输入当前密码。");
    if(mode==="recovery")return void act(async()=>{
      const response=await call<{recovery:string}>("/api/account",id,{action:"recovery",current});
      session.changed({...user,hasRecovery:true});
      setRecovery(response.recovery);
    });
    const password=data.get("password");
    if(!password||password!==data.get("confirm"))return setError("请确认两次输入的新密码一致。");
    void act(async()=>{
      const member=await call<Member>("/api/account",id,{action:"password",current,password});
      session.changed(member);
      go("home","密码已更新。其他浏览器已退出，请重新生成找回码。");
    });
  }
  return <Sheet title={titles[mode]} close={close} locked={busy}>
    <div className="profile-heading">
      {mode!=="home"&&<button className="icon-button" disabled={busy} aria-label="返回账号" onClick={()=>go("home")}><ArrowLeft/></button>}
      <h2>{titles[mode]}</h2>
    </div>
    {mode==="home" && <>
      <div className="account-person"><span>{[...user.username][0]}</span><div><strong>{user.username}</strong><small>{user.linked?"已关联小程序":"工坊申请人"}</small></div></div>
      <div className="profile-actions">
        {session.legacy>0&&<button onClick={()=>go("import")}><PackageOpen/>导入旧申请（{session.legacy}）<ChevronRight/></button>}
        <button onClick={()=>go("link")}><Link2/>{user.linked?"管理小程序关联":"关联微信小程序"}<ChevronRight/></button>
        <button onClick={()=>go("password")}><LockKeyhole/>修改密码<ChevronRight/></button>
        <button onClick={()=>go("recovery")}><ShieldCheck/>{user.hasRecovery?"更新找回码":"生成找回码"}<ChevronRight/></button>
      </div>
      <button className="secondary member-cta" disabled={busy} onClick={()=>act(async()=>{await session.logout();close();})}><LogOut size={17}/>退出登录</button>
    </>}
    {(mode==="password"||mode==="recovery") && !recovery && <form onSubmit={passwordAction} noValidate>
      <p className="member-help">{mode==="password"?"修改后，其他浏览器将退出登录，原找回码失效。":"忘记密码时可凭找回码重设。新码生成后原码失效，请单独保存，不要发给别人。"}</p>
      <Password name="current" label="当前密码" auto="current-password" tip="请输入当前密码"/>
      {mode==="password"&&<><Password name="password" label="新密码"/><Password name="confirm" label="确认新密码" tip="再输入一次新密码"/></>}
      <button type="submit" className="primary member-cta" disabled={busy}>{mode==="password"?"确认修改":"生成找回码"}</button>
    </form>}
    {recovery&&<>
      <p className="member-help">找回码仅显示这一次。请保存好，使用后会失效。</p>
      <code className="recovery-value">{recovery}</code>
      <button className="secondary member-cta" onClick={()=>act(async()=>{
        await navigator.clipboard.writeText(recovery);setNotice("已复制，请妥善保存。");
      })}><Copy size={16}/>复制找回码</button>
    </>}
    {mode==="import"&&<>
      <p className="member-help">在这个浏览器找到 {session.legacy} 条旧申请。确认都是你提交的，再导入「{user.username}」。导入后会计入申请次数，不能转给其他账号，也不会补扣成长值。</p>
      <button className="primary member-cta" disabled={busy||!session.legacy} onClick={()=>act(async()=>{
        await session.importOld();go("home","已导入，请到「我的申请」查看。");
      })}>确认导入我的申请</button>
    </>}
    {mode==="link" && (link.linked ? <>
      <p className="member-help">{link.linked==="dev"?"已关联本机微信模拟账号。":"已关联微信小程序。"}两端共享申请记录、免费次数和成长值。付款在原微信账号中完成。</p>
      {confirmUnlink && <p className="member-help">解除后，各自保留原先提交的申请和各自尚未用掉的成长值。</p>}
      <button className="secondary member-cta" disabled={busy} onClick={()=>confirmUnlink?linkAction("unlink"):setConfirmUnlink(true)}>
        {confirmUnlink?"确认解除关联":"解除关联"}</button>
    </> : link.pending ? <>
      <p className="member-help">请回到小程序的「关联网页账号」页面，确认用户名是「{user.username}」，再点「确认关联」。本页会自动更新。</p>
      <button className="secondary member-cta" disabled={busy} onClick={()=>linkAction("cancel")}>取消关联请求</button>
    </>:<form onSubmit={e=>{e.preventDefault();linkAction("connect",String(new FormData(e.currentTarget).get("code")||""));}}>
      <p className="member-help">在小程序「我的申请」里点「关联网页账号」，获取 8 位关联码。确认后，两端共享申请、免费次数和成长值。请只关联自己的账号。</p>
      <div className="member-field"><label htmlFor="pair-code">关联码</label><div className="key-input">
        <Link2 size={18}/><input id="pair-code" name="code" autoComplete="off" required pattern="[0-9]{8}" inputMode="numeric" maxLength={8} placeholder="8 位数字，5 分钟内有效"/>
      </div></div>
      <button className="primary member-cta" disabled={busy}>发送关联请求</button>
    </form>)}
    {notice&&<div className="member-notice" role="status"><Check size={18}/>{notice}</div>}
    {error&&<div className="member-error" role="alert">{error}</div>}
  </Sheet>;
}
