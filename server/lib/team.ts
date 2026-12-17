import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { authenticate, requireOwner } from "./auth";
import { encode, password, username } from "./accounts";
import { transaction } from "./db";
import { checkKeys, HttpError, type Input, reply, uuid } from "./http";

function create(sql:DatabaseSync, name:string, key:string, encoded:string, parent:string|null) {
  const id=randomUUID();
  const digest=createHash("sha256").update("member:"+id).digest("hex");
  sql.prepare("INSERT INTO users(id,mode,identity_hash) VALUES (?,'web',?)").run(id,digest);
  sql.prepare("INSERT INTO accounts(user_id,username,name_key,password_hash,created_at) VALUES(?,?,?,?,?)")
    .run(id,name,key,encoded,Date.now());
  sql.prepare("INSERT INTO account_access(user_id,role,parent_id) VALUES(?,?,?)").run(id,parent?"child":"admin",parent);
  return id;
}

// Bootstrapping is server-only, opt-in and idempotent. No default password,
// username-based promotion or silent password reset on process restart.
export function provisionAdmin() {
  const seed=process.env.LAYERFORGE_ADMIN_HASH;
  if(!seed) return;
  const encoded=Buffer.from(seed,"base64url").toString("utf8");
  if(!/^scrypt-v1\$[a-f0-9]{32}\$[a-f0-9]{64}$/.test(encoded))
    throw new HttpError(503,"管理员初始化配置无效。");
  transaction("write",sql=>{
    if(!sql.prepare("SELECT 1 FROM accounts WHERE name_key='admin'").get())
      create(sql,"admin","admin",encoded,null);
  });
}

function owner(request:Request) {
  const {identity}=authenticate(request,true);
  requireOwner(identity);
  if(!identity.native) throw new HttpError(403,"请在小程序中管理子账号。");
  return identity.userId;
}

export async function team(request:Request,data?:Input) {
  const parent=owner(request);
  if(!data) return transaction("read",sql=>{
    const rows=sql.prepare("SELECT a.user_id AS id,a.username,a.created_at AS createdAt,p.disabled FROM accounts a "+
      "JOIN account_access p ON p.user_id=a.user_id WHERE p.role='child' AND p.parent_id=? ORDER BY a.created_at DESC,a.user_id")
      .all(parent);
    return reply({rows});
  });
  const {action,id}=data;
  if(action==="create") {
    checkKeys(data,["action","username","password"]);
    const {name,key}=username(data.username);
    if(/^(admin|administrator|管理员|负责人|造物工坊|工坊负责人|审核员)$/i.test(key))
      throw new HttpError(400,"请换一个子账号名称。");
    const encoded=await encode(password(data.password));
    return transaction("write",sql=>{
      owner(request);
      if(sql.prepare("SELECT 1 FROM accounts WHERE name_key=?").get(key))
        throw new HttpError(409,"这个用户名已被使用，请换一个。");
      return reply({id:create(sql,name,key,encoded,parent),username:name},201);
    });
  }
  checkKeys(data,action==="reset"?["action","id","password"]:["action","id"]);
  if(typeof id!=="string"||!uuid.test(id)||(action!=="enable"&&action!=="disable"&&action!=="reset"))
    throw new HttpError(400,"请选择子账号和操作。");
  const encoded=action==="reset"?await encode(password(data.password)):null;
  return transaction("write",sql=>{
    // Recheck the session inside the write transaction, after any scrypt work.
    owner(request);
    if(!sql.prepare("SELECT 1 FROM account_access WHERE role='child' AND user_id=? AND parent_id=?").get(id,parent))
      throw new HttpError(404,"找不到这个子账号。");
    if(encoded) sql.prepare("UPDATE accounts SET password_hash=?,recovery_hash=NULL WHERE user_id=?").run(encoded,id);
    else sql.prepare("UPDATE account_access SET disabled=? WHERE user_id=?").run(action==="disable"?1:0,id);
    if(action!=="enable") {
      sql.prepare("DELETE FROM sessions WHERE user_id=?").run(id);
      sql.prepare("DELETE FROM link_requests WHERE account_id=?").run(id);
    }
    return reply({ok:true});
  });
}
