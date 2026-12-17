import { authenticate, login, logout } from "../../../lib/auth";
import { handle, readJSON, reply } from "../../../lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return handle(() => reply(authenticate(request).identity));
}

export function POST(request: Request) {
  return handle(async () => login(request, await readJSON(request)));
}

export function DELETE(request: Request) {
  return handle(() => logout(request));
}
