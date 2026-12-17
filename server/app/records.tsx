import { useCallback, useEffect, useRef, useState } from "react";
import {
  Check, CircleCheck, Clock3, CircleX, Gauge, History, Inbox, LogOut, MessageSquareText,
  PackageOpen, Plus, RefreshCw, Send, X,
} from "lucide-react";
import { displayHex, type PrintRequest } from "./catalog";
import {
  maxNoteLength, pageSize, statusText, type Decision, type QueueFilter, type RequestList,
  type ReviewedRequest, type ReviewStatus,
} from "./review-types";
import "./records.css";

import OperatorLogin from "./operator";
import { memberFetch } from "./web-session";

const sourceNames = {mini:"微信小程序",dev:"本机模拟",wechat:"微信小程序",web:"网页"};
const paymentNames = {none:"",unpaid:"待付款",paid:"已付款",closed:"已关闭",refunded:"已退款",partial_refund:"部分退款"};
const yuan = (fen:number) => "¥" + (fen/100).toFixed(2);
function parsePrice(value:string) {
  if(!/^(0|[1-9][0-9]{0,5})([.][0-9]{1,2})?$/.test(value.trim())) return null;
  const [whole,decimal=""]=value.trim().split(".");
  return Number(whole)*100 + Number(decimal.padEnd(2,"0"));
}
export function ticket(row: PrintRequest) {
  return "DY-" + row.id.slice(0, 8).toUpperCase();
}

const dateFormat = new Intl.DateTimeFormat("zh-CN", {
  year:"numeric", month:"2-digit", day:"2-digit", hour:"2-digit", minute:"2-digit", hour12:false,
});
const filters: QueueFilter[] = ["all", "pending", "appealed", "approved", "rejected"];
const labels = { all:"全部", ...statusText };
const icons = { pending:Clock3, approved:CircleCheck, rejected:CircleX, appealed:MessageSquareText };
const noteLabels = { approved:"审核意见", rejected:"未通过原因", appealed:"申诉理由" };
const confirmation = { approved:"确认通过", rejected:"确认不通过", appealed:"提交申诉" };
const success = { approved:"审核已通过", rejected:"已记录未通过原因", appealed:"申诉已提交，等待工坊复审" };
const initialCounts = { all:0, pending:0, appealed:0, approved:0, rejected:0 };

function Status({status}: {status:ReviewStatus}) {
  const Icon = icons[status];
  return <span className={"review-badge tone-"+status}><Icon size={16}/>{statusText[status]}</span>;
}

function Specifications({row}: {row:PrintRequest}) {
  return <div className="specs">
    {row.material && <span className="record-material">{row.material}</span>}
    <span className="record-tones">{(row.colors||row.color.split("、")).map(c=><i key={c} className="dot" style={{background:displayHex(c)}}/>)}<span>{row.color}</span></span>
    <span><Gauge size={17} aria-label="打印速度"/>{row.speed}%</span>
  </div>;
}

function Timeline({row}: {row:ReviewedRequest}) {
  const list = row.events.map(event => ({
    key:event.revision,
    when:event.createdAt,
    kind:event.status as ReviewStatus,
    title:event.status === "appealed" ? "提交申诉" :
      (event.revision === 1 ? "审核" : "复审") + (event.status === "approved" ? "通过" : "未通过"),
    note:event.note,
  })).reverse();
  list.push({key:0, when:row.createdAt, kind:"pending", title:"提交打印申请", note:""});
  return <ol className="audit-trail">
    {list.map(item => <li key={item.key} className={"tone-"+item.kind}>
      <div><b>{item.title}</b><time dateTime={item.when}>{dateFormat.format(new Date(item.when))}</time></div>
      {item.note && <p>{item.note}</p>}
    </li>)}
  </ol>;
}

type Editing = { row:ReviewedRequest; action:Decision };
type ActionProps = Editing & { memberId?:string; onFinish:(message?: string, refresh?: boolean)=>void };

