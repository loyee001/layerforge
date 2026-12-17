import { createCipheriv,createHmac,randomBytes,randomInt,randomUUID,timingSafeEqual } from "node:crypto";
import { lstatSync,readFileSync,realpathSync } from "node:fs";
import { join,resolve } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { issue } from "./accounts";
import { allowPhonePreview } from "./auth";
import { inIsolatedDatabase,openDatabase,transaction } from "./db";
import { checkKeys,HttpError,reply,type Input } from "./http";
import { challengeImage } from "./challenge-image";

const minute=60_000, hour=60*minute, day=24*hour;
const limits = {
  image: {phone:6, source:20, total:80},
  attempt:{phone:6, source:15, total:60},
  verify:{phone:15,source:50,total:180},
} as const;
const failClosed=()=>new HttpError(403,"手机登录体验仅限这台电脑。请用「启动LayerForge小程序」打开后台，或使用密码登录。");
const badImage=()=>new HttpError(400,"图形验证码不正确或已过期，请换一张重试。");
const badCode=()=>new HttpError(400,"验证码无效、已用过或已过期，请重新发送。");
const throttled=(message="操作太频繁，请稍后再试。")=>new HttpError(429,message);
const schema = `
CREATE TABLE IF NOT EXISTS phone_members (
  phone TEXT PRIMARY KEY, user_id TEXT UNIQUE NOT NULL REFERENCES accounts(user_id)
);
CREATE TABLE IF NOT EXISTS phone_images (
  phone TEXT PRIMARY KEY, source TEXT NOT NULL, ticket TEXT UNIQUE NOT NULL,
  proof TEXT NOT NULL, expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS phone_codes (
  phone TEXT PRIMARY KEY, source TEXT NOT NULL, ticket TEXT UNIQUE NOT NULL,
  proof TEXT NOT NULL, attempts INTEGER NOT NULL, created INTEGER NOT NULL,
  expires INTEGER NOT NULL, envelope BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS phone_limits (
  event TEXT NOT NULL, phone TEXT NOT NULL, source TEXT NOT NULL, stamp INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS phone_limits_time ON phone_limits(event,stamp);
CREATE INDEX IF NOT EXISTS phone_limits_cleanup ON phone_limits(stamp);
`;
type Context={key:Buffer,sql:DatabaseSync};
let context:Context|undefined;

// This is an explicit local test channel. It has no provider, database link,
// account merging or network fallback. A phone number here proves no identity.
function previewContext(request:Request) {
  if(!allowPhonePreview(request)) throw failClosed();
  if(context) return context;
  const directory=resolve(/* turbopackIgnore: true */process.env.LAYERFORGE_SMS_PREVIEW_DIR || "data/sms-preview");
  const file=join(directory,"desktop.key");
  const database=join(directory,"trial.sqlite");
  const production=resolve(/* turbopackIgnore: true */process.env.DAYIN_DB_PATH?.trim() || "data/print.sqlite");
  try {
    const dir=lstatSync(directory),secret=lstatSync(file);
    if(!dir.isDirectory() || !secret.isFile() || secret.nlink!==1 || secret.size!==32 ||
       ((dir.mode|secret.mode)&0o077)!==0 || production===database)
      throw failClosed();
    const stat=lstatSync(database,{throwIfNoEntry:false});
    if(stat && (!stat.isFile() || stat.nlink!==1 || realpathSync(database)===production)) throw failClosed();
    const key=readFileSync(file);
    const sql=openDatabase(database);
    sql.exec(schema);
    return context={key,sql};
  } catch { throw failClosed(); }
}

export function inPhonePreview<T>(request:Request,run:()=>T):T {
  return inIsolatedDatabase(previewContext(request).sql,run);
}
function mac(key:Buffer,...parts:string[]) {
  return createHmac("sha256",key).update(JSON.stringify(parts)).digest("hex");
}
function matches(proof:unknown,expected:string) {
  return typeof proof==="string" && proof.length===64 &&
    timingSafeEqual(Buffer.from(proof),Buffer.from(expected));
}
function digits(size:number) {
  return randomInt(10**size).toString().padStart(size,"0");
}

// Only the separate Mac inbox, running as the local user, can open this
// transient envelope. The client receives an opaque ticket, never the OTP.
function envelope(key:Buffer,ticket:string,code:string,suffix:string) {
  const iv=randomBytes(12);
  const derived=createHmac("sha256",key).update("layerforge:desktop:v1").digest();
  const cipher=createCipheriv("aes-256-gcm",derived,iv);
  cipher.setAAD(Buffer.from(ticket));
  return Buffer.concat([iv,cipher.update(JSON.stringify({code,suffix})),cipher.final(),cipher.getAuthTag()]);
}

function count(sql:DatabaseSync,event:string,since:number,phone="",source="") {
  const row=sql.prepare("SELECT COUNT(*) AS n, MIN(stamp) AS first FROM phone_limits WHERE event=? AND stamp>?"+
    (phone?" AND phone=?":"")+(source?" AND source=?":"")).get(event,since,...(phone?[phone]:[]),...(source?[source]:[]))!;
  return {n:Number(row.n),first:Number(row.first)};
}
function record(sql:DatabaseSync,event:string,phone:string,source:string,now:number) {
  sql.prepare("INSERT INTO phone_limits(event,phone,source,stamp) VALUES(?,?,?,?)").run(event,phone,source,now);
}
function checkVolume(sql:DatabaseSync,event:keyof typeof limits,phone:string,source:string,now:number) {
  const cap=limits[event], since=now-minute;
  if(count(sql,event,since,phone).n>=cap.phone || count(sql,event,since,"",source).n>=cap.source ||
     count(sql,event,since).n>=cap.total) throw throttled("操作太频繁，请稍等一分钟再试。");
  record(sql,event,phone,source,now);
}
function sendQuota(sql:DatabaseSync,phone:string,source:string,now:number) {
  const previous=count(sql,"sent",now-minute,phone);
  if(previous.n) return throttled("请在 "+Math.ceil((previous.first+minute-now)/1000)+" 秒后重新发送。");
  if(count(sql,"sent",now-day,phone).n>=10 || count(sql,"sent",now-hour,phone).n>=5)
    return throttled("这个号码接收的验证码过多，请稍后再试。");
  if(count(sql,"sent",now-hour,"",source).n>=20 || count(sql,"sent",now-day).n>=100)
    return throttled("当前发送次数已达上限，请稍后再试。");
}

