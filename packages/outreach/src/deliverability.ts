import { randomUUID } from "node:crypto";
import { notFound, suppress, tx, type Db } from "@huntgtm/core";
import { checkDomain, type DomainReport, type InboundEmail, type Resolver } from "@huntgtm/channels";

/** Pause an inbox above this hard-bounce rate (with at least MIN_SENDS sent in the window). */
export const BOUNCE_LIMIT = 0.05;
export const MIN_SENDS = 20;
export const HEALTH_WINDOW_DAYS = 14;

/** Run the DNS check for an email sender and store the result. A failed check pauses the inbox. */
export async function checkSender(db: Db, senderId: string, opts: { resolver?: Resolver; now?: Date } = {}): Promise<DomainReport> {
  const s = db.prepare("SELECT address, status FROM senders WHERE id = ? AND channel = 'email'").get(senderId) as { address: string; status: string } | undefined;
  if (!s) throw notFound("email sender", senderId);
  const report = await checkDomain(s.address.split("@")[1] ?? "", { resolver: opts.resolver });
  const failed = [report.spf, report.dmarc, report.dkim].filter((c) => !c.ok).map((c) => c.detail);
  db.prepare(
    `UPDATE senders SET dns_ok = ?, dns_report = ?, dns_checked_at = ?,
       status = CASE WHEN ? THEN (CASE WHEN status = 'paused' AND paused_reason LIKE 'DNS:%' THEN 'active' ELSE status END) ELSE 'paused' END,
       paused_reason = CASE WHEN ? THEN (CASE WHEN paused_reason LIKE 'DNS:%' THEN NULL ELSE paused_reason END) ELSE ? END
     WHERE id = ?`,
  ).run(
    report.ok ? 1 : 0, JSON.stringify(report), (opts.now ?? new Date()).toISOString(),
    report.ok ? 1 : 0, report.ok ? 1 : 0, `DNS: ${failed.join("; ")}`, senderId,
  );
  return report;
}

const BOUNCE_FROM = /(mailer-daemon|postmaster|mail delivery (subsystem|system))/i;
const BOUNCE_SUBJECT = /(undeliver|delivery status notification|failure notice|mail delivery failed|returned mail|unzustellbar|nicht zugestellt|zustellung fehlgeschlagen)/i;
const COMPLAINT = /(abuse report|feedback-type:\s*abuse|complaint about message|reported as spam)/i;

export type BounceInfo = { kind: "hard_bounce" | "soft_bounce" | "complaint"; recipient: string; detail: string };

/** Recognise a bounce or complaint and the address it is about. Returns null for normal mail. */
export function parseBounce(e: Pick<InboundEmail, "from" | "subject" | "body">): BounceInfo | null {
  const text = `${e.subject}\n${e.body}`;
  const complaint = COMPLAINT.test(text);
  if (!complaint && !BOUNCE_FROM.test(e.from) && !BOUNCE_SUBJECT.test(e.subject)) return null;
  const recipient =
    /final-recipient:\s*rfc822;\s*<?([^\s>]+@[^\s>]+)>?/i.exec(text)?.[1] ??
    /original-rcpt-to:\s*<?([^\s>]+@[^\s>]+)>?/i.exec(text)?.[1] ??
    /(?:to|an|address|adresse|recipient|empfänger)[^\n@]{0,40}?<?([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})>?/i.exec(text)?.[1];
  if (!recipient) return null;
  if (complaint) return { kind: "complaint", recipient: recipient.toLowerCase(), detail: "spam complaint" };
  const status = /\b([45])\.\d{1,3}\.\d{1,3}\b/.exec(text)?.[1];
  const soft = status === "4" || /mailbox (is )?full|quota|temporar|try again later|vorübergehend/i.test(text);
  const code = /\b[45]\.\d{1,3}\.\d{1,3}\b/.exec(text)?.[0];
  return { kind: soft ? "soft_bounce" : "hard_bounce", recipient: recipient.toLowerCase(), detail: code ? `status ${code}` : soft ? "temporary failure" : "permanent failure" };
}

export type BounceResult = { bounces: number; complaints: number; paused: string[]; rest: InboundEmail[] };

