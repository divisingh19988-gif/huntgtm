import { HuntError, notFound, staleRevision, suppressedReason, tx, updateWithRevision, type Db } from "@huntgtm/core";
import type { EmailTransport } from "@huntgtm/channels";
import type { Step } from "./queue.ts";

/** New inboxes ramp up: day 1 to 5 of warm-up, then the sender's own daily limit. */
export const EMAIL_WARMUP = [5, 8, 12, 16, 20];

/** Approve a sequence at its current revision. Editing steps later needs a new approval. */
export function approveSequence(db: Db, id: string, expectedRevision?: number): number {
  const s = db.prepare("SELECT revision FROM sequences WHERE id = ?").get(id) as { revision: number } | undefined;
  if (!s) throw notFound("sequence", id);
  if (expectedRevision != null && expectedRevision !== s.revision) throw staleRevision("sequences", id, expectedRevision, s.revision);
  // Approval itself bumps the revision; the approved revision is the one after this write.
  return tx(db, () => {
    const rev = updateWithRevision(db, "sequences", id, s.revision, { status: "approved" });
    db.prepare("UPDATE sequences SET approved_revision = ? WHERE id = ?").run(rev, id);
    return rev;
  });
}

export function addEmailSender(
  db: Db,
  s: { id: string; label: string; address: string; provider: string; timezone: string; dailyLimit: number; activeHours?: string; warmupStartedOn?: string },
) {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.address)) throw new HuntError(400, "bad_address", `not an email address: ${s.address}`);
  if (!/^\d{2}:\d{2}-\d{2}:\d{2}$/.test(s.activeHours ?? "08:30-18:00")) throw new HuntError(400, "bad_hours", "active hours look like 08:30-18:00");
  db.prepare(
    "INSERT INTO senders (id, channel, label, address, provider, timezone, active_hours, daily_limit, warmup_started_on) VALUES (?, 'email', ?, ?, ?, ?, ?, ?, ?)",
  ).run(s.id, s.label, s.address.toLowerCase(), s.provider, s.timezone, s.activeHours ?? "08:30-18:00", s.dailyLimit, s.warmupStartedOn ?? null);
}

/** Local weekday (1 Mon to 7 Sun), HH:MM and YYYY-MM-DD in a timezone. */
export function localTime(at: Date, timeZone: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "short", hour: "2-digit", minute: "2-digit", year: "numeric", month: "2-digit", day: "2-digit", hourCycle: "h23" })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
  const weekday = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(parts.weekday!) + 1;
  return { weekday, hm: `${parts.hour}:${parts.minute}`, date: `${parts.year}-${parts.month}-${parts.day}` };
}

type SenderRow = { id: string; address: string; label: string; provider: string; timezone: string; active_hours: string; daily_limit: number; warmup_started_on: string | null; status: string };

export function inHours(sender: Pick<SenderRow, "timezone" | "active_hours">, at: Date): boolean {
  const { weekday, hm } = localTime(at, sender.timezone);
  const [from, to] = sender.active_hours.split("-") as [string, string];
  return weekday <= 5 && hm >= from && hm < to;
}

/** Today's cap for a sender, including warm-up. */
export function capFor(sender: Pick<SenderRow, "daily_limit" | "warmup_started_on" | "timezone">, at: Date): number {
  if (!sender.warmup_started_on) return sender.daily_limit;
  const today = localTime(at, sender.timezone).date;
  const day = Math.floor((Date.parse(today) - Date.parse(sender.warmup_started_on)) / 86_400_000);
  if (day < 0) return 0;
  return Math.min(sender.daily_limit, EMAIL_WARMUP[day] ?? Infinity);
}

function sentToday(db: Db, sender: SenderRow, at: Date): number {
  const today = localTime(at, sender.timezone).date;
  const rows = db
    .prepare(
      `SELECT m.sent_at FROM messages m JOIN leads l ON l.id = m.lead_id
       WHERE l.sender_id = ? AND m.status = 'sent' AND m.sent_at >= ?`,
    )
    .all(sender.id, new Date(at.getTime() - 36 * 3_600_000).toISOString()) as { sent_at: string }[];
  return rows.filter((r) => localTime(new Date(r.sent_at), sender.timezone).date === today).length;
}

const OPT_OUT = {
  en: 'If this is not relevant, reply "no" and I will not write again.',
  de: 'Falls das nicht passt, antworten Sie kurz mit "nein" und ich melde mich nicht wieder.',
};

export type SendOutcome =
  | { messageId: string; status: "sent"; providerId: string; sender: string }
  | { messageId: string; status: "held"; reason: string }
  | { messageId: string; status: "skipped"; reason: string }
  | { messageId: string; status: "failed"; error: string };

export type SendOptions = {
  /** Transport per sender provider name. Senders whose provider has no transport are held. */
  transports: Record<string, EmailTransport>;
  now?: Date;
  limit?: number;
  language?: "en" | "de";
};

/**
 * Send approved email messages that pass every gate. Each message is checked
 * on its own; a failure never stops the run. Returns one outcome per message.
 */
