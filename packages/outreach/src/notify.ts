import type { Db } from "@huntgtm/core";
import type { TelegramBot } from "@huntgtm/channels";
import { approveMessage, listQueue, skipMessage } from "./queue.ts";

/** Push drafts that have not been pushed yet, one card each with Approve and Skip. */
export async function pushDrafts(db: Db, bot: Pick<TelegramBot, "send">, chatId: string, opts: { limit?: number; now?: Date } = {}): Promise<number> {
  const pushed = new Set((db.prepare("SELECT id FROM messages WHERE notified_at IS NOT NULL AND status = 'draft'").all() as { id: string }[]).map((r) => r.id));
  let n = 0;
  for (const q of listQueue(db, 200)) {
    if (n >= (opts.limit ?? 10) || pushed.has(q.id)) continue;
    const card = [
      `${q.tier ?? "?"} ${q.score ?? "?"} · ${q.person}${q.title ? `, ${q.title}` : ""} · ${q.company}`,
      `Why now: ${q.whyNow}`,
      q.subject ? `Subject: ${q.subject}` : "",
      "",
      q.body || "(connection request, no note)",
      q.issues.length ? `\nFix before approving: ${q.issues.map((i) => i.detail).join("; ")}` : "",
    ].filter((l, i) => l || i === 3).join("\n");
    const id8 = q.id.slice(0, 8);
    await bot.send(chatId, card, q.issues.length ? [{ text: "Skip", data: `s:${id8}` }] : [{ text: "Approve", data: `a:${id8}` }, { text: "Skip", data: `s:${id8}` }]);
    db.prepare("UPDATE messages SET notified_at = ? WHERE id = ?").run((opts.now ?? new Date()).toISOString(), q.id);
    n++;
  }
  return n;
}

export type TapResult = { approved: number; skipped: number; ignored: number; errors: string[] };

/**
 * Apply Approve and Skip taps. Taps from any chat other than yours are
 * ignored. A tap can approve or skip a draft, never send anything; approval
 * still refuses drafts that break the writing rules.
 */
export async function processTaps(db: Db, bot: Pick<TelegramBot, "taps" | "answer">, chatId: string, now = new Date()): Promise<TapResult> {
  const res: TapResult = { approved: 0, skipped: 0, ignored: 0, errors: [] };
  const offset = Number((db.prepare("SELECT value FROM kv WHERE key = 'telegram.offset'").get() as { value: string } | undefined)?.value ?? 0);
  const taps = await bot.taps(offset);
  for (const t of taps) {
    const m = /^([as]):([0-9a-f]{8})$/.exec(t.data);
    if (t.chatId !== String(chatId) || !m) {
      res.ignored++;
      continue;
    }
    const ids = db.prepare("SELECT id FROM messages WHERE id LIKE ? AND status = 'draft'").all(`${m[2]}%`) as { id: string }[];
    try {
      if (ids.length !== 1) throw new Error(ids.length ? "ambiguous draft" : "draft no longer waiting");
      if (m[1] === "a") {
        approveMessage(db, ids[0]!.id, undefined, now);
        res.approved++;
        await bot.answer(t.callbackId, "Approved. It goes out with the next send run.");
      } else {
        skipMessage(db, ids[0]!.id, "skipped from Telegram");
        res.skipped++;
        await bot.answer(t.callbackId, "Skipped.");
      }
    } catch (e) {
      res.errors.push(`${m[2]}: ${(e as Error).message}`);
      await bot.answer(t.callbackId, (e as Error).message);
    }
  }
  if (taps.length) {
    db.prepare("INSERT INTO kv (key, value) VALUES ('telegram.offset', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')").run(
      String(Math.max(...taps.map((t) => t.updateId)) + 1),
    );
  }
  return res;
}

export type Digest = {
  newSignals: Record<string, number>;
  draftsWaiting: number;
  approvedUnsent: number;
  sentToday: number;
  repliesWaiting: number;
  meetingsThisWeek: number;
  pausedInboxes: { address: string; reason: string | null }[];
};

/** The numbers for a daily digest. */
export function buildDigest(db: Db, now = new Date()): Digest {
  const day = new Date(now.getTime() - 86_400_000).toISOString();
  const week = new Date(now.getTime() - 7 * 86_400_000).toISOString();
  const n = (sql: string, ...p: string[]) => (db.prepare(sql).get(...p) as { n: number }).n;
  const sig = db.prepare("SELECT type, count(*) AS n FROM signals WHERE created_at >= ? GROUP BY type ORDER BY n DESC, type").all(day) as { type: string; n: number }[];
  return {
    newSignals: Object.fromEntries(sig.map((s) => [s.type, s.n])),
    draftsWaiting: n("SELECT count(*) AS n FROM messages WHERE status = 'draft'"),
    approvedUnsent: n("SELECT count(*) AS n FROM messages WHERE status = 'approved'"),
    sentToday: n("SELECT count(*) AS n FROM messages WHERE status = 'sent' AND sent_at >= ?", day),
    repliesWaiting: n("SELECT count(*) AS n FROM replies WHERE decision IS NULL AND class NOT IN ('out_of_office','rejection')"),
    meetingsThisWeek: n("SELECT count(*) AS n FROM events WHERE kind = 'meeting' AND occurred_at >= ?", week),
    pausedInboxes: db.prepare("SELECT address, paused_reason AS reason FROM senders WHERE status IN ('paused','limited','disconnected')").all() as { address: string; reason: string | null }[],
  };
}

export function formatDigest(d: Digest, workspace: string): string {
  const sig = Object.entries(d.newSignals).map(([t, n]) => `${n} ${t}`).join(", ") || "none";
  return [
    `huntgtm ${workspace}: daily digest`,
    `New signals (24h): ${sig}`,
    `Needs you: ${d.repliesWaiting} replies, ${d.draftsWaiting} drafts to review`,
    `Approved, not sent yet: ${d.approvedUnsent}`,
    `Sent (24h): ${d.sentToday}`,
    `Meetings booked (7 days): ${d.meetingsThisWeek}`,
    ...(d.pausedInboxes.length ? [`Paused: ${d.pausedInboxes.map((p) => `${p.address}${p.reason ? ` (${p.reason})` : ""}`).join("; ")}`] : []),
  ].join("\n");
}
