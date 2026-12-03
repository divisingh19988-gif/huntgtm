import { HuntError, suppressedReason, tx, type Db } from "@huntgtm/core";
import { LinkedInError, publicIdentifier, type LinkedInClient } from "@huntgtm/channels";
import type { Step } from "./queue.ts";
import { inHours, localTime } from "./send.ts";

/** Connection requests per day during warm-up, then the sender's own limit (default 15, never above 25). */
export const LINKEDIN_WARMUP = [5, 7, 10, 12, 15];
export const LINKEDIN_HARD_MAX = 25;
export const LINKEDIN_WEEKLY_MAX = 100;
/** Messages and other actions share this daily cap. */
export const LINKEDIN_ACTIONS_PER_DAY = 60;
/** Back-off after LinkedIn refuses invites: 24h, then 48h, then 72h. */
export const BACKOFF_HOURS = [24, 48, 72];

/** Connect without a note, wait for acceptance, message a day later, follow up after 3 more days. */
export const DEFAULT_LINKEDIN_SEQUENCE: Step[] = [
  { id: "s1", kind: "linkedin_invite", step: "first", next: "s2" },
  { id: "s2", kind: "wait", days: 1, next: "s3" },
  { id: "s3", kind: "linkedin_message", step: "first", next: "s4" },
  { id: "s4", kind: "wait", days: 3, next: "s5" },
  { id: "s5", kind: "linkedin_message", step: "followup", next: null },
];

type Sender = { id: string; address: string; provider: string; timezone: string; active_hours: string; daily_limit: number; warmup_started_on: string | null; status: string; limited_until: string | null; backoff_step: number };

export function linkedinInviteCap(sender: Pick<Sender, "daily_limit" | "warmup_started_on" | "timezone">, at: Date): number {
  const limit = Math.min(sender.daily_limit, LINKEDIN_HARD_MAX);
  if (!sender.warmup_started_on) return limit;
  const day = Math.floor((Date.parse(localTime(at, sender.timezone).date) - Date.parse(sender.warmup_started_on)) / 86_400_000);
  if (day < 0) return 0;
  return Math.min(limit, LINKEDIN_WARMUP[day] ?? Infinity);
}

export function addLinkedInSender(db: Db, s: { id: string; label: string; accountId: string; provider: string; timezone: string; dailyLimit?: number; warmupStartedOn?: string }) {
  const limit = s.dailyLimit ?? 15;
  if (!(limit >= 1 && limit <= LINKEDIN_HARD_MAX)) throw new HuntError(400, "bad_limit", `LinkedIn daily limit must be 1 to ${LINKEDIN_HARD_MAX}`);
  db.prepare(
    "INSERT INTO senders (id, channel, label, address, provider, timezone, daily_limit, warmup_started_on) VALUES (?, 'linkedin', ?, ?, ?, ?, ?, ?)",
  ).run(s.id, s.label, s.accountId, s.provider, s.timezone, limit, s.warmupStartedOn ?? null);
}

function counts(db: Db, sender: Sender, at: Date) {
  const today = localTime(at, sender.timezone).date;
  const rows = db
    .prepare(
      `SELECT m.kind, m.sent_at FROM messages m JOIN leads l ON l.id = m.lead_id
       WHERE l.sender_id = ? AND m.channel = 'linkedin' AND m.status = 'sent' AND m.sent_at >= ?`,
    )
    .all(sender.id, new Date(at.getTime() - 8 * 86_400_000).toISOString()) as { kind: string; sent_at: string }[];
  const weekAgo = at.getTime() - 7 * 86_400_000;
  return {
    invitesToday: rows.filter((r) => r.kind === "linkedin_invite" && localTime(new Date(r.sent_at), sender.timezone).date === today).length,
    invitesWeek: rows.filter((r) => r.kind === "linkedin_invite" && Date.parse(r.sent_at) > weekAgo).length,
    actionsToday: rows.filter((r) => r.kind !== "linkedin_invite" && localTime(new Date(r.sent_at), sender.timezone).date === today).length,
  };
}

export type LinkedInOutcome =
  | { messageId: string; status: "sent"; kind: string }
  | { messageId: string; status: "held"; reason: string }
  | { messageId: string; status: "skipped"; reason: string }
  | { messageId: string; status: "failed"; error: string };

export type LinkedInRunOptions = {
  clients: Record<string, LinkedInClient>;
  now?: Date;
  /** Random source, injectable for tests. */
  rng?: () => number;
  /** Waits between actions, injectable for tests. */
  sleep?: (ms: number) => Promise<void>;
  /** Share of ticks that act at all (default 0.25), so activity is spread over the day. */
  tickChance?: number;
  /** Most actions per sender in one tick. */
  perTick?: number;
};

/**
 * One scheduler tick for LinkedIn. Call it every few minutes; most ticks do
 * nothing on purpose. Every rule from docs/SAFETY.md is enforced here.
 */
