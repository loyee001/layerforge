import { CalendarCheck2, Check, ChevronRight, CircleCheck, Coins, Sprout, Star } from "lucide-react";
import {Sheet} from "./member";
import type {Rewards} from "./web-session";

type Props = {rewards:Rewards; open:(sign:boolean)=>void; loggedIn:boolean};
export function GrowthBar({rewards,open,loggedIn}:Props){
  const {info:g,working,error}=rewards;
  return <section aria-label="成长值和签到" className="growth-bar">
    <button className="points-summary" onClick={()=>open(false)} aria-label={loggedIn?"成长值明细":"查看签到奖励"}>
      <span className="point-icon"><Sprout size={23}/></span>
      <span className="point-copy">
        <strong>{g?<>成长值 <b>{g.balance}</b></>:loggedIn?"我的成长值":"每日签到"}</strong>
        <span>{g?(g.free?"还可免费申请 "+g.free+" 次":"每次申请 5 点") : loggedIn?(error?"连接失败，点此重试":"正在同步…"):"前 3 次申请免成长值"}</span>
      </span>
      <ChevronRight size={16}/>
    </button>
    <button type="button" className={"daily-button"+(g?.checked?" done":"")} disabled={working} onClick={()=>open(!!g&&!g.checked)}>
      {g?.checked?<CircleCheck size={17}/>:<CalendarCheck2 size={17}/>}
      {working?"签到中…":g?.checked?"今日已签到":g?"签到 +"+g.todayReward:loggedIn?"签到":"登录签到"}
    </button>
  </section>;
}

export function GrowthSheet({rewards,close,award,sign}:{
  rewards:Rewards;close:()=>void;award:number;sign:()=>void
}){
  const {info:g,working,error}=rewards;
  return <Sheet title="每日签到" close={close} locked={working}>
    <div className="profile-heading"><h2>每日签到</h2></div>
    {g && <>
      <div className="daily-stats">
        <div><span>我的成长值</span><b>{g.balance}</b> 点</div>
        <div><span>累计签到</span><b>{g.days}</b> 天</div>
        <div><span>免费申请</span><b>{g.free}</b> 次</div>
      </div>
      <ol className="reward-grid" aria-label="签到奖励">
        {Array.from({length:12},(_,i)=>{
          const day=i+1,earned=g.days>=day;
          return <li key={day} className={(earned?"earned ":"")+(day===Math.min(12,g.days+(g.checked?0:1))?"current":"")}>
            <span>第{day}天</span>
            {earned?<Check size={17}/>:day===12?<Star size={17}/>:<Coins size={17}/>}
            <b>+{day+3}</b>
          </li>;
        })}
      </ol>
      {award>0 && <div className="member-notice" role="status"><CircleCheck size={18}/>签到成功，获得 {award} 点成长值</div>}
      <button type="button" className="primary member-cta" disabled={working||g.checked} onClick={sign}>
        {working?"签到中…":g.checked?"今天已签到，明天可领 "+g.nextReward+" 点":"立即签到，领取 "+g.todayReward+" 点"}</button>
      <p className="member-help">每天北京时间零点更新，漏签不清零。第 12 天起每天领 15 点。前三次申请免成长值，之后每次 5 点，申诉免费。打印费用另计。</p>
      {g.history.length>0 && <details className="growth-history"><summary>近期成长值明细</summary>
        {g.history.map((r,i)=><div key={i}><time>{r.day}</time><span>{r.delta>0?"每日签到":"提交申请"}</span>
          <b className={r.delta>0?"plus":""}>{r.delta>0?"+":""}{r.delta}</b></div>)}
      </details>}
    </>}
    {!g&&!error && <p role="status">正在读取成长值…</p>}
    {error && <div className="member-error" role="alert">{error} <button className="member-link" onClick={()=>rewards.sync()}>重新读取</button></div>}
  </Sheet>;
}
