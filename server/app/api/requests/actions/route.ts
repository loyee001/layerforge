import { authenticate } from "../../../../lib/auth";
import { handle, readJSON } from "../../../../lib/http";
import { decide } from "../../../../lib/requests";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function POST(request: Request) {
  return handle(async () => {
    const data = await readJSON(request);
    return decide(authenticate(request).identity, data);
  });
}
