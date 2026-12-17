export const uuid = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;
export type Input = Record<string, unknown>;

export class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export function reply(data: unknown, status = 200) {
  return Response.json(data, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      "Vary": "Authorization, Cookie",
      "Cross-Origin-Resource-Policy": "same-origin",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}

export async function handle(run: () => Response | Promise<Response>) {
  try {
    return await run();
  } catch (error) {
    if (error instanceof HttpError) return reply({ error: error.message }, error.status);
    // Do not log raw login requests, provider URLs, secret values or request data.
    const code = error instanceof Error && "code" in error ? error.code : "";
    console.error("Dayin API:", typeof code === "string" && /^ERR_[A-Z_]+$/.test(code) ? code : "internal error");
    return reply({ error: "工坊暂时无法响应，请稍后重试。" }, 500);
  }
}

export async function readJSON(request: Request): Promise<Input> {
  const type = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (type !== "application/json") throw new HttpError(415, "请使用 JSON 格式提交。");
  const reader = request.body?.getReader();
  if (!reader) throw new HttpError(400, "请填写请求内容。");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let source = "";
  let size = 0;
  try {
    // Bound chunked bodies too. Even 500 escaped UTF-16 pairs fit in 8 KiB.
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 8192) {
        void reader.cancel().catch(() => {});
        throw new HttpError(413, "内容过长，请精简后重试。");
      }
      source += decoder.decode(value, { stream: true });
    }
    const data = JSON.parse(source + decoder.decode());
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new SyntaxError();
    return data;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, "无法读取内容，请检查 JSON 格式。");
  }
}

export function checkKeys(data: Input, allowed: string[]) {
  if (Object.keys(data).some(key => !allowed.includes(key))) {
    throw new HttpError(400, "提交的字段不正确。");
  }
}
