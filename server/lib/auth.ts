import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { get } from "node:https";
import { db, transaction } from "./db";
import { HttpError, type Input, reply, uuid } from "./http";

type Mode = "dev" | "web" | "wechat" | "owner";
type Account = { userId: string; mode: Mode };
export type Identity = Account & { isOwner: boolean; native?:boolean };

const cookieName = "dayin_owner";
const ownerSeconds = 12 * 3600;
const tokenSeconds = 30 * 86400;
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const credentialsRequired = () => new HttpError(401, "登录已过期，请重新登录。");

function loopback(request: Request) {
  const headers = request.headers;
  const localHost = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i;
  const localAddress = /^(?:127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)$/i;
  return localHost.test(headers.get("host") ?? "") &&
    localHost.test(new URL(request.url).host) &&
    (!headers.has("x-forwarded-host") || localHost.test(headers.get("x-forwarded-host")!)) &&
    !headers.has("forwarded") &&
    ["x-forwarded-for", "x-real-ip"].every(name => !headers.has(name) ||
      headers.get(name)!.split(",").every(ip => localAddress.test(ip.trim())));
}

export function allowPhonePreview(request: Request) {
  return process.env.LAYERFORGE_SMS_PREVIEW === "1" && loopback(request) &&
    !secure(request) && new URL(request.url).protocol === "http:" &&
    !["cf-connecting-ip","true-client-ip","via","x-forwarded-server","x-original-host"]
      .some(header => request.headers.has(header));
}

export function secure(request: Request) {
  return (request.headers.get("x-forwarded-proto") || new URL(request.url).protocol.slice(0,-1)) === "https";
}

export function allowDev(request: Request) {
  return process.env.DAYIN_ALLOW_DEV === "1" && loopback(request) && !secure(request) &&
    new URL(request.url).protocol === "http:";
}

// Browser writes only come from the app's own origin. WeChat uses non-cookie
// credentials and may include its own servicewechat.com origin.
function checkBrowser(request: Request) {
  const site = request.headers.get("sec-fetch-site");
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  const scheme = secure(request) ? "https" : "http";
  if ((site && site !== "same-origin" && site !== "none") ||
      (origin !== null && origin !== scheme + "://" + host)) {
    throw new HttpError(403, "请从工坊网站登录或操作。");
  }
}

export function checkBrowserTransport(request: Request) {
  checkBrowser(request);
  if (!secure(request) && !loopback(request)) throw new HttpError(403, "请使用 HTTPS 访问工坊。");
}

function describe(account: Account): Identity {
  const { mode, userId } = account;
  const isOwner = mode === "owner" ||
    (mode === "wechat" && userId === process.env.WECHAT_OWNER_ID?.trim()) ||
    (mode === "dev" && userId === process.env.DAYIN_DEV_OWNER_ID?.trim());
  return { mode, userId, isOwner };
}

function tokenDigest(token: string, cookie: boolean) {
  if (!cookie) return sha("bearer:" + token);
  // Password rotation also revokes all previously issued owner cookies.
  return createHmac("sha256", process.env.DAYIN_ADMIN_PASSWORD || "").update(token).digest("hex");
}

function setCookie(response: Response, token: string, https: boolean) {
  response.headers.set("Set-Cookie", cookieName + "=" + token + "; Path=/; Max-Age=" +
    (token ? ownerSeconds : 0) + "; HttpOnly; SameSite=Strict" + (https ? "; Secure" : ""));
  return response;
}

function payerKey() {
  const independentKey = process.env.DAYIN_OPENID_KEY?.trim();
  const material = independentKey || process.env.WECHAT_APP_SECRET?.trim();
  if (!material || (independentKey && independentKey.length < 32)) {
    throw new HttpError(503, "请检查微信登录和支付加密配置。");
  }
  return createHmac("sha256", material).update("dayin:weixin:openid:v1").digest();
}

function payerContext(userId: string) {
  return Buffer.from(userId + ":" + process.env.WECHAT_APP_ID?.trim());
}