export async function sendDue(db: Db, opts: SendOptions): Promise<SendOutcome[]> {
  const now = opts.now ?? new Date();
  const rows = db
    .prepare(
      `SELECT m.id, m.subject, m.body, m.step_id, m.kind, l.id AS lead_id, l.sender_id, l.stage, l.frozen,
              s.id AS seq_id, s.status AS seq_status, s.revision AS seq_rev, s.approved_revision, s.steps,
              p.full_name, p.email, p.linkedin_url, p.language, a.name AS company
       FROM messages m JOIN leads l ON l.id = m.lead_id JOIN sequences s ON s.id = l.sequence_id
       JOIN people p ON p.id = l.person_id LEFT JOIN accounts a ON a.id = p.account_id
       WHERE m.status = 'approved' AND m.channel = 'email' ORDER BY m.approved_at LIMIT ?`,
    )
    .all(opts.limit ?? 100) as Record<string, string | number | null>[];

  const senders = db.prepare("SELECT * FROM senders WHERE channel = 'email' AND status = 'active'").all() as SenderRow[];
  const used = new Map(senders.map((s) => [s.id, sentToday(db, s, now)]));
  const out: SendOutcome[] = [];

  for (const r of rows) {
    const id = r.id as string;
    const held = (reason: string) => out.push({ messageId: id, status: "held", reason });

    if (!["approved", "active"].includes(r.seq_status as string) || r.approved_revision !== r.seq_rev) {
      held("sequence not approved at its current revision");
      continue;
    }
    const isReply = r.kind === "reply";
    // A reply you approved goes to a frozen lead; nothing automatic does.
    if (!isReply && (r.frozen || ["replied", "meeting_booked", "skipped", "failed"].includes(r.stage as string))) {
      held(`lead is ${r.frozen ? "frozen by a reply" : r.stage}`);
      continue;
    }
    const why = suppressedReason(db, { email: r.email as string | null, linkedinUrl: r.linkedin_url as string | null, company: r.company as string | null });
    if (why) {
      db.prepare("UPDATE messages SET status = 'skipped', skip_reason = ?, revision = revision + 1 WHERE id = ?").run(`do-not-contact: ${why}`, id);
      out.push({ messageId: id, status: "skipped", reason: `do-not-contact: ${why}` });
      continue;
    }
    if (!r.email) {
      held("person has no email");
      continue;
    }

    // Sender: the lead's own inbox if it has one (replies stay in one thread), else the least-used inbox with room today.
    const pool = r.sender_id ? senders.filter((s) => s.id === r.sender_id) : senders;
    const sender = pool
      .filter((s) => inHours(s, now) && (used.get(s.id) ?? 0) < capFor(s, now))
      .sort((a, b) => (used.get(a.id) ?? 0) / capFor(a, now) - (used.get(b.id) ?? 0) / capFor(b, now))[0];
    if (!sender) {
      held(r.sender_id && !pool.length ? "the lead's inbox is paused or removed" : "no inbox inside its hours with room today");
      continue;
    }
    const transport = opts.transports[sender.provider];
    if (!transport) {
      held(`no transport configured for provider "${sender.provider}"`);
      continue;
    }

    const lang = (r.language === "de" ? "de" : opts.language ?? "en") as "en" | "de";
    const body = r.kind === "email" && (r.step_id as string) && !String(r.body).includes(OPT_OUT[lang]) ? `${r.body}\n\n${OPT_OUT[lang]}` : (r.body as string);
    try {
      const res = await transport.send({
        from: { name: sender.label, address: sender.address },
        to: { name: r.full_name as string, address: r.email as string },
        subject: isReply
          ? `Re: ${((db.prepare("SELECT subject FROM messages WHERE lead_id = ? AND status = 'sent' AND subject IS NOT NULL ORDER BY sent_at DESC LIMIT 1").get(r.lead_id as string) as { subject: string } | undefined)?.subject ?? String(r.company ?? "")).replace(/^Re: /i, "")}`
          : (r.subject as string | null) ?? `Re: ${r.company ?? ""}`.trim(),
        body,
        unsubscribe: sender.address,
      });
      const steps = JSON.parse(r.steps as string) as Step[];
      const cur = steps.find((s) => s.id === r.step_id);
      const next = cur?.next ? steps.find((s) => s.id === cur.next) : undefined;
      const after = next?.kind === "wait" ? steps.find((s) => s.id === next.next) : next;
      const nextAt = next?.kind === "wait" ? new Date(now.getTime() + next.days * 86_400_000).toISOString() : after ? now.toISOString() : null;
      tx(db, () => {
        db.prepare("UPDATE messages SET status = 'sent', sent_at = ?, provider_id = ?, body = ?, revision = revision + 1 WHERE id = ?").run(
          now.toISOString(), res.providerId, body, id,
        );
        if (isReply) {
          db.prepare("UPDATE leads SET sender_id = coalesce(sender_id, ?), updated_at = ? WHERE id = ?").run(sender.id, now.toISOString(), r.lead_id as string);
          return;
        }
        db.prepare(
          `UPDATE leads SET sender_id = ?, stage = CASE WHEN stage = 'queued' THEN 'messaged' ELSE 'followed_up' END,
           current_step = ?, next_action_at = ?, updated_at = ?, revision = revision + 1 WHERE id = ?`,
        ).run(sender.id, after?.id ?? null, nextAt, now.toISOString(), r.lead_id as string);
      });
      used.set(sender.id, (used.get(sender.id) ?? 0) + 1);
      out.push({ messageId: id, status: "sent", providerId: res.providerId, sender: sender.address });
    } catch (e) {
      const error = (e as Error).message.slice(0, 300);
      db.prepare("UPDATE messages SET status = 'failed', error = ?, revision = revision + 1 WHERE id = ?").run(error, id);
      out.push({ messageId: id, status: "failed", error });
    }
  }
  return out;
}