export async function linkedinTick(db: Db, opts: LinkedInRunOptions): Promise<{ acted: boolean; outcomes: LinkedInOutcome[] }> {
  const now = opts.now ?? new Date();
  const rng = opts.rng ?? Math.random;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((ok) => setTimeout(ok, ms)));
  if (rng() > (opts.tickChance ?? 0.25)) return { acted: false, outcomes: [] };

  const senders = db.prepare("SELECT * FROM senders WHERE channel = 'linkedin' AND status IN ('active','limited')").all() as Sender[];
  const outcomes: LinkedInOutcome[] = [];

  for (const sender of senders) {
    if (!inHours(sender, now)) continue;
    const client = opts.clients[sender.provider];
    if (!client) continue;

    // While backing off, no invites; messages to existing connections may continue.
    const limited = sender.status === "limited";
    const c = counts(db, sender, now);
    let invitesLeft = Math.min(linkedinInviteCap(sender, now) - c.invitesToday, LINKEDIN_WEEKLY_MAX - c.invitesWeek);
    if (limited) invitesLeft = sender.limited_until && now.toISOString() >= sender.limited_until ? Math.min(invitesLeft, 1) : 0;
    let actionsLeft = LINKEDIN_ACTIONS_PER_DAY - c.actionsToday;
    let budget = opts.perTick ?? 2;

    const due = db
      .prepare(
        `SELECT m.id, m.kind, m.body, m.step_id, l.id AS lead_id, l.stage, l.frozen, l.sender_id,
                s.status AS seq_status, s.revision AS seq_rev, s.approved_revision, s.steps,
                p.id AS person_id, p.linkedin_url, p.linkedin_provider_id, p.email, a.name AS company
         FROM messages m JOIN leads l ON l.id = m.lead_id JOIN sequences s ON s.id = l.sequence_id
         JOIN people p ON p.id = l.person_id LEFT JOIN accounts a ON a.id = p.account_id
         WHERE m.status = 'approved' AND m.channel = 'linkedin' AND (l.sender_id IS NULL OR l.sender_id = ?)
         ORDER BY CASE m.kind WHEN 'linkedin_invite' THEN 1 ELSE 0 END, m.approved_at`,
      )
      .all(sender.id) as Record<string, string | number | null>[];

    for (const r of due) {
      if (budget <= 0) break;
      const id = r.id as string;
      const kind = r.kind as string;
      const isReply = kind === "reply";
      if (!isReply && (!["approved", "active"].includes(r.seq_status as string) || r.approved_revision !== r.seq_rev)) continue;
      if (!isReply && (r.frozen || ["replied", "meeting_booked", "skipped", "failed"].includes(r.stage as string))) continue;
      const why = suppressedReason(db, { email: r.email as string | null, linkedinUrl: r.linkedin_url as string | null, company: r.company as string | null });
      if (why) {
        db.prepare("UPDATE messages SET status = 'skipped', skip_reason = ?, revision = revision + 1 WHERE id = ?").run(`do-not-contact: ${why}`, id);
        outcomes.push({ messageId: id, status: "skipped", reason: `do-not-contact: ${why}` });
        continue;
      }
      if (kind === "linkedin_invite" && invitesLeft <= 0) continue;
      if (kind !== "linkedin_invite" && (actionsLeft <= 0 || !["accepted", "messaged", "followed_up", "replied"].includes(r.stage as string))) continue;
      if (!r.linkedin_url) {
        outcomes.push({ messageId: id, status: "held", reason: "person has no LinkedIn URL" });
        continue;
      }

      try {
        let pid = r.linkedin_provider_id as string | null;
        if (!pid) {
          pid = await client.resolve(publicIdentifier(r.linkedin_url as string));
          db.prepare("UPDATE people SET linkedin_provider_id = ? WHERE id = ?").run(pid, r.person_id as string);
        }
        let res: { providerId: string };
        try {
          res = kind === "linkedin_invite" ? await client.invite(pid, (r.body as string) || undefined) : await client.message(pid, r.body as string);
        } catch (e) {
          if (e instanceof LinkedInError && e.kind === "already" && kind === "linkedin_invite") res = { providerId: "already-invited" };
          else throw e;
        }
        markSent(db, { messageId: id, leadId: r.lead_id as string, senderId: sender.id, kind, stepId: r.step_id as string, steps: r.steps as string, providerId: res.providerId, now });
        if (kind === "linkedin_invite") {
          invitesLeft--;
          if (limited) {
            db.prepare("UPDATE senders SET status = 'active', limited_until = NULL, backoff_step = 0 WHERE id = ?").run(sender.id);
            sender.status = "active";
          }
        } else actionsLeft--;
        budget--;
        outcomes.push({ messageId: id, status: "sent", kind });
        await sleep(5_000 + Math.floor(rng() * 25_000)); // 5 to 30 seconds, like a person
      } catch (e) {
        if (e instanceof LinkedInError && e.kind === "limit") {
          const step = Math.min(sender.backoff_step, BACKOFF_HOURS.length - 1);
          const until = new Date(now.getTime() + BACKOFF_HOURS[step]! * 3_600_000).toISOString();
          db.prepare("UPDATE senders SET status = 'limited', limited_until = ?, backoff_step = backoff_step + 1 WHERE id = ?").run(until, sender.id);
          outcomes.push({ messageId: id, status: "held", reason: `LinkedIn limit: invites paused until ${until}` });
          invitesLeft = 0;
          continue;
        }
        if (e instanceof LinkedInError && e.kind === "auth") {
          db.prepare("UPDATE senders SET status = 'disconnected' WHERE id = ?").run(sender.id);
          outcomes.push({ messageId: id, status: "held", reason: "LinkedIn account needs reconnecting" });
          break;
        }
        const error = (e as Error).message.slice(0, 300);
        db.prepare("UPDATE messages SET status = 'failed', error = ?, revision = revision + 1 WHERE id = ?").run(error, id);
        outcomes.push({ messageId: id, status: "failed", error });
      }
    }
  }
  return { acted: true, outcomes };
}

