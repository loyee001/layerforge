import { currentMember, manageAccount, memberSignout } from "../../../lib/accounts";
import { handle, readJSON } from "../../../lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return handle(() => currentMember(request));
}
export function POST(request: Request) {
  return handle(async () => manageAccount(request,await readJSON(request)));
}
export function DELETE(request: Request) {
  return handle(() => memberSignout(request));
}