function sealOpenId(userId: string, openid: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", payerKey(), iv);
  cipher.setAAD(payerContext(userId));
  const encrypted = Buffer.concat([cipher.update(openid, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64");
}

// Call only with the authenticated applicant ID. The app and account are
// authenticated alongside the encrypted data to prevent cross-app reuse.
export function payerOpenId(userId: string): string {
  const account = db().prepare(
    "SELECT u.mode, p.openid_sealed FROM users u LEFT JOIN wechat_payers p ON p.user_id = u.id WHERE u.id = ?"
  ).get(userId);
  if (account?.mode === "dev" && process.env.DAYIN_ALLOW_DEV === "1") {
    return "demo_" + sha(userId).slice(0,23);
  }
  if (account?.mode !== "wechat" || typeof account.openid_sealed !== "string") {
    throw new HttpError(403, "请在微信小程序中登录后支付。");
  }
  const data = Buffer.from(account.openid_sealed, "base64");
  const key = payerKey();
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, data.subarray(0,12));
    decipher.setAAD(payerContext(userId));
    decipher.setAuthTag(data.subarray(12,28));
    return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString("utf8");
  } catch {
    throw credentialsRequired();
  }
}

function issue(request: Request, mode: Exclude<Mode,"web">, value: string, openid?: string) {
  const cookie = mode === "owner";
  const token = randomBytes(32).toString("base64url");
  const identityHash = sha(mode + ":" + value);
  const now = Date.now();
  const userId = transaction("write", sql => {
    sql.prepare("DELETE FROM sessions WHERE expires <= ?").run(now);
    sql.prepare("INSERT INTO users(id,mode,identity_hash) VALUES (?,?,?) ON CONFLICT(identity_hash) DO NOTHING")
      .run(randomUUID(), mode, identityHash);
    const user = sql.prepare("SELECT id FROM users WHERE identity_hash = ?").get(identityHash)!;
    if (mode === "wechat" && openid) {
      sql.prepare("INSERT INTO wechat_payers(user_id,openid_sealed) VALUES (?,?) " +
        "ON CONFLICT(user_id) DO UPDATE SET openid_sealed = excluded.openid_sealed")
        .run(user.id, sealOpenId(String(user.id), openid));
    }
    sql.prepare("INSERT INTO sessions(token_hash,user_id,expires) VALUES (?,?,?)")
      .run(tokenDigest(token, cookie), user.id, now + 1000 * (cookie ? ownerSeconds : tokenSeconds));
    return String(user.id);
  });
  const publicInfo = describe({ userId, mode });
  return cookie ? setCookie(reply(publicInfo), token, secure(request)) : reply({ ...publicInfo, token });
}

function checkPassword(request: Request, password: string) {
  checkBrowserTransport(request);
  const secret = process.env.DAYIN_ADMIN_PASSWORD;
  if (!secret || secret.trim().length < 16) {
    throw new HttpError(503, "后台登录尚未配置，请先设置至少 16 位的负责人密码。");
  }
  const ok = transaction("write", sql => {
    const now = Date.now();
    sql.prepare("DELETE FROM failed_logins WHERE attempted_at <= ?").run(now - 60000);
    if (Number(sql.prepare("SELECT count(*) AS total FROM failed_logins").get()!.total) >= 10) {
      throw new HttpError(429, "登录尝试过多，请一分钟后再试。");
    }
    if (timingSafeEqual(Buffer.from(sha(password)), Buffer.from(sha(secret)))) return true;
    sql.prepare("INSERT INTO failed_logins(attempted_at) VALUES (?)").run(now);
    return false; // Commit the failed attempt even though the login itself is denied.
  });
  if (!ok) throw new HttpError(401, "负责人密码不正确。");
}

type WechatReply = { errcode?: number; openid?: string };
async function exchange(code: string) {
  const appid = process.env.WECHAT_APP_ID?.trim();
  const secret = process.env.WECHAT_APP_SECRET?.trim();
  if (!appid || !secret) throw new HttpError(503, "尚未配置微信小程序登录。");
  const url = new URL("https://api.weixin.qq.com/sns/jscode2session");
  url.search = new URLSearchParams({ appid, secret, js_code: code, grant_type: "authorization_code" }).toString();

  // Keep credential-bearing query strings out of Next's instrumented fetch logs.
  // Only the provider's fixed HTTPS endpoint is called; redirects aren't followed.
  const result = await new Promise<WechatReply>((resolve, reject) => {
    const fail = () => reject(new HttpError(502, "暂时无法连接微信，请稍后重新登录。"));
    const req = get(url, { signal: AbortSignal.timeout(8000) }, response => {
      let body = "";
      response.setEncoding("utf8");
      response.on("error", fail);
      response.on("data", chunk => {
        body += chunk;
        if (body.length > 8192) { response.destroy(); fail(); }
      });
      response.on("end", () => {
        if (response.statusCode !== 200) return fail();
        try {
          const data = JSON.parse(body);
          resolve({ errcode: data.errcode, openid: data.openid });
        } catch { fail(); }
      });
    });
    req.on("error", fail);
  });
  if (result.errcode === 45011) throw new HttpError(429, "微信登录过于频繁，请稍后再试。");
  if (result.errcode || typeof result.openid !== "string" || !result.openid) {
    throw new HttpError(401, "微信登录失败，请重新登录。");
  }
  return { appid, openid:result.openid };
}

export async function login(request: Request, data: Input) {
  const keys = Object.keys(data);
  if (keys.length === 1) {
    if (typeof data.password === "string") {
      checkPassword(request, data.password);
      return issue(request, "owner", "workshop");
    }
    if (typeof data.devId === "string" && uuid.test(data.devId)) {
      if (!allowDev(request)) throw new HttpError(403, "模拟登录仅限本机开发环境。");
      return issue(request, "dev", data.devId.toLowerCase());
    }
    if (typeof data.code === "string" && /^\S{1,256}$/.test(data.code)) {
      const { appid, openid } = await exchange(data.code);
      return issue(request, "wechat", appid + ":" + openid, openid);
    }
  }
  throw new HttpError(400, "请提供有效的登录信息。");
}

export function native(request:Request) {
  return new URL(request.url).pathname.startsWith("/api/mini/") &&
    request.headers.get("x-layerforge-client")==="miniprogram";
}
export function checkNative(request:Request) {
  if (!native(request)) throw new HttpError(400,"请从小程序进入。");
  const origin=request.headers.get("origin");
  if (origin && origin!=="https://servicewechat.com" && origin!==new URL(request.url).origin)
    throw new HttpError(403,"请从微信小程序进入。");
  if (!secure(request) && !loopback(request)) throw new HttpError(403,"请使用 HTTPS 连接后台。");
}
export function checkMemberTransport(request:Request) {
  if (native(request)) checkNative(request);
  else checkBrowserTransport(request);
}
export const memberDigest = (token: string, mini=false) => sha((mini?"native:":"member:")+token);
export function memberToken(request: Request) {
  if (native(request)) return request.headers.get("x-layerforge-session")?.match(/^[a-zA-Z0-9_-]{43}$/)?.[0];
  return request.headers.get("cookie")?.match(/(?:^|;\s*)dayin_member=([a-zA-Z0-9_-]{43})(?:;|$)/)?.[1];
}

// A member sign-in never borrows a reviewer's cookie. A tab must identify the
// current member on writes so that switching accounts cannot redirect a draft.
export function authenticate(request: Request, memberOnly = false) {
  const authorization = request.headers.get("authorization");
  const cookie = authorization === null;
  const expected = request.headers.get("x-dayin-account");
  const mini = native(request);
  const member = mini || memberOnly || expected !== null;
  if (mini && !expected) throw credentialsRequired();
  if (member && !cookie) throw credentialsRequired();
  const token = member ? memberToken(request) : cookie ?
    request.headers.get("cookie")?.match(/(?:^|;\s*)dayin_owner=([a-zA-Z0-9_-]{43})(?:;|$)/)?.[1] :
    authorization!.match(/^Bearer ([a-zA-Z0-9_-]{43})$/i)?.[1];
  if (!token) throw credentialsRequired();
  if (cookie) checkMemberTransport(request);
  const digest = member ? memberDigest(token,mini) : tokenDigest(token, cookie);
  const account = db().prepare(
    "SELECT u.id AS userId, u.mode FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires > ?"
  ).get(digest, Date.now()) as Account | undefined;
  if (!account || (member ? account.mode !== "web" : cookie ? account.mode !== "owner" :
       !["wechat", "dev"].includes(account.mode)) ||
      (expected !== null && expected !== account.userId) ||
      (account.mode === "dev" && !allowDev(request))) throw credentialsRequired();
  const identity=describe(account);
  if(member) {
    const access=db().prepare("SELECT role,disabled FROM account_access WHERE user_id=?").get(account.userId);
    if (access?.disabled) throw credentialsRequired();
    if (mini) {
      identity.native=true;
      identity.isOwner=access?.role==="admin";
    }
  }
  return { identity, digest, cookie: cookie && !mini };
}

export function logout(request: Request) {
  const { identity, digest, cookie } = authenticate(request);
  if (identity.mode === "web") throw new HttpError(400, "请从账号菜单退出。");
  if (!cookie) db().prepare("DELETE FROM link_requests WHERE app_user_id = ?").run(identity.userId);
  db().prepare("DELETE FROM sessions WHERE token_hash = ?").run(digest);
  const response = reply({ ok: true });
  return cookie ? setCookie(response, "", secure(request)) : response;
}

export function requireOwner(identity: Identity) {
  if (!identity.isOwner) throw new HttpError(403, "只有工坊负责人可以审核申请。");
}

export function requireApplicant(identity: Identity) {
  if (identity.mode === "owner") throw new HttpError(403, "请通过申请人入口提交申请或申诉。");
}
