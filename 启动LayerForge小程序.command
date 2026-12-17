#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
export PATH="/opt/homebrew/opt/node@22/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
export NEXT_TELEMETRY_DISABLED=1
umask 077
root="$PWD"
ready() {
  curl --max-time 3 -fsS http://127.0.0.1:4317/inbox 2>/dev/null | grep '申请审核' >/dev/null
}
launch_layerforge() {
  local app="/Applications/wechatwebdevtools.app"
  if grep -Eq '^LAYERFORGE_SMS_PREVIEW=1$' "$root/server/.env.local"; then
    bash "$root/打开验证码收件箱.command" || echo '可稍后双击「打开验证码收件箱」重试。'
  fi
  echo "请在微信开发者工具中打开最近项目 LayerForge。首次使用请导入以下项目目录。"
  echo "$root"
  if [ -x "$app/Contents/MacOS/cli" ]; then
    if ! "$app/Contents/MacOS/cli" open --project "$root" </dev/null >/dev/null 2>&1; then
      open -a "$app"
    fi
  else
    echo '本机没有在默认位置找到微信开发者工具。请安装后导入项目。'
  fi
}
if ready; then
  echo 'LayerForge 后台已在本机运行。'
  launch_layerforge
  exit 0
fi
if lsof -nP -iTCP:4317 -sTCP:LISTEN >/dev/null; then
  echo '4317 端口已被占用，没有停止其他程序。'
  exit 1
fi
if ! node -e 'const [major,minor]=process.versions.node.split(".").map(Number);process.exit(major>22||major===22&&minor>=13?0:1)' 2>/dev/null;then
  echo '请先安装 Node.js 22.13 或更新版本。'
  exit 1
fi
node scripts/local-init.mjs --sms-preview
cd server
[ -x node_modules/.bin/next ] || npm ci --no-audit --no-fund
if [ ! -f .next/BUILD_ID ] || [ -n "$(find app lib public next.config.ts package-lock.json -newer .next/BUILD_ID -print -quit)" ]; then
  npm run build
fi
echo '请在使用小程序期间保留此窗口。按 Control+C 可停止本机服务。'
( for i in {1..50}; do
    if ready; then launch_layerforge; exit 0; fi
    sleep 1
  done
  echo '服务未及时启动，请检查上方的错误提示。'
) &
exec npm run start
