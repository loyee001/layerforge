import { createHash, randomInt, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { allowDev, requireApplicant, type Identity } from "./auth";
import { limit } from "./accounts";
import { transaction } from "./db";
import { checkKeys, HttpError, type Input, reply } from "./http";

const codeHash = (value: string) => createHash("sha256").update("dayin:pair:" + value).digest("hex");
const invalidCode = () => new HttpError(400, "关联码无效或已过期，请在小程序重新获取。");
const conflict = () => new HttpError(409, "已有账号关联，请先解除原关联。");
const appMode = (identity: Identity) => identity.mode === "dev" || identity.mode === "wechat";

// Linked accounts share applicant history and growth. Payment identity and
// reviewer access always come from the actual session.
export function scope(sql: DatabaseSync, identity: Identity) {
  const id = identity.userId;
  const ids = new Set([id]);
  const link = sql.prepare("SELECT l.account_id,l.app_user_id,u.mode FROM account_links l JOIN users u ON u.id=l.app_user_id "+
    "WHERE l.account_id=? OR l.app_user_id=?").get(id,id);
  let account = identity.mode === "web" ? id : "";
  if (link && (link.mode !== "dev" || process.env.DAYIN_ALLOW_DEV === "1")) {
    account = String(link.account_id);
    ids.add(account);
    ids.add(String(link.app_user_id));
  }
  // Browser imports can be numerous. Keep them in a subquery rather than
  // interpolating identifiers or relying on an unbounded parameter list.
  const clause = "(r.user_id IN ("+Array(ids.size).fill("?").join(",")+
    ") OR r.user_id IN (SELECT visitor_id FROM browser_imports WHERE account_id=?))";
  return {clause, args:[...ids,account], ids:[...ids]};
}

function status(sql: DatabaseSync, identity: Identity) {
  const id = identity.userId;
  const match = appMode(identity) ? "app_user_id" : "account_id";
  const link = sql.prepare("SELECT a.username,u.mode FROM account_links l JOIN users u ON u.id=l.app_user_id "+
    "JOIN accounts a ON a.user_id=l.account_id WHERE l."+match+"=?").get(id);
  const waiting = sql.prepare("SELECT r.expires,r.nonce,a.username FROM link_requests r "+
    "LEFT JOIN accounts a ON a.user_id=r.account_id WHERE r."+match+"=? AND r.expires>?").get(id,Date.now());
  return { linked:link?.mode ?? null, username:link?.username ?? null,
    pending:waiting ? {expires:waiting.expires, nonce:waiting.nonce, username:waiting.username ?? null} : null };
}

export function linkAccount(request: Request, identity: Identity, data?: Input) {
  requireApplicant(identity);
  if (!data) return reply(transaction("read",sql=>status(sql,identity)));
  const id = identity.userId, app = appMode(identity);
  const {action} = data;
  checkKeys(data,action === "connect" ? ["action","code"] : action === "confirm" ? ["action","nonce"] : ["action"]);
  if (action === "connect" || action === "start") {
    limit("pair:"+id,6);
    limit("pair-global",100);
  }
  return transaction("write",sql => {
    const now = Date.now();
    sql.prepare("DELETE FROM link_requests WHERE expires<=?").run(now);
    const existing = status(sql,identity);
    if (action === "unlink" || action === "cancel") {
      const field = app ? "app_user_id" : "account_id";
      if (action === "unlink") sql.prepare("DELETE FROM account_links WHERE "+field+"=?").run(id);
      sql.prepare("DELETE FROM link_requests WHERE "+field+"=?").run(id);
      return reply(status(sql,identity));
    }
    if (existing.linked) throw conflict();
    if (app && action === "start") {
      const code = randomInt(100000000).toString().padStart(8,"0");
      sql.prepare("DELETE FROM link_requests WHERE app_user_id=?").run(id);
      sql.prepare("INSERT INTO link_requests(app_user_id,nonce,code_hash,expires) VALUES(?,?,?,?)")
        .run(id,randomUUID(),codeHash(code),now+300000);
      return reply({...status(sql,identity),code});
    }
    if (!app && action === "connect") {
      if (sql.prepare("SELECT 1 FROM account_access WHERE user_id=?").get(id))
        throw new HttpError(403,"管理员和子账号可直接在小程序中使用账号密码登录。");
      if (typeof data.code !== "string" || !/^[0-9]{8}$/.test(data.code)) throw invalidCode();
      const pair = sql.prepare("SELECT r.app_user_id,u.mode FROM link_requests r JOIN users u ON u.id=r.app_user_id "+
        "WHERE r.code_hash=? AND r.account_id IS NULL").get(codeHash(data.code));
      if (!pair || (pair.mode === "dev" && !allowDev(request))) throw invalidCode();
      // Replace an earlier unconfirmed request. A consumed code cannot be reused.
      sql.prepare("DELETE FROM link_requests WHERE account_id=?").run(id);
      sql.prepare("UPDATE link_requests SET account_id=?,code_hash=NULL WHERE app_user_id=?").run(id,pair.app_user_id);
      return reply(status(sql,identity));
    }
    if (app && action === "confirm") {
      const pending = existing.pending;
      if (!pending?.username || pending.nonce !== data.nonce) throw invalidCode();
      const row = sql.prepare("SELECT account_id FROM link_requests WHERE app_user_id=? AND nonce=?").get(id,pending.nonce)!;
      if (!sql.prepare("INSERT INTO account_links(app_user_id,account_id,linked_at) VALUES(?,?,?) ON CONFLICT DO NOTHING")
        .run(id,row.account_id,now).changes) throw conflict();
      sql.prepare("DELETE FROM link_requests WHERE app_user_id=?").run(id);
      return reply(status(sql,identity));
    }
    throw new HttpError(400,"请在对应的设备上操作。");
  });
}
