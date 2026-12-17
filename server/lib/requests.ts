import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { chosenColors, speeds, withColors } from "../app/catalog";
import {
  maxNoteLength, pageSize, statusText, type ReviewStatus, type ReviewedRequest,
  type RequestList, type ReviewEvent,
} from "../app/review-types";
import { type Identity, requireApplicant, requireOwner } from "./auth";
import { transaction } from "./db";
import { checkKeys, HttpError, type Input, reply, uuid } from "./http";
import { availablePayMode } from "./payment";
import { scope } from "./links";
import { quote } from "./growth";

const rulesVersion = "2026-12-17.1";
const stale = "申请已更新，请刷新并查看最新审核记录。";

// The state is derived from the last immutable event. The indexed lookup
// works for brand new requests with no events as well as repeated appeals.
const state = "COALESCE(e.status, 'pending')";
const from = `FROM print_requests r LEFT JOIN review_events e ON
  e.request_id = r.id AND e.revision = (
    SELECT MAX(revision) FROM review_events WHERE request_id = r.id
  )`;
const columns = `r.id, r.name, r.material, r.color, r.speed, r.created_at AS createdAt,
  COALESCE((SELECT SUM(points) FROM growth_spending WHERE request_id=r.id),0) AS growthCost,
  CASE WHEN EXISTS(SELECT 1 FROM native_submissions ns WHERE ns.request_id=r.id) THEN 'mini' ELSE u.mode END AS source, COALESCE(p.amount_fen, 0) AS amountFen, COALESCE(p.refunded_fen, 0) AS refundedFen,
  COALESCE(p.status, 'none') AS payStatus, p.mode AS payMode,
  ` + state + ` AS status, COALESCE(e.revision, 0) AS revision ` + from + `
  JOIN users u ON u.id = r.user_id
  LEFT JOIN payment_orders p ON p.request_id = r.id`;
const summary = "SELECT " + columns;
const inboxSummary = "SELECT a.username AS applicantName, " + columns +
  " LEFT JOIN browser_imports b ON b.visitor_id=r.user_id LEFT JOIN account_links l ON l.app_user_id=r.user_id"+
  " LEFT JOIN accounts a ON a.user_id=COALESCE(b.account_id,l.account_id,r.user_id)";
type Summary = Omit<ReviewedRequest, "events" | "payMode" | "colors"> & {
  source: "web" | "wechat" | "dev" | "mini";
  payMode: "wechat" | "demo" | null;
};

function withEvents(db: DatabaseSync, rows: Summary[]): ReviewedRequest[] {
  const byId = new Map<string, ReviewedRequest>();
  for (const row of rows) {
    // Existing charges keep their original mode across configuration changes.
    const payMode = row.payMode ?? (row.status === "approved" ? "off" : availablePayMode(row.source));
    if (row.applicantName === null) delete row.applicantName;
    byId.set(row.id, { ...withColors(row), payMode, events: [] });
  }
  const ids = rows.filter(row => row.revision > 0).map(row => row.id);
  if (ids.length) {
    const slots = ids.map(() => "?").join(",");
    const history = db.prepare(`SELECT request_id AS requestId, revision, status, note, created_at AS createdAt
      FROM review_events WHERE request_id IN (` + slots + `) ORDER BY revision`)
      .all(...ids) as (ReviewEvent & {requestId: string})[];
    for (const {requestId, ...event} of history) byId.get(requestId)!.events.push(event);
  }
  return [...byId.values()];
}