function ActionDialog({row, action, onFinish, memberId}:ActionProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [stale, setStale] = useState(false);
  const [actionId] = useState(()=>crypto.randomUUID());
  const appeal = action === "appealed";
  const approve = action === "approved";
  const [price, setPrice] = useState("");
  const quote = approve && row.source !== "web" && row.source !== "mini";
  const amountFen = quote ? parsePrice(price) : 0;
  const verb = row.status === "appealed" ? "复审" : "审核";
  const title = appeal ? "发起申诉" : verb + (approve ? "通过" : "不通过");
  const previous = row.events.at(-1);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  function close() {
    if (!busy) onFinish(undefined,stale);
  }
  async function commit(event:React.FormEvent) {
    event.preventDefault();
    if (busy || stale) return;
    if(amountFen===null || (amountFen>0 && row.payMode==="off")) {
      setError(amountFen===null ? "请填写金额，最多两位小数。免费请填 0。" : "暂未开通收款，收费申请请稍后审核。");
      return;
    }
    if (!approve && !note.trim()) {
      setError(appeal ? "请填写申诉理由。" : "请说明未通过的原因。");
      input.current?.focus();
      return;
    }
    setBusy(true);
    setError("");
    try {
      const headers:Record<string,string> = {"Content-Type":"application/json"};
      const send = appeal ? (url:string,init:RequestInit)=>memberFetch(memberId!,url,init) : fetch;
      const res = await send("/api/requests/actions", {
        method:"POST", headers,
        body:JSON.stringify({ requestId:row.id, actionId, revision:row.revision, status:action, note:note.trim(), ...(approve ? {amountFen} : {}) }),
      });
      const data = await res.json() as { error?:string; status?:Decision };
      if (!res.ok || data.status !== action) {
        setError(data.error || "操作未完成，请重试。");
        if ([401,403,404,409].includes(res.status)) setStale(true);
        return;
      }
      onFinish(success[action],true);
    } catch {
      setError("暂时无法确认结果，请重试或关闭后刷新记录。");
    } finally {
      setBusy(false);
    }
  }
  return <dialog className="pop decision" ref={ref} aria-labelledby="decision-title"
    onCancel={event=>{event.preventDefault(); close();}}>
    <form onSubmit={commit}>
      <div className="decision-head">
        <h2 id="decision-title">{title}</h2>
        <button type="button" className="icon-button" aria-label="关闭" disabled={busy} onClick={close}><X/></button>
      </div>
      <div className="decision-body">
        <section className="decision-request">
          <div><b>{row.name}</b><span>{ticket(row)}</span></div>
          <Specifications row={row}/>
        </section>
        {previous && <div className="decision-prior">
          <b>{noteLabels[previous.status]}</b>
          <p>{previous.note}</p>
          {row.events.length > 1 && <details><summary>查看完整记录</summary><Timeline row={row}/></details>}
        </div>}
        {quote && <div className="price-entry">
          <label htmlFor="price">打印费用（元）<small>免费请填 0</small></label>
          <div><span>¥</span><input id="price" type="text" inputMode="decimal" autoComplete="off"
            aria-required="true" maxLength={9} placeholder="请输入金额" value={price} disabled={busy||stale}
            onChange={e=>{setPrice(e.target.value); setError("");}}/></div>
          <p>{row.payMode==="demo"?"本机模拟支付，确认后不会扣款。":row.payMode==="off"?"收款暂未开通。仅免费申请可通过。":"通过后由申请人在微信小程序确认付款。金额确认后不可更改。"}</p>
        </div>}
        <label htmlFor="review-note">{noteLabels[action]}<small>{approve ? "选填" : "必填"}</small></label>
        <div className="decision-input">
          <textarea id="review-note" ref={input} rows={4} value={note} aria-required={!approve}
            aria-describedby="decision-tip" disabled={busy || stale}
            onChange={e=>{setNote([...e.target.value].slice(0,maxNoteLength).join("")); setError("");}}
            placeholder={appeal ? "请针对未通过的原因，说明需要重新考虑的地方。" :
              approve ? "可以给申请人留一句说明。" : "请说明原因，让申请人知道哪里需要补充。"} />
          <span>{[...note].length}/{maxNoteLength}</span>
        </div>
        <p id="decision-tip">{appeal ? "工坊负责人将复审。请勿填写个人信息。" :
          approve ? (quote ? "通过后不会自动扣款，也不会自动打印。" : "这份申请只登记打印需求。通过后不会自动打印。") : "申请人可以看到原因，并据此发起申诉。"}</p>
        {error && <div className="error" role="alert">{error}</div>}
      </div>
      <div className="pop-actions">
        <button className="secondary" type="button" disabled={busy} onClick={close}>{stale?"刷新记录":"取消"}</button>
        {!stale && <button type="submit" className={action==="rejected"?"primary decline":"primary"} disabled={busy}>
          {busy ? "正在提交…" : <>{appeal ? <Send size={17}/> : null}{confirmation[action]}{quote && amountFen!==null ? (amountFen ? " · "+yuan(amountFen) : " · 免费") : ""}</>}
        </button>}
      </div>
    </form>
  </dialog>;
}

