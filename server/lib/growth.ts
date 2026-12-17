import type { DatabaseSync } from "node:sqlite";
import { requireApplicant, type Identity } from "./auth";
import { transaction } from "./db";
import { HttpError, reply } from "./http";
import { scope } from "./links";

const freeLimit = 3;
const cost = 5;
const reward = (day: number) => Math.min(15, day+3);
const dateFormat = new Intl.DateTimeFormat("en-CA",{
  timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit",day:"2-digit",
});
const dateOf = (now: number) => dateFormat.format(new Date(now));

function totals(sql: DatabaseSync, identity: Identity, now: number) {
  const {ids,clause,args} = scope(sql,identity);
  const today = dateOf(now);
  const slots = ids.map(()=>"?").join(",");
  const earned = sql.prepare("SELECT COUNT(DISTINCT day) AS days,COALESCE(MAX(CASE WHEN day=? THEN points END),0) AS today "+
    "FROM daily_checkins WHERE user_id IN ("+slots+")").get(today,...ids)!;
  const wallet = sql.prepare("SELECT COALESCE((SELECT SUM(points) FROM daily_checkins WHERE user_id=?),0) "+
    "- COALESCE((SELECT SUM(points) FROM growth_spending WHERE user_id=?),0) AS balance");
  const wallets = ids.map(id=>({id,balance:Number(wallet.get(id,id)!.balance)}));
  const balance = wallets.reduce((sum,w)=>sum+w.balance,0);
  const days = Number(earned.days);
  const checked = !!earned.today;
  const total = Number(sql.prepare("SELECT COUNT(*) AS n FROM print_requests r WHERE "+clause).get(...args)!.n);
  const free = Math.max(0, freeLimit-total);
  const info = {
    today, checked, days, balance, free, total, cost:free ? 0 : cost,
    todayReward:checked ? Number(earned.today) : reward(days+1),
    nextReward:reward(days+1), nextReset:Date.parse(today+"T00:00:00+08:00")+86400000,
  };
  return {info, wallets,slots,ids};
}

function details(sql: DatabaseSync, identity: Identity, now: number) {
  const {info,slots,ids} = totals(sql,identity,now);
  const entries = sql.prepare("SELECT created_at AS time,points AS delta FROM daily_checkins WHERE user_id IN ("+slots+") "+
    "UNION ALL SELECT MAX(created_at) AS time,-SUM(points) AS delta FROM growth_spending WHERE user_id IN ("+slots+") "+
    "GROUP BY request_id ORDER BY time DESC LIMIT 8").all(...ids,...ids);
  return { ...info, history:entries.map(e=>({day:dateOf(Number(e.time)),delta:Number(e.delta)})) };
}

export function growth(identity: Identity, claim=false) {
  requireApplicant(identity);
  return transaction(claim ? "write":"read",sql=>{
    const now = Date.now();
    let awarded = 0;
    if (claim) {
      const {info} = totals(sql,identity,now);
      if (!info.checked) {
        const result = sql.prepare("INSERT INTO daily_checkins(user_id,day,points,created_at) VALUES(?,?,?,?) "+
          "ON CONFLICT(user_id,day) DO NOTHING").run(identity.userId,info.today,info.todayReward,now);
        if (result.changes) awarded = info.todayReward;
      }
    }
    return reply({...details(sql,identity,now),awarded});
  });
}

// Calculate the charge within the request write transaction, after deduplication.
// A changed free allowance must never convert a free submission into a paid one.
export function quote(sql: DatabaseSync, identity: Identity, confirmed: unknown, now: number) {
  const {info,wallets} = totals(sql,identity,now);
  if (info.balance < info.cost) {
    throw new HttpError(409,"成长值不足，还差 "+(info.cost-info.balance)+" 点。可以通过每日签到获得成长值。");
  }
  if ((confirmed ?? 0) !== info.cost) {
    throw new HttpError(409, info.cost ? "免费次数已用完，请确认花费 5 点成长值后再提交。" : "还有免费次数，请刷新后免费提交。");
  }
  return (requestId: string) => {
    let remaining = info.cost;
    // Spend the submitting identity's points first, then the linked balance.
    for (const wallet of wallets) {
      const points = Math.min(wallet.balance,remaining);
      if (points > 0) {
        sql.prepare("INSERT INTO growth_spending(request_id,user_id,points,created_at) VALUES (?,?,?,?)")
          .run(requestId,wallet.id,points,now);
        remaining -= points;
      }
    }
    if (remaining !== 0) throw new HttpError(409,"成长值已变化，请刷新后重试。");
  };
}
