import { useState, type FormEvent } from "react";
import { Eye, EyeOff, KeyRound, LockKeyhole } from "lucide-react";
import Artwork from "./art";

export default function OperatorLogin({onSuccess}:{onSuccess:()=>void}) {
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const [visible,setVisible]=useState(false);
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if (busy) return;
    const form=event.currentTarget;
    const password=new FormData(form).get("password");
    setBusy(true);
    setError("");
    try {
      const response=await fetch("/api/session", {
        method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({password}), signal:AbortSignal.timeout(12000)
      });
      const body=await response.json();
      if(!response.ok || !body.isOwner) return setError(body.error || "登录未成功，请重试。");
      form.reset();
      onSuccess();
    } catch { setError("暂时无法连接工坊，请稍后重试。"); }
    finally { setBusy(false); }
  }
  return <section className="operator panel">
    <div className="operator-art"><Artwork/></div>
    <form onSubmit={submit}>
      <span className="operator-kicker"><LockKeyhole size={16}/>负责人登录</span>
      <h1>申请审核</h1>
      <p>在这里处理来自微信小程序和网页的打印申请与申诉。</p>
      <input type="text" name="username" autoComplete="username" value="造物工坊" hidden readOnly/>
      <label htmlFor="operator-pw">审核密码</label>
      <div className="key-input">
        <KeyRound size={19}/><input required type={visible?"text":"password"} id="operator-pw" name="password"
          autoComplete="current-password" placeholder="请输入负责人密码" disabled={busy}/>
        <button type="button" aria-label={visible?"隐藏密码":"显示密码"} onClick={()=>setVisible(!visible)}>
          {visible?<EyeOff size={18}/>:<Eye size={18}/>}
        </button>
      </div>
      {error && <p role="alert" className="error">{error}</p>}
      <button disabled={busy} className="primary" type="submit">{busy?"正在登录…":"进入审核后台"}</button>
      <a href="/#mine" className="process-link">查看我的申请或发起申诉</a>
    </form>
  </section>;
}