export function list(identity: Identity, params: URLSearchParams) {
  const inbox = params.get("inbox") === "1";
  if (inbox) requireOwner(identity);
  else requireApplicant(identity);
  const filter = params.get("filter") ?? "all";
  if (filter !== "all" && !Object.hasOwn(statusText, filter)) throw new HttpError(400, "请选择有效的审核状态。");
  const offset = params.get("offset") ?? "0";
  if (!/^\d{1,9}$/.test(offset)) throw new HttpError(400, "分页位置无效。");
  return transaction("read", db => {
    const {clause, args:scoped} = inbox ? {clause:"1=1",args:[]} : scope(db,identity);
    const where = " WHERE "+clause;
    const condition = filter === "all" ? "" : " AND " + state + " = ?";
    const args = filter === "all" ? scoped : [...scoped, filter];
    const grouped = db.prepare("SELECT " + state + " AS current, count(*) AS total " + from + where + " GROUP BY current")
      .all(...scoped) as { current: ReviewStatus; total: number }[];
    const counts: RequestList["counts"] = { all:0, pending:0, approved:0, rejected:0, appealed:0 };
    for (const group of grouped) {
      counts[group.current] = group.total;
      counts.all += group.total;
    }
    const rows = db.prepare((inbox ? inboxSummary : summary) + where + condition +
      " ORDER BY COALESCE(e.created_at, r.created_at) DESC, r.rowid DESC LIMIT ? OFFSET ?")
      .all(...args, pageSize, Number(offset)) as Summary[];
    return { rows: withEvents(db, rows), counts };
  });
}

export function submit(identity: Identity, data: Input) {
  requireApplicant(identity);
  checkKeys(data, ["id","name","speed","material","colors","rulesAccepted","qualityConfirmed","growthCost"]);
  if (data.growthCost !== undefined && data.growthCost !== 0 && data.growthCost !== 5) {
    throw new HttpError(400,"申请成长值格式不正确。");
  }
  if (data.rulesAccepted !== true) throw new HttpError(400, "请先阅读并同意《3D 打印规则须知》。");
  if (typeof data.id !== "string" || !uuid.test(data.id)) throw new HttpError(400, "申请编号无效。");
  const id = data.id.toLowerCase();
  const name = typeof data.name === "string" ? data.name.trim() : "";
  if (!name || [...name].length > 80 || /[\x00-\x1f\x7f\u2028\u2029\ud800-\udfff]/u.test(name)) {
    throw new HttpError(400, "打印名称应为 1 到 80 个字，不能包含换行。");
  }
  const { material, speed } = data;
  if(material!=="PLA") throw new HttpError(400,"目前只开放 PLA 耗材。");
  const selection=chosenColors(data.colors);
  if(!selection) throw new HttpError(400,"请从黑色、白色、黄色中选择至少一种颜色，不能重复。");
  const color=selection.join("、");
  if (typeof speed !== "number" || !speeds.some(n => n === speed)) throw new HttpError(400, "请选择有效的打印速度。");
  if (speed > 100 && data.qualityConfirmed !== true) {
    throw new HttpError(400, "高速打印可能影响打印质量，请确认后再提交申请。");
  }
  if ("qualityConfirmed" in data && typeof data.qualityConfirmed !== "boolean") {
    throw new HttpError(400, "打印质量确认格式错误。");
  }
  return transaction("write", db => {
    const existing = db.prepare(summary + " WHERE r.id = ? AND r.user_id = ?").get(id, identity.userId) as Summary | undefined;
    if (existing) {
      if (existing.material !== material || existing.name !== name || existing.color !== color || existing.speed !== speed) {
        throw new HttpError(409, "申请内容已改变，请重新发起申请。");
      }
      return reply(withEvents(db, [existing])[0]); // An acknowledged retry is not another submission.
    }

    const now = Date.now();
    const cutoff = new Date(now - 60_000).toISOString();
    const recent = db.prepare(`SELECT count(*) AS total, count(*) FILTER (WHERE user_id = ?) AS mine
       FROM print_requests WHERE created_at > ?`).get(identity.userId, cutoff)!;
    if (Number(recent.mine) >= 6 || Number(recent.total) >= 120) {
      throw new HttpError(429, "申请过于频繁，请稍等一分钟再试。");
    }
    const debit = quote(db,identity,data.growthCost,now);
    const createdAt = new Date(now).toISOString();
    const result = db.prepare(`INSERT INTO print_requests(id,user_id,name,color,speed,created_at,rules_version,quality_confirmed,material)
      VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING`)
      .run(id, identity.userId, name, color, speed, createdAt, rulesVersion, speed > 100 ? 1 : 0, material);
    if (!result.changes) throw new HttpError(409, "申请编号已使用，请重新发起申请。");
    if(identity.native) db.prepare("INSERT INTO native_submissions(request_id) VALUES (?)").run(id);
    debit(id);
    const saved = db.prepare(summary + " WHERE r.id = ?").get(id) as Summary;
    return reply(withEvents(db, [saved])[0], 201);
  });
}

