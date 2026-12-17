import { authenticate } from "../../../lib/auth";
import { handle, readJSON } from "../../../lib/http";
import { linkAccount } from "../../../lib/links";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return handle(() => linkAccount(request,authenticate(request).identity));
}
export function POST(request: Request) {
  return handle(async () => {
    const data = await readJSON(request);
    return linkAccount(request,authenticate(request).identity,data);
  });
}
