import { authenticate } from "../../../lib/auth";
import { handle, readJSON, reply } from "../../../lib/http";
import { list, submit } from "../../../lib/requests";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return handle(() => reply(list(authenticate(request).identity, new URL(request.url).searchParams)));
}

export function POST(request: Request) {
  return handle(async () => {
    const data = await readJSON(request);
    return submit(authenticate(request).identity, data);
  });
}
