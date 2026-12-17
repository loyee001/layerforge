import { authenticate } from "../../../lib/auth";
import { checkKeys, handle, HttpError, readJSON, reply, uuid } from "../../../lib/http";
import { checkout } from "../../../lib/payment";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function POST(request: Request) {
  return handle(async () => {
    const { identity } = authenticate(request);
    if (identity.mode !== "dev" && identity.mode !== "wechat") {
      throw new HttpError(403, "请用提交申请的微信账号付款。");
    }
    const data = await readJSON(request);
    checkKeys(data, ["requestId", "action"]);
    const { requestId, action } = data;
    if (typeof requestId !== "string" || !uuid.test(requestId) ||
        (action !== "create" && action !== "query" && action !== "simulate")) {
      throw new HttpError(400, "订单信息不正确。");
    }
    return reply(await checkout(request, identity, requestId.toLowerCase(), action));
  });
}
