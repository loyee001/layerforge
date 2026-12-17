import { handle, HttpError } from "../../../../lib/http";
import { receivePayment } from "../../../../lib/payment";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const limit = 32 * 1024;

// Verify exactly the bytes Loyee Pay signed. Do not decode or serialize them first.
async function readRaw(request: Request) {
  if (!/^application\/json\b/i.test(request.headers.get("content-type") ?? "")) {
    throw new HttpError(415, "通知格式不正确。");
  }
  const stream = request.body?.getReader();
  if (!stream) throw new HttpError(400, "缺少通知内容。");
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { value, done } = await stream.read();
    if (done) break;
    length += value.length;
    if (length > limit) {
      void stream.cancel().catch(() => {});
      throw new HttpError(413, "通知过长。");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks, length);
}

export function POST(request: Request) {
  return handle(async () => {
    receivePayment(request, await readRaw(request));
    return new Response(null, { status:204, headers:{ "Cache-Control":"no-store" } });
  });
}
