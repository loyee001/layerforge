import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { authenticate, checkMemberTransport, native, memberDigest, memberToken, secure } from "./auth";
import { db, transaction } from "./db";
import { checkKeys, HttpError, type Input, reply } from "./http";

type Account = {
  user_id: string; username: string; password_hash: string; recovery_hash: string | null;
};
const seconds = 7 * 24 * 3600;
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const expired = () => new HttpError(401, "登录已过期，请重新登录。");
const throttled = () => new HttpError(429, "尝试次数过多，请稍等一分钟再试。");
const badSignIn = () => new HttpError(401, "用户名或密码不正确。");
const find = (sql: DatabaseSync, key: string) =>
  sql.prepare("SELECT * FROM accounts WHERE name_key = ?").get(key) as Account | undefined;

// Rate counters contain no clear text username, password, address or code.
export function limit(bucket: string, maximum: number) {
  transaction("write", sql => {
    const now = Date.now();
    sql.prepare("DELETE FROM account_attempts WHERE attempted_at <= ?").run(now - 60_000);
    const key = hash(bucket);
    const total = sql.prepare("SELECT COUNT(*) AS total FROM account_attempts WHERE bucket = ?").get(key);
    if (Number(total?.total) >= maximum) throw throttled();
    sql.prepare("INSERT INTO account_attempts(bucket,attempted_at) VALUES (?,?)").run(key, now);
  });
}

export function username(input: unknown) {
  const value = typeof input === "string" ? input.normalize("NFKC").trim() : "";
  if (!/^[\p{Script=Han}a-zA-Z0-9][\p{Script=Han}a-zA-Z0-9_-]{1,23}$/u.test(value)) {
    throw new HttpError(400, "用户名为 2～24 个字，可用中文、字母、数字、下划线和短横线，首字用中文、字母或数字。");
  }
  return { name:value, key:value.toLowerCase() };
}

export function password(input: unknown) {
  if (typeof input !== "string" || !input.trim() || [...input].length < 8 || [...input].length > 128 ||
      /[\x00-\x1f\x7f\ud800-\udfff]/u.test(input)) {
    throw new HttpError(400, "密码需要 8～128 个字符，不能全为空格。");
  }
  return input;
}

let active = 0;
async function derive(value: string, salt: string) {
  if (active >= 4) throw throttled();
  active++;
  try {
    return await new Promise<Buffer>((resolve, reject) => {
      scrypt(value, Buffer.from(salt,"hex"), 32, { N:32768, r:8, p:3, maxmem:64*1024*1024 },
        (err, key) => err ? reject(err) : resolve(key));
    });
  } finally { active--; }
}

export async function encode(value: string) {
  const salt = randomBytes(16).toString("hex");
  return "scrypt-v1$"+salt+"$"+(await derive(value,salt)).toString("hex");
}

const dummy = "scrypt-v1$"+randomBytes(16).toString("hex")+"$"+randomBytes(32).toString("hex");
async function verify(input: unknown, account?: Account) {
  const [,salt, expected] = (account?.password_hash ?? dummy).split("$");
  const value = typeof input === "string" && input.length <= 256 ? input : "";
  const ok = timingSafeEqual(await derive(value,salt), Buffer.from(expected,"hex"));
  return !!account && ok;
}

function cookie(response: Response, request: Request, token = "") {
  if (native(request)) return response;
  response.headers.set("Set-Cookie","dayin_member="+token+"; Path=/; Max-Age="+(token ? seconds : 0)+
    "; HttpOnly; SameSite=Strict"+(secure(request) ? "; Secure" : ""));
  return response;
}

function profile(sql: DatabaseSync, id: string, mini=false) {
  const access=sql.prepare("SELECT role,disabled FROM account_access WHERE user_id=?").get(id);
  if(access?.disabled) throw expired();
  const item = sql.prepare("SELECT username,recovery_hash IS NOT NULL AS recovery FROM accounts WHERE user_id = ?").get(id);
  if (!item) throw expired();
  const link = sql.prepare("SELECT u.mode FROM account_links l JOIN users u ON u.id=l.app_user_id WHERE l.account_id=?").get(id);
  return { userId:id, username:item.username, mode:"web", role:access?.role??"member", isOwner:mini && access?.role==="admin",
    linked:link?.mode ?? null, hasRecovery:!!item.recovery };
}

export function issue(sql: DatabaseSync, request: Request, id: string, trial=false) {
  const token = randomBytes(32).toString("base64url");
  const now = Date.now();
  const mini=native(request);
  const old = memberToken(request);
  // Replace only the browser member session. Owner cookies are independent.
  if (old) sql.prepare("DELETE FROM sessions WHERE token_hash=?").run(memberDigest(old,mini));
  sql.prepare("DELETE FROM sessions WHERE expires<=?").run(now);
  sql.prepare("INSERT INTO sessions(token_hash,user_id,expires) VALUES (?,?,?)")
    .run(memberDigest(token,mini), id, now+1000*seconds);
  return cookie(reply({...profile(sql,id,mini),...(mini?{token}:{}),...(trial?{smsPreview:true}:{})}),request,token);
}

export function currentMember(request: Request) {
  checkMemberTransport(request);
  if (!memberToken(request)) return reply(null);
  try { return reply(profile(db(),authenticate(request,true).identity.userId,native(request))); }
  catch (e) {
    if (e instanceof HttpError && e.status === 401) return reply(null);
    throw e;
  }
}

export function memberSignout(request: Request) {
  checkMemberTransport(request);
  if (memberToken(request)) {
    const {digest,identity} = authenticate(request,true);
    transaction("write",sql => {
      sql.prepare("DELETE FROM sessions WHERE token_hash=?").run(digest);
      sql.prepare("DELETE FROM link_requests WHERE account_id=?").run(identity.userId);
    });
  }
  return cookie(reply({ok:true}),request);
}

