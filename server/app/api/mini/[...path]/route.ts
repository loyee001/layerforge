import { authenticate, checkNative } from "@/lib/auth";
import { currentMember, manageAccount, memberSignout, username } from "@/lib/accounts";
import { growth } from "@/lib/growth";
import { handle, readJSON, checkKeys, HttpError, reply, type Input } from "@/lib/http";
import { list, submit, decide } from "@/lib/requests";
import { team, provisionAdmin } from "@/lib/team";
import { inPhonePreview,phoneLogin } from "@/lib/phone-preview";

export const runtime="nodejs";
export const dynamic="force-dynamic";
type Context={params:Promise<{path:string[]}>};
const routes=new Set(["account","team","growth","requests","requests/actions"]);

// One authoritative store per installation. Enabling sync must never fall
// back to the local database, even on timeouts or during an upstream outage.
async function sync(origin:string,path:string,request:Request,data?:Input) {
  let root:URL;
  try { root=new URL(origin); } catch { throw new HttpError(503,"请检查同步地址。"); }
  const test=process.env.LAYERFORGE_PREVIEW==="1" && root.hostname==="127.0.0.1" && root.protocol==="http:";
  if((root.protocol!=="https:"&&!test)||root.username||root.password||root.pathname!=="/"||root.search||root.hash)
    throw new HttpError(503,"请检查工坊的 HTTPS 同步配置。");
  // Do not forward ambient cookies, access credentials, provider identity
  // headers, arbitrary host names or user-controlled URL paths.
  const url=new URL("/api/"+path,root);
  if(path==="requests" && !data) {
    const query=new URL(request.url).searchParams;
    for(const key of ["inbox","filter","offset"]) if(query.has(key)) url.searchParams.set(key,query.get(key)!);
    if(!url.searchParams.has("filter")) url.searchParams.set("filter","all");
  }
  const headers=new Headers({"Content-Type":"application/json","X-LayerForge-Client":"miniprogram"});
  for(const name of ["x-layerforge-session","x-dayin-account"]) {
    const value=request.headers.get(name);
    if(value) headers.set(name,value);
  }
  try {
    const response=await fetch(url,{method:request.method,headers,body:data?JSON.stringify(data):undefined,
      redirect:"error",cache:"no-store",signal:AbortSignal.timeout(12000)});
    if(!response.headers.get("content-type")?.includes("application/json")) throw new Error();
    const result=await response.json();
    if(result===null && path==="account") throw new HttpError(401,"登录已失效，请重新登录。");
    return reply(result,response.status);
  } catch(e) {
    if(e instanceof HttpError) throw e;
    throw new HttpError(502,"暂时连不上工坊。请稍后刷新，提交结果可在「我的申请」中查看。");
  }
}

function local(request:Request,path:string,data?:Input) {
    if(path==="account") {
      if(!data) { authenticate(request,true); return currentMember(request); }
      if(data.action==="logout") { checkKeys(data,["action"]);return memberSignout(request); }
      if(data.action==="login" && username(data.username).key==="admin") provisionAdmin();
      return manageAccount(request,data);
    }
    if(path==="team") return team(request,data);
    const {identity}=authenticate(request,true);
    if(path==="growth") {
      if(data) checkKeys(data,[]);
      return growth(identity,!!data);
    }
    if(path==="requests/actions") return decide(identity,data!);
    if(data) {
      if(data.growthCost!==0&&data.growthCost!==5) throw new HttpError(400,"请先确认本次所需的成长值。");
      return submit(identity,data);
    }
    return reply(list(identity,new URL(request.url).searchParams));
}

async function route(request:Request,{params}:Context) {
  return handle(async()=>{
    checkNative(request);
    const parts=(await params).path;
    if(parts.some(segment=>!/^[-a-z]+$/.test(segment))) throw new HttpError(404,"找不到这个功能。");
    const preview=parts[0]==="phone";
    const path=(preview?parts.slice(1):parts).join("/");
    if((!routes.has(path)&&!(preview&&!path&&request.method==="POST"))||
       (path==="requests/actions"&&request.method!=="POST")) throw new HttpError(404,"找不到这个功能。");
    const data=request.method==="POST"?await readJSON(request):undefined;
    if(preview) {
      return inPhonePreview(request,()=>{
        if(!path && data) {
          if(request.headers.has("x-layerforge-session")||request.headers.has("x-dayin-account"))
            throw new HttpError(400,"请先退出当前账号。");
          return phoneLogin(request,data);
        }
        if(path==="team" || path==="requests/actions" || (path==="account"&&data&&data.action!=="logout") ||
          new URL(request.url).searchParams.has("inbox"))
          throw new HttpError(403,"本机体验账号仅可签到、提交和查看自己的测试申请。");
        return local(request,path,data);
      });
    }
    if(path==="account"&&data&& !["login","register","reset","logout","recovery","password"].includes(String(data.action)))
      throw new HttpError(400,"不支持的账号操作。");
    const origin=process.env.LAYERFORGE_SYNC_ORIGIN?.trim();
    if(origin) return sync(origin,path,request,data);
    return local(request,path,data);
  });
}

export const GET=route;
export const POST=route;