function signIn(sql:DatabaseSync,request:Request,key:Buffer,phone:string,now:number) {
  const found=sql.prepare("SELECT user_id FROM phone_members WHERE phone=?").get(phone);
  const id=found ? String(found.user_id) : randomUUID();
  if(!found) {
    const name="体验用户"+randomBytes(5).toString("hex");
    sql.prepare("INSERT INTO users(id,mode,identity_hash) VALUES (?,'web',?)").run(id,mac(key,"member",id));
    sql.prepare("INSERT INTO accounts(user_id,username,name_key,password_hash,created_at) VALUES(?,?,?,?,?)")
      .run(id,name,name,"no-password",now);
    sql.prepare("INSERT INTO phone_members(phone,user_id) VALUES(?,?)").run(phone,id);
  }
  if(sql.prepare("SELECT 1 FROM account_access WHERE user_id=?").get(id)) throw failClosed();
  return issue(sql,request,id,true);
}

export function phoneLogin(request:Request,data:Input) {
  const {key}=previewContext(request);
  const {action}=data;
  if(action!=="image" && action!=="send" && action!=="verify") throw new HttpError(400,"请选择手机登录操作。");
  checkKeys(data,action==="image"?["action","phone"]:["action","phone","ticket","code"]);
  if(typeof data.phone!=="string" || !/^1[3-9][0-9]{9}$/.test(data.phone))
    throw new HttpError(400,"请填写 11 位手机号。");
  const number=data.phone, phone=mac(key,"phone",number);
  // Only a direct local request is allowed. All loopback aliases share the
  // same budget, never trust arbitrary per-request forwarding or device IDs.
  const source=mac(key,"source","loopback");
  const ticket=typeof data.ticket==="string" && /^[a-f0-9]{32}$/.test(data.ticket) ? data.ticket : "";
  const code=typeof data.code==="string" ? data.code : "";
  const result=transaction("write",sql=>{
    const now=Date.now();
    sql.prepare("DELETE FROM phone_limits WHERE stamp<=?").run(now-day);
    sql.prepare("DELETE FROM phone_images WHERE expires<=?").run(now);
    sql.prepare("DELETE FROM phone_codes WHERE expires<=?").run(now);
    // Return expected errors from inside the transaction. Throwing here
    // would roll back failed attempt counters and single-use consumption.
    if(action==="image") {
      checkVolume(sql,"image",phone,source,now);
      const denied=sendQuota(sql,phone,source,now);
      if(denied) return denied;
      const answer=digits(4), id=randomBytes(16).toString("hex");
      sql.prepare("INSERT OR REPLACE INTO phone_images(phone,source,ticket,proof,expires) VALUES(?,?,?,?,?)")
        .run(phone,source,id,mac(key,"image",phone,source,id,answer),now+2*minute);
      return {id,answer};
    }
    if(action==="send") {
      checkVolume(sql,"attempt",phone,source,now);
      const image=sql.prepare("DELETE FROM phone_images WHERE phone=? AND source=? AND ticket=? RETURNING proof")
        .get(phone,source,ticket);
      if(!image || !/^\d{4}$/.test(code) || !matches(image.proof,mac(key,"image",phone,source,ticket,code))) return badImage();
      const denied=sendQuota(sql,phone,source,now);
      if(denied) return denied;
      const id=randomBytes(16).toString("hex"), otp=digits(6);
      sql.prepare("INSERT OR REPLACE INTO phone_codes(phone,source,ticket,proof,attempts,created,expires,envelope) "+
        "VALUES(?,?,?,?,0,?,?,?)").run(phone,source,id,mac(key,"otp",phone,source,id,otp),now,now+5*minute,
          envelope(key,id,otp,number.slice(-4)));
      record(sql,"sent",phone,source,now);
      return reply({ticket:id,expiresIn:300,resendIn:60,delivery:"desktop"});
    }
    checkVolume(sql,"verify",phone,source,now);
    const row=sql.prepare("SELECT proof,attempts FROM phone_codes WHERE phone=? AND source=? AND ticket=?")
      .get(phone,source,ticket);
    if(!row) return badCode();
    if(!/^\d{6}$/.test(code) || !matches(row.proof,mac(key,"otp",phone,source,ticket,code))) {
      const remaining=4-Number(row.attempts);
      if(remaining>0) {
        sql.prepare("UPDATE phone_codes SET attempts=attempts+1 WHERE ticket=?").run(ticket);
        return new HttpError(400,"验证码不正确，还可尝试 "+remaining+" 次。");
      }
      sql.prepare("DELETE FROM phone_codes WHERE ticket=?").run(ticket);
      return new HttpError(400,"已连续输错 5 次，请重新发送验证码。");
    }
    sql.prepare("DELETE FROM phone_codes WHERE ticket=?").run(ticket);
    return signIn(sql,request,key,phone,now);
  });
  if(result instanceof HttpError) throw result;
  if(result instanceof Response) return result;
  return reply({ticket:result.id,image:challengeImage(result.answer),expiresIn:120});
}