function markSent(db: Db, a: { messageId: string; leadId: string; senderId: string; kind: string; stepId: string; steps: string; providerId: string; now: Date }) {
  const steps = JSON.parse(a.steps) as Step[];
  const cur = steps.find((s) => s.id === a.stepId);
  const next = cur?.next ? steps.find((s) => s.id === cur.next) : undefined;
  const after = next?.kind === "wait" ? steps.find((s) => s.id === next.next) : next;
  tx(db, () => {
    db.prepare("UPDATE messages SET status = 'sent', sent_at = ?, provider_id = ?, revision = revision + 1 WHERE id = ?").run(a.now.toISOString(), a.providerId, a.messageId);
    if (a.kind === "reply") return void db.prepare("UPDATE leads SET sender_id = coalesce(sender_id, ?) WHERE id = ?").run(a.senderId, a.leadId);
    if (a.kind === "linkedin_invite") {
      // Nothing else happens until they accept; syncAcceptances schedules the next step.
      db.prepare("UPDATE leads SET sender_id = ?, stage = 'invited', current_step = ?, next_action_at = NULL, updated_at = ?, revision = revision + 1 WHERE id = ?").run(
        a.senderId, after?.id ?? null, a.now.toISOString(), a.leadId,
      );
      return;
    }
    const nextAt = next?.kind === "wait" ? new Date(a.now.getTime() + next.days * 86_400_000).toISOString() : after ? a.now.toISOString() : null;
    db.prepare(
      `UPDATE leads SET sender_id = ?, stage = CASE WHEN stage IN ('accepted','queued') THEN 'messaged' ELSE 'followed_up' END,
       current_step = ?, next_action_at = ?, updated_at = ?, revision = revision + 1 WHERE id = ?`,
    ).run(a.senderId, after?.id ?? null, nextAt, a.now.toISOString(), a.leadId);
  });
}

/**
 * Mark invited leads as accepted when they show up in the account's
 * connections, and schedule the next step after the sequence's wait.
 * Acceptances can arrive hours late, so this looks back two weeks.
 */
export async function syncAcceptances(db: Db, client: LinkedInClient, now = new Date()): Promise<number> {
  const relations = await client.relations(new Date(now.getTime() - 14 * 86_400_000));
  if (!relations.length) return 0;
  const byId = new Map(relations.map((r) => [r.providerId, r]));
  const bySlug = new Map(relations.map((r) => [r.publicIdentifier, r]));
  const invited = db
    .prepare(
      `SELECT l.id, l.current_step, s.steps, p.linkedin_provider_id, p.linkedin_url FROM leads l
       JOIN sequences s ON s.id = l.sequence_id JOIN people p ON p.id = l.person_id WHERE l.stage = 'invited'`,
    )
    .all() as { id: string; current_step: string | null; steps: string; linkedin_provider_id: string | null; linkedin_url: string | null }[];
  let n = 0;
  for (const l of invited) {
    let slug = "";
    try { slug = l.linkedin_url ? publicIdentifier(l.linkedin_url) : ""; } catch { /* keep empty */ }
    const rel = (l.linkedin_provider_id && byId.get(l.linkedin_provider_id)) || (slug && bySlug.get(slug));
    if (!rel) continue;
    const steps = JSON.parse(l.steps) as Step[];
    // The wait between the invite and the first message counts from acceptance.
    const wait = steps.find((s) => s.kind === "wait" && s.next === l.current_step) as { days: number } | undefined;
    const at = new Date(Math.max(Date.parse(rel.connectedAt), 0) + (wait?.days ?? 0) * 86_400_000).toISOString();
    db.prepare("UPDATE leads SET stage = 'accepted', next_action_at = ?, updated_at = ?, revision = revision + 1 WHERE id = ?").run(at, now.toISOString(), l.id);
    n++;
  }
  return n;
}