export function decide(identity: Identity, data: Input) {
  checkKeys(data, ["requestId","actionId","status","revision","note","amountFen"]);
  const { revision, status } = data;
  if (typeof data.requestId !== "string" || !uuid.test(data.requestId) ||
      typeof data.actionId !== "string" || !uuid.test(data.actionId) ||
      typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 0 || revision >= Number.MAX_SAFE_INTEGER ||
      (status !== "approved" && status !== "rejected" && status !== "appealed") ||
      typeof data.note !== "string") {
    throw new HttpError(400, "操作信息不完整，请刷新后重试。");
  }
  const requestId = data.requestId.toLowerCase();
  const actionId = data.actionId.toLowerCase();
  const appeal = status === "appealed";
  if (appeal) requireApplicant(identity);
  else requireOwner(identity);
  const amount = data.amountFen === undefined ? 0 : data.amountFen;
  if (typeof amount !== "number" || !Number.isSafeInteger(amount) || amount < 0 || amount > 99999999 ||
      (status !== "approved" && amount > 0)) {
    throw new HttpError(400, "只有审核通过时才能定价，金额须为 0 到 99999999 之间的整数，单位为分。");
  }
  const note = data.note.trim();
  if (status !== "approved" && !note) {
    throw new HttpError(400, appeal ? "请填写申诉理由。" : "请说明未通过的原因。");
  }
  if ([...note].length > maxNoteLength || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\ud800-\udfff]/u.test(note)) {
    throw new HttpError(400, "请使用正常文字，最多填写 500 个字。");
  }
  return transaction("write", db => {
    const access = appeal ? scope(db,identity) : null;
    const row = db.prepare(summary + " WHERE r.id = ?" + (access ? " AND "+access.clause : ""))
      .get(requestId,...(access?.args ?? [])) as Summary | undefined;
    if (!row) throw new HttpError(404, "没有找到这份申请。");
    if (row.source !== "web" && row.source!=="mini" && status === "approved" && data.amountFen === undefined) {
      throw new HttpError(400, "请明确填写金额，免费通过请填写 0。");
    }
    const result = { status, revision:revision + 1 };
    const retry = db.prepare(`SELECT 1 FROM review_events WHERE action_id = ? AND request_id = ?
      AND actor_id = ? AND revision = ? AND status = ? AND note = ?`)
      .get(actionId, requestId, identity.userId, result.revision, status, note);
    if (retry && (status !== "approved" || row.amountFen === amount)) return reply(result);
    if (revision !== row.revision) throw new HttpError(409, stale);
    const allowed = appeal ? row.status === "rejected" : row.status === "pending" || row.status === "appealed";
    if (!allowed) throw new HttpError(409, appeal ? "只有未通过的申请可以申诉。" : "这份申请已经审核过了。");
    const mode = amount > 0 ? availablePayMode(row.source) : "off";
    if (amount > 0 && (mode === "off" || row.source === "web")) {
      throw new HttpError(409, "这份申请暂不支持收款，请选择免费通过或检查支付设置。");
    }
    const now = new Date().toISOString();
    const event = db.prepare(`INSERT INTO review_events(request_id,revision,action_id,actor_id,status,note,created_at)
      VALUES(?,?,?,?,?,?,?) ON CONFLICT DO NOTHING`)
      .run(requestId, result.revision, actionId, identity.userId, status, note, now);
    if (!event.changes) throw new HttpError(409, stale);
    // Approval and the amount payable must either both persist or both roll back.
    if (amount > 0) {
      db.prepare(`INSERT INTO payment_orders(request_id,order_id,amount_fen,mode,status,created_at,updated_at)
        VALUES(?,?,?,?,'unpaid',?,?)`)
        .run(requestId, randomUUID().replaceAll("-", ""), amount, mode, now, now);
    }
    return reply(result, 201);
  });
}