function Card({row,inbox,open}: {row:ReviewedRequest;inbox:boolean;open:(value:Editing)=>void}) {
  const canReview = inbox && (row.status==="pending" || row.status==="appealed");
  const canAppeal = !inbox && row.status==="rejected";
  const last = row.events.at(-1);
  return <article className="panel record" data-status={row.status} aria-label={row.name}>
    <div className="record-top">
      <div className="record-name">
        <h2>{row.name}</h2>
        <span className="record-source">{sourceNames[row.source]}
          {inbox && row.applicantName ? " · "+row.applicantName : ""}{row.growthCost ? " · 已用 "+row.growthCost+" 点成长值" : ""}</span>
        <p>{ticket(row)}<span>·</span><time dateTime={row.createdAt}>{dateFormat.format(new Date(row.createdAt))}</time></p>
      </div>
      <Specifications row={row}/>
      <Status status={row.status}/>
      <div className="record-buttons">
        {canReview && <>
          <button className="secondary no" onClick={()=>open({row,action:"rejected"})}><X size={16}/>不通过</button>
          <button className="primary yes" onClick={()=>open({row,action:"approved"})}><Check size={17}/>通过</button>
        </>}
        {canAppeal && <button className="primary appeal" onClick={()=>open({row,action:"appealed"})}>
          <MessageSquareText size={17}/>发起申诉
        </button>}
      </div>
    </div>
    {row.status==="approved" && row.source!=="web" && row.source!=="mini" && <div className={"pay-info "+row.payStatus}>
      {row.amountFen>0 ? <><b>{row.payMode==="demo"?"模拟 · ":""}{paymentNames[row.payStatus]}</b>
      <span>{yuan(row.amountFen)}</span>{row.refundedFen>0 && <span>已退 {yuan(row.refundedFen)}</span>}</> : <b>免费</b>}
      {!inbox && row.payStatus==="unpaid" && <small>请在提交申请的微信小程序中付款。</small>}
    </div>}
    {last?.note && <div className={"last-opinion tone-"+last.status}>
      <b>{noteLabels[last.status]}</b><span>{last.note}</span>
    </div>}
    {last && <details className="record-history">
      <summary><History size={16}/>审核记录 <span>{row.events.length + 1}</span></summary>
      <Timeline row={row}/>
    </details>}
  </article>;
}

