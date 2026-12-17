// Local personal installation. No credential values are printed to the console.
import { randomBytes, scryptSync } from "node:crypto";
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
const file=new URL("../server/.env.local",import.meta.url);
if(!existsSync(file)) {
  const directory=new URL("../.local/",import.meta.url);
  mkdirSync(directory,{recursive:true,mode:0o700});
  const password=randomBytes(18).toString("base64url");
  const salt=randomBytes(16);
  const hash=scryptSync(password,salt,32,{N:32768,r:8,p:3,maxmem:64*1024*1024});
  const encoded=["scrypt-v1",salt.toString("hex"),hash.toString("hex")].join("$");
  const values=[
    "# Local development only. Do not share this file.",
    "DAYIN_ALLOW_DEV=0", "DAYIN_PAY_MODE=off", "DAYIN_DB_PATH=./data/print.sqlite",
    "DAYIN_ADMIN_PASSWORD="+randomBytes(21).toString("base64url"),
    "DAYIN_OPENID_KEY="+randomBytes(32).toString("hex"),
    "LAYERFORGE_ADMIN_HASH="+Buffer.from(encoded).toString("base64url"),
    "LAYERFORGE_SYNC_ORIGIN=", ""
  ];
  writeFileSync(new URL("initial-admin.txt",directory),["LayerForge · 本地独立版","admin",password,
    "首次登录后请在小程序的账号设置中修改密码。请勿分享这个文件。",""].join("\n"),{flag:"wx",mode:0o600});
  writeFileSync(file,values.join("\n"),{flag:"wx",mode:0o600});
  console.log("已生成独立版管理员，登录信息保存在 .local/initial-admin.txt 中。");
} else console.log("沿用当前配置。");
