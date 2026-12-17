import { useCallback, useEffect, useRef, useState } from "react";

export type Member = {userId:string; username:string; linked:"dev"|"wechat"|null; hasRecovery:boolean};
export type Growth = {
  balance:number; days:number; free:number; total:number; cost:number; today:string; checked:boolean;
  todayReward:number; nextReward:number; nextReset:number; awarded:number;
  history:{day:string; delta:number}[];
};

const legacyStorage="dayin:guest:v2";
const announceKey="dayin:member-change";
export function visitorKey() {
  try {
    const value=localStorage.getItem(legacyStorage);
    return value && /^[a-f0-9]{64}$/.test(value)?value:"";
  } catch { return ""; }
}
function notify() {
  // Only a change signal, never a password, cookie or member identifier.
  try { localStorage.setItem(announceKey,crypto.randomUUID()); } catch {}
}

export async function memberFetch(id:string, path:string, init:RequestInit={}) {
  if (!id) throw new Error("请先登录。");
  const headers=new Headers(init.headers);
  headers.set("X-Dayin-Account",id);
  const response=await fetch(path,{...init,headers,cache:"no-store",signal:init.signal??AbortSignal.timeout(15000)});
  if (response.status===401) window.dispatchEvent(new CustomEvent("dayin:expired",{detail:id}));
  return response;
}

export async function call<T>(path:string,id?:string,body?:object,method?:string):Promise<T> {
  const options:RequestInit={
    method:method??(body?"POST":"GET"),cache:"no-store",signal:AbortSignal.timeout(15000),
    ...(body?{headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}:{})
  };
  let response:Response,value;
  try {
    response=id ? await memberFetch(id,path,options) : await fetch(path,options);
    value=await response.json();
  } catch { throw new Error("暂时连不上工坊，请稍后重试。"); }
  if (!response.ok) throw new Error(value?.error||"操作没有完成，请重试。");
  return value as T;
}

export function useMember(enabled:boolean) {
  const [user,setUser]=useState<Member|null>();
  const [error,setError]=useState("");
  const [legacy,setLegacy]=useState(0);
  const [version,setVersion]=useState(0);
  const seq=useRef(0);
  const refresh=useCallback(async()=>{
    const ticket=++seq.current;
    try {
      const value=await call<Member|null>("/api/account");
      if (ticket!==seq.current) return;
      setUser(value);
      setError("");
    } catch (e){
      if (ticket===seq.current) {setError((e as Error).message);setUser(null);}
    }
  },[]);
  useEffect(()=>{
    if (!enabled) return;
    void refresh();
    const change=(e:StorageEvent)=>{
      if (e.key!==announceKey) return;
      setUser(undefined);
      setVersion(n=>n+1);
      void refresh();
    };
    const expired=(e:Event)=>{
      const id=(e as CustomEvent).detail;
      setUser(old=>old?.userId===id ? null : old);
      void refresh();
    };
    const focus=()=>{if(!document.hidden) void refresh();};
    window.addEventListener("storage",change);
    window.addEventListener("dayin:expired",expired);
    window.addEventListener("pageshow",focus);
    document.addEventListener("visibilitychange",focus);
    return ()=>{
      seq.current++;
      window.removeEventListener("storage",change);
      window.removeEventListener("dayin:expired",expired);
      window.removeEventListener("pageshow",focus);
      document.removeEventListener("visibilitychange",focus);
    };
  },[enabled,refresh]);
  const id=user?.userId;
  useEffect(()=>{
    let active=true;
    setLegacy(0);
    const key=visitorKey();
    if (id && key) {
      call<{count:number}>("/api/account",id,{action:"legacy",visitorKey:key})
        .then(r=>{if (active) setLegacy(r.count);}).catch(()=>{});
    }
    return ()=>{active=false;};
  },[id,version]);
  const changed=(value:Member|null)=>{
    ++seq.current;
    setUser(value);
    setError("");
    setVersion(n=>n+1);
    notify();
  };
  const logout=async()=>{
    if (id) await call("/api/account",id,undefined,"DELETE");
    changed(null);
  };
  const importOld=async()=>{
    const key=visitorKey();
    if (!key || !id) throw Error("请使用原来提交申请的浏览器。");
    const value=await call<{count:number}>("/api/account",id,{action:"import",visitorKey:key});
    if (!value.count) throw Error("没有可导入的旧申请，可能已在其他设备操作过。");
    if (visitorKey()===key) try {localStorage.removeItem(legacyStorage);} catch {}
    setLegacy(0);
    setVersion(n=>n+1);
    notify();
  };
  return {user,legacy,error,version,changed,refresh,logout,importOld};
}
export type Session = ReturnType<typeof useMember>;

export function useGrowth(id:string|undefined,version:number) {
  const [data,setData]=useState<{id:string;info:Growth}>();
  const [error,setError]=useState("");
  const [working,setWorking]=useState(false);
  const seq=useRef(0);
  const sending=useRef(false);
  const info=data && data.id===id ? data.info : null;
  const sync=useCallback(async(claim=false)=>{
    if (!id || sending.current) return;
    if (claim) { sending.current=true; setWorking(true); }
    const ticket=++seq.current;
    try {
      const value=await call<Growth>("/api/growth",id,claim?{}:undefined);
      if (ticket!==seq.current) return;
      setData({id,info:value});
      setError("");
      return value;
    } catch(e) {
      if (ticket===seq.current) setError((e as Error).message);
    } finally {
      if (claim) {sending.current=false; setWorking(false);}
    }
  },[id]);
  useEffect(()=>{
    if (!id) {setData(undefined);setError("");return;}
    const refresh=()=>{if (!document.hidden) void sync();};
    void sync();
    const timer=window.setInterval(refresh,15000);
    document.addEventListener("visibilitychange",refresh);
    return ()=>{seq.current++;window.clearInterval(timer);document.removeEventListener("visibilitychange",refresh);};
  },[id,sync,version]);
  useEffect(()=>{
    if (!info?.nextReset) return;
    const timer=setTimeout(()=>void sync(),Math.max(10000,info.nextReset-Date.now()+300));
    return ()=>clearTimeout(timer);
  },[info?.nextReset,sync]);
  return {info,error,working,sync};
}
export type Rewards = ReturnType<typeof useGrowth>;