export function Records({inbox,memberId}: {inbox:boolean;memberId?:string}) {
  const [rows, setRows] = useState<ReviewedRequest[]>([]);
  const [counts, setCounts] = useState(initialCounts);
  const [filter, setFilter] = useState<QueueFilter>("all");
  const [page, setPage] = useState(0);
  const [editing, setEditing] = useState<Editing|null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [status, setStatus] = useState(0);
  const [busy, setBusy] = useState(true);
  const active = useRef<AbortController|null>(null);
  const lastCounts = useRef<typeof initialCounts|null>(null);
  const needsAuth = inbox && (status===401 || status===403);
  const load = useCallback(async (silent=false) => {
    if (silent && active.current) return;
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    const { signal } = controller;
    const timer = window.setTimeout(()=>controller.abort(), 15000);
    if (!silent) setBusy(true);
    try {
      const path = "/api/requests?filter=" + filter + "&offset=" + page*pageSize + (inbox ? "&inbox=1" : "");
      const send = inbox ? fetch : (url:string,init:RequestInit)=>memberFetch(memberId!,url,init);
      const res = await send(path, { signal, cache:"no-store" });
      const data = await res.json() as RequestList & {error?:string};
      if (signal.aborted) return;
      setStatus(res.status);
      if (!res.ok || !Array.isArray(data.rows)) {
        if (res.status===401 || res.status===403) {
          setEditing(null);
          setRows([]);
          setCounts(initialCounts);
          lastCounts.current=null;
        }
        setError(data.error || "暂时无法访问，请稍后重试。");
        return;
      }
      const old=lastCounts.current;
      if(inbox && old && silent) {
        if(data.counts.pending>old.pending) setNotice("收到新申请，请查看「待审核」。");
        else if(data.counts.appealed>old.appealed) setNotice("收到新申诉，请查看「申诉待复审」。");
      }
      lastCounts.current=data.counts;
      setError("");
      setCounts(data.counts);
      setRows(data.rows);
      if (!data.rows.length && page>0) setPage(0);
    } catch {
      if (active.current===controller) setError("暂时无法同步，网络恢复后将自动重试。");
    } finally {
      window.clearTimeout(timer);
      if (active.current===controller) {
        active.current=null;
        setBusy(false);
      }
    }
  }, [inbox,filter,page,memberId]);
  useEffect(() => {
    setRows([]);
    load();
    return ()=>{ active.current?.abort(); active.current=null; };
  },[load]);
  useEffect(()=>{
    if (needsAuth || editing) return;
    function refresh() {
      if (!document.hidden && !document.querySelector("dialog[open]")) load(true);
    }
    const timer = window.setInterval(refresh,5000);
    document.addEventListener("visibilitychange",refresh);
    window.addEventListener("online",refresh);
    window.addEventListener("pageshow",refresh);
    return ()=>{
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange",refresh);
      window.removeEventListener("online",refresh);
      window.removeEventListener("pageshow",refresh);
    };
  },[load,needsAuth,editing]);
  useEffect(()=>{
    if (!notice) return;
    const handle = setTimeout(()=>setNotice(""), 5000);
    return ()=>clearTimeout(handle);
  },[notice]);
  function finish(message?:string,refresh?:boolean) {
    setEditing(null);
    if (message) setNotice(message);
    if (refresh) {
      if (message && !inbox && (filter==="rejected" || page > 0)) {
        setFilter("all");
        setPage(0);
      } else load();
    }
  }
  async function logout() {
    try {
      const res=await fetch("/api/session",{method:"DELETE"});
      if(!res.ok && res.status!==401) throw Error();
      active.current?.abort();
      active.current=null;
      lastCounts.current=null;
      setRows([]); setCounts(initialCounts); setNotice(""); setFilter("all"); setPage(0);
      setError(""); setStatus(401); setBusy(false);
    } catch { setError("未能退出，请再试一次。"); }
  }
  const totalPages = Math.ceil(counts[filter]/pageSize);
  if (needsAuth) return <OperatorLogin onSuccess={()=>{setStatus(200);setError("");load();}}/>;
  return <section className="records">
    <header>
      <div>
        <div className="records-title">
          <h1>{inbox ? "申请审核" : "我的申请"}</h1>
          {status===200 && <span className={error?"sync stalled":"sync"}>{error?"同步暂停":"每 5 秒自动更新"}</span>}
        </div>
        <p>{inbox ? "统一审核微信小程序和网页的申请，处理申诉并核对收款。" : "用同一账号登录即可查看记录，未通过时可以免费申诉。"}
          <a className="process-link" href={inbox ? "#rule-91" : "#rule-93"}>{inbox ? "审核规则" : "申诉说明"}</a>
        </p>
      </div>
      <div className="queue-tools">
        <button onClick={()=>{setNotice("");load();}} className="secondary" disabled={busy}><RefreshCw size={16}/>刷新</button>
        {inbox && status===200 && <button className="secondary" onClick={logout}><LogOut size={16}/>退出</button>}
      </div>
    </header>
    <>
        {!!counts.all && <nav aria-label="按审核状态筛选" className="filters">
          {filters.map(key=><button key={key} type="button" aria-pressed={key===filter}
            onClick={()=>{setNotice("");setFilter(key); setPage(0);}}>{labels[key]}<span>{counts[key]}</span></button>)}
        </nav>}
        {notice && <div className="review-feedback" role="status"><CircleCheck size={18}/>{notice}</div>}
        {error && <p role="alert" className="error">{error}</p>}
        <div className="request-list" aria-busy={busy}>
          {!rows.length && !error && !busy && <div className="panel empty">
            {inbox ? <Inbox/> : <PackageOpen/>}
            <h2>{filter!=="all" ? "暂无符合条件的申请" : inbox ? "还没有收到申请" : "还没有打印申请"}</h2>
            {filter!=="all" ? <button className="secondary" onClick={()=>{setFilter("all");setPage(0);}}>查看全部申请</button> :
              !inbox && <a href="/#apply" className="primary"><Plus size={18}/>填写申请</a>}
          </div>}
          {rows.map(row=><Card key={row.id} row={row} inbox={inbox} open={setEditing}/>)}
          {busy && !rows.length && <p role="status">正在读取申请…</p>}
        </div>
        {totalPages>1 && <div className="review-pager">
          <button type="button" disabled={!page || busy} className="secondary" onClick={()=>setPage(page-1)}>上一页</button>
          <span>{page+1} / {totalPages}</span>
          <button type="button" disabled={page+1>=totalPages || busy} className="secondary" onClick={()=>setPage(page+1)}>下一页</button>
        </div>}
      </>
    {editing && <ActionDialog {...editing} memberId={memberId} onFinish={finish}/>}
  </section>;
}