// Old browser keys only authorize a one-time association with the signed-in
// account. They cannot start a session or read request details.
function importRecords(userId: string, data: Input) {
  checkKeys(data, ["action","visitorKey"]);
  if (typeof data.visitorKey !== "string" || !/^[a-f0-9]{64}$/.test(data.visitorKey)) {
    throw new HttpError(400,"原浏览器标识无效。");
  }
  const digest = hash("web:"+data.visitorKey);
  return transaction("write",sql => {
    const row = sql.prepare("SELECT u.id,COUNT(*) AS total FROM users u JOIN print_requests r ON u.id=r.user_id "+
      "WHERE u.identity_hash=? AND u.mode='web' AND NOT EXISTS(SELECT 1 FROM accounts a WHERE a.user_id=u.id) "+
      "AND NOT EXISTS(SELECT 1 FROM browser_imports b WHERE b.visitor_id=u.id) GROUP BY u.id").get(digest);
    if (row && data.action === "import") {
      sql.prepare("INSERT INTO browser_imports(visitor_id,account_id,imported_at) VALUES(?,?,?)")
        .run(row.id,userId,Date.now());
      sql.prepare("DELETE FROM sessions WHERE user_id=?").run(row.id);
    }
    return reply({count:Number(row?.total ?? 0)});
  });
}

export async function manageAccount(request: Request, data: Input) {
  checkMemberTransport(request);
  const {action} = data;
  if (action === "register" || action === "login" || action === "reset") {
    checkKeys(data, action === "reset" ? ["action","username","password","recovery"] : ["action","username","password"]);
    const {name,key} = username(data.username);
    limit("public-auth",90);
    limit("username:"+key,10);
    if (action === "register") {
      if (/^(admin|administrator|管理员|负责人|造物工坊|工坊负责人|审核员)$/i.test(name)) {
        throw new HttpError(400,"请换一个个人用户名。");
      }
      limit("register",20);
      const encoded = await encode(password(data.password));
      return transaction("write",sql => {
        if (find(sql,key)) throw new HttpError(409,"这个用户名已被使用，换一个试试，或直接登录。");
        const id = randomUUID();
        sql.prepare("INSERT INTO users(id,mode,identity_hash) VALUES (?,'web',?)").run(id, hash("member:"+id));
        sql.prepare("INSERT INTO accounts(user_id,username,name_key,password_hash,created_at) VALUES(?,?,?,?,?)")
          .run(id,name,key,encoded,Date.now());
        return issue(sql,request,id);
      });
    }
    const account = find(db(),key);
    const disabled=account && db().prepare("SELECT disabled FROM account_access WHERE user_id=?").get(account.user_id)?.disabled;
    if (action === "login") {
      if (!await verify(data.password,account) || !account || disabled) throw badSignIn();
      return transaction("write", sql => {
        if (find(sql,key)?.password_hash !== account.password_hash) throw badSignIn();
        return issue(sql,request,account.user_id);
      });
    }
    const recovery = typeof data.recovery === "string" ? data.recovery.replace(/[-\s]/g,"").toUpperCase() : "";
    const invalid = () => new HttpError(401, "用户名或找回码不正确，或该找回码已用过。");
    const recoveryHash = hash("recovery:"+recovery);
    if (disabled || !account || !account.recovery_hash || !/^[0-9A-F]{32}$/.test(recovery) ||
      !timingSafeEqual(Buffer.from(recoveryHash),Buffer.from(account.recovery_hash))) throw invalid();
    const encoded = await encode(password(data.password));
    return transaction("write", sql => {
      if (!sql.prepare("UPDATE accounts SET password_hash=?,recovery_hash=NULL WHERE user_id=? AND recovery_hash=?")
        .run(encoded,account.user_id,recoveryHash).changes) throw invalid();
      sql.prepare("DELETE FROM sessions WHERE user_id=?").run(account.user_id);
      sql.prepare("DELETE FROM link_requests WHERE account_id=?").run(account.user_id);
      return issue(sql,request,account.user_id);
    });
  }

  const {identity,digest} = authenticate(request,true);
  const id = identity.userId;
  if (action === "legacy" || action === "import") return importRecords(id,data);
  if (action !== "password" && action !== "recovery") throw new HttpError(400,"不支持的账号操作。");
  checkKeys(data,action === "password" ? ["action","current","password"] : ["action","current"]);
  limit("change:"+id,10);
  const account = db().prepare("SELECT * FROM accounts WHERE user_id=?").get(id) as Account | undefined;
  if (!await verify(data.current, account) || !account) throw new HttpError(400,"当前密码不正确。");
  const encoded = action === "password" ? await encode(password(data.password)) : null;
  return transaction("write",sql => {
    if (!sql.prepare("SELECT 1 FROM sessions s JOIN accounts a ON s.user_id=a.user_id WHERE s.token_hash=? "+
      "AND s.expires>? AND a.password_hash=?").get(digest, Date.now(), account.password_hash)) throw expired();
    if (encoded) {
      sql.prepare("UPDATE accounts SET password_hash=?,recovery_hash=NULL WHERE user_id=?").run(encoded,id);
      sql.prepare("DELETE FROM sessions WHERE user_id=?").run(id);
      sql.prepare("DELETE FROM link_requests WHERE account_id=?").run(id);
      return issue(sql,request,id);
    }
    const recovery = randomBytes(16).toString("hex").toUpperCase();
    sql.prepare("UPDATE accounts SET recovery_hash=? WHERE user_id=?").run(hash("recovery:"+recovery),id);
    return reply({ recovery:recovery.match(/.{4}/g)!.join("-") });
  });
}
