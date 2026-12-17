// Write a separate WeChat Developer Tools project with only client resources.
import { fileURLToPath } from "node:url";
import { join, extname } from "node:path";
import { isIP } from "node:net";
import { mkdirSync, readdirSync, copyFileSync, writeFileSync, readFileSync } from "node:fs";

const [appId, base, ...rest] = process.argv.slice(2);
const wechatOnly=rest.length===1 && rest[0]==="--wechat";
if ((rest.length && !wechatOnly) || !/^wx[0-9a-f]{16}$/i.test(appId || "")) {
  throw Error("请传入微信小程序 AppID 和 HTTPS 域名，不要传入私钥。");
}
let api;
try { api = new URL(base); } catch {}
if (!api || api.protocol !== "https:" || api.password || api.username || api.port ||
    api.search || api.hash || api.pathname !== "/" || !api.hostname.includes(".") ||
    isIP(api.hostname) || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(api.hostname) ||
    /\.(local|localhost|lan|internal|invalid)$/.test(api.hostname)) {
  throw Error("请填写已配置的公开 HTTPS 域名，不含端口、路径或查询参数。");
}
const root = fileURLToPath(new URL("../", import.meta.url));
const project = JSON.parse(readFileSync(join(root,"project.config.json"),"utf8"));
project.appid = appId;
project.setting.urlCheck = true;
const client = join(root, "miniprogram");
const release = join(root, "release");
const dest = join(release, "wechat-" + Date.now());
const extensions = new Set([".js",".json",".wxml",".wxss",".png"]);
function copy(dir) {
  const target = join(dest,"miniprogram",dir);
  mkdirSync(target);
  for (const item of readdirSync(join(client,dir), {withFileTypes:true})) {
    if (item.name.startsWith(".")) continue;
    const relative = join(dir, item.name);
    if (item.isDirectory()) copy(relative);
    else if (item.isFile() && extensions.has(extname(item.name)) && relative !== "config.js") {
      copyFileSync(join(client,relative), join(target,item.name));
    }
  }
}
mkdirSync(release,{recursive:true});
mkdirSync(dest);
copy("");
writeFileSync(join(dest,"project.config.json"),JSON.stringify(project,null,2)+"\n");
const settings = { apiBase:api.origin+(wechatOnly?"/api":"/api/mini"), workshop:!wechatOnly, devSession:false };
writeFileSync(join(dest,"miniprogram/config.js"),"module.exports = "+JSON.stringify(settings,null,2)+"\n");
console.log(dest);
