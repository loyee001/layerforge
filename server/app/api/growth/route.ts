import { authenticate } from "../../../lib/auth";
import { growth } from "../../../lib/growth";
import { checkKeys, handle, readJSON } from "../../../lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return handle(() => growth(authenticate(request).identity));
}
export function POST(request: Request) {
  return handle(async () => {
    checkKeys(await readJSON(request),[]);
    return growth(authenticate(request).identity,true);
  });
}