/**
 * Take bounces and complaints out of a batch of inbound mail and act on them:
 * a hard bounce or complaint puts the address on do-not-contact and marks it
 * invalid; inbox health is then recomputed. Everything else is returned for
 * reply triage.
 */
export function ingestBounces(db: Db, emails: InboundEmail[], now = new Date()): BounceResult {
  const res: BounceResult = { bounces: 0, complaints: 0, paused: [], rest: [] };
  const touched = new Set<string>();
  for (const e of emails) {
    const b = parseBounce(e);
    if (!b) {
      res.rest.push(e);
      continue;
    }
    // The most recent message we sent to that address, and the inbox it came from.
    const m = db
      .prepare(
        `SELECT m.id, l.sender_id FROM messages m JOIN leads l ON l.id = m.lead_id JOIN people p ON p.id = l.person_id
         WHERE lower(p.email) = ? AND m.status = 'sent' AND m.channel = 'email' ORDER BY m.sent_at DESC LIMIT 1`,
      )
      .get(b.recipient) as { id: string; sender_id: string | null } | undefined;
    tx(db, () => {
      db.prepare("INSERT INTO deliverability_events (id, sender_id, message_id, kind, recipient, detail, occurred_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(
        randomUUID(), m?.sender_id ?? null, m?.id ?? null, b.kind, b.recipient, b.detail, e.receivedAt,
      );
      if (b.kind !== "soft_bounce") {
        suppress(db, "email", b.recipient, b.kind === "complaint" ? "spam complaint" : `bounced (${b.detail})`);
        db.prepare("UPDATE people SET email_status = 'invalid' WHERE lower(email) = ?").run(b.recipient);
        db.prepare(
          "UPDATE leads SET stage = 'failed', next_action_at = NULL, revision = revision + 1 WHERE person_id IN (SELECT id FROM people WHERE lower(email) = ?) AND stage NOT IN ('replied','meeting_booked')",
        ).run(b.recipient);
        if (m) db.prepare("UPDATE messages SET error = ? WHERE id = ?").run(`${b.kind.replace("_", " ")}: ${b.detail}`, m.id);
      }
    });
    if (b.kind === "complaint") res.complaints++;
    else res.bounces++;
    if (m?.sender_id) touched.add(m.sender_id);
  }
  for (const id of touched) {
    const h = senderHealth(db, id, now);
    if (h.pause) {
      db.prepare("UPDATE senders SET status = 'paused', paused_reason = ?, health = ? WHERE id = ? AND status != 'paused'").run(h.reason, h.health, id);
      res.paused.push(id);
    } else db.prepare("UPDATE senders SET health = ? WHERE id = ?").run(h.health, id);
  }
  return res;
}

/** Bounce rate and complaints over the window. Any complaint, or a hard-bounce rate above 5% over 20+ sends, pauses the inbox. */
export function senderHealth(db: Db, senderId: string, now = new Date()) {
  const since = new Date(now.getTime() - HEALTH_WINDOW_DAYS * 86_400_000).toISOString();
  const sent = (db.prepare(
    "SELECT count(*) AS n FROM messages m JOIN leads l ON l.id = m.lead_id WHERE l.sender_id = ? AND m.channel = 'email' AND m.status = 'sent' AND m.sent_at >= ?",
  ).get(senderId, since) as { n: number }).n;
  const ev = db.prepare("SELECT kind, count(*) AS n FROM deliverability_events WHERE sender_id = ? AND occurred_at >= ? GROUP BY kind").all(senderId, since) as { kind: string; n: number }[];
  const n = (k: string) => ev.find((e) => e.kind === k)?.n ?? 0;
  const bounceRate = sent ? n("hard_bounce") / sent : 0;
  const complaints = n("complaint");
  const pause = complaints > 0 || (sent >= MIN_SENDS && bounceRate > BOUNCE_LIMIT);
  const reason = complaints > 0 ? `${complaints} spam complaint${complaints > 1 ? "s" : ""} in ${HEALTH_WINDOW_DAYS} days` : `hard-bounce rate ${(bounceRate * 100).toFixed(1)}% over ${sent} sends`;
  return { sent, hardBounces: n("hard_bounce"), softBounces: n("soft_bounce"), complaints, bounceRate, health: Math.max(0, Math.round((1 - bounceRate * 5 - complaints * 0.5) * 100) / 100), pause, reason };
}
