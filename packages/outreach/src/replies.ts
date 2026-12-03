import { randomUUID } from "node:crypto";
import { HuntError, notFound, suppress, tx, type Db, type WorkspaceConfig } from "@huntgtm/core";
import type { InboundEmail, InboundLinkedIn } from "@huntgtm/channels";
import { writeDraft, type Lang, type Llm } from "@huntgtm/writer";
import type { Step } from "./queue.ts";

export type ReplyClass =
  | "meeting_intent" | "question" | "objection" | "relevant_later" | "referral" | "rejection" | "interview" | "out_of_office" | "other";

// Order matters: the first match wins. Auto-replies and opt-outs come first.
const RULES: [ReplyClass, RegExp, boolean?][] = [
  ["out_of_office", /\b(out of (the )?office|auto(matic)?[- ]?reply|on (annual )?leave|on vacation|abwesenheit|abwesend|nicht im (büro|buero)|im urlaub|außer haus|ausser haus)\b/i],
  ["rejection", /\b(unsubscribe|remove me|stop (emailing|writing|contacting)|do not contact|don'?t contact|not interested|no thanks|no thank you|kein interesse|bitte (keine|nicht mehr)|abmelden|austragen)\b|^\s*(no|nein)[\s.!]*$/i],
  ["interview", /\b(interview|application|apply|applicant|bewerbung|bewerben|vorstellungsgespräch|vorstellungsgespraech|recruiting team|hiring process|cv|lebenslauf)\b/i],
  ["referral", /\b(reach out to|talk to my colleague|speak (to|with) my colleague|(is|would be) the right person|cc'?ing|looping in|forwarded (this|it) to|ansprechpartner|zuständig|zustaendig|meine kollegin|mein kollege)\b/i],
  ["relevant_later", /\b(not (right )?now|next (quarter|year|month)|later this year|in a few (weeks|months)|reach out (again )?in|circle back in|derzeit nicht|aktuell nicht|später|spaeter|nächstes (quartal|jahr)|naechstes (quartal|jahr))\b/i],
  ["meeting_intent", /\b(let'?s (talk|chat|meet|set up)|happy to (talk|chat|meet)|(book|schedule|set up) (a )?(call|time|meeting)|send (me )?(your|a) (calendar|link)|when are you free|what times? work|sounds (good|interesting)|termin|telefonat|gerne (sprechen|austauschen)|lassen sie uns)\b/i],
  ["objection", /\b(no budget|too expensive|already (use|have|work with)|we use|not a (fit|priority)|kein budget|zu teuer|nutzen bereits|haben bereits)\b/i],
  ["question", /\?/],
];

export function classifyReply(text: string): ReplyClass {
  for (const [cls, re] of RULES) if (re.test(text)) return cls;
  return "other";
}

export type IngestResult = {
  stored: number;
  duplicates: number;
  unmatched: string[];
  byClass: Partial<Record<ReplyClass, number>>;
};

/**
 * Store inbound replies from known people. A real reply freezes the person in
 * every sequence and drafts an answer; an out-of-office reply only delays the
 * next step; an opt-out goes on do-not-contact for good.
 */
/** One inbound reply, normalised across channels. */
type Inbound = { channel: "email" | "linkedin"; providerId: string; subject: string; body: string; receivedAt: string; key: string };
type PersonRow = { id: string; full_name: string; language: string | null; company: string | null; email: string | null; linkedin_url: string | null };

export async function ingestReplies(db: Db, emails: InboundEmail[], config: WorkspaceConfig, opts: { llm?: Llm | null; now?: Date } = {}): Promise<IngestResult> {
  return ingest(db, emails.map((e) => ({ channel: "email", providerId: e.providerId, subject: e.subject, body: e.body, receivedAt: e.receivedAt, key: e.from.toLowerCase() })), config, opts);
}

/** LinkedIn messages, matched to people by their LinkedIn id. */
export async function ingestLinkedInReplies(db: Db, items: InboundLinkedIn[], config: WorkspaceConfig, opts: { llm?: Llm | null; now?: Date } = {}): Promise<IngestResult> {
  return ingest(db, items.map((m) => ({ channel: "linkedin", providerId: m.providerId, subject: "", body: m.text, receivedAt: m.receivedAt, key: m.fromProviderId })), config, opts);
}

async function ingest(db: Db, items: Inbound[], config: WorkspaceConfig, opts: { llm?: Llm | null; now?: Date }): Promise<IngestResult> {
  const now = opts.now ?? new Date();
  const res: IngestResult = { stored: 0, duplicates: 0, unmatched: [], byClass: {} };
  const cols = "p.id, p.full_name, p.language, p.email, p.linkedin_url, a.name AS company FROM people p LEFT JOIN accounts a ON a.id = p.account_id";
  const byEmail = db.prepare(`SELECT ${cols} WHERE lower(p.email) = ?`);
  const byLinkedIn = db.prepare(`SELECT ${cols} WHERE p.linkedin_provider_id = ?`);
  const leadsOf = db.prepare("SELECT id FROM leads WHERE person_id = ? ORDER BY updated_at DESC");

  for (const e of items) {
    const person = (e.channel === "email" ? byEmail : byLinkedIn).get(e.key) as PersonRow | undefined;
    if (!person) {
      res.unmatched.push(e.key);
      continue;
    }
    if (db.prepare("SELECT 1 FROM replies WHERE channel = ? AND provider_id = ?").get(e.channel, e.providerId)) {
      res.duplicates++;
      continue;
    }
    const cls = classifyReply(`${e.subject}\n${e.body}`);
    const leads = leadsOf.all(person.id) as { id: string }[];
    const lang = (person.language === "de" ? "de" : config.languages[0] === "de" ? "de" : "en") as Lang;
    const draft = cls === "out_of_office" || cls === "rejection" ? null : await answerDraft(cls, e, person, config, lang, opts.llm ?? null);

    tx(db, () => {
      db.prepare(
        "INSERT INTO replies (id, lead_id, person_id, channel, provider_id, body, received_at, class, draft_answer) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      ).run(randomUUID(), leads[0]?.id ?? null, person.id, e.channel, e.providerId, e.body.slice(0, 5000), e.receivedAt, cls, draft);
      if (cls === "out_of_office") {
        db.prepare(
          "UPDATE leads SET next_action_at = ?, updated_at = ?, revision = revision + 1 WHERE person_id = ? AND next_action_at IS NOT NULL",
        ).run(new Date(now.getTime() + 7 * 86_400_000).toISOString(), now.toISOString(), person.id);
      } else if (cls === "rejection") {
        const why = `replied: ${e.body.slice(0, 80).replace(/\s+/g, " ")}`;
        // Suppress every identity we know, so no channel contacts them again.
        if (person.email) suppress(db, "email", person.email, why);
        if (person.linkedin_url) suppress(db, "linkedin", person.linkedin_url, why);
        db.prepare("UPDATE leads SET stage = 'skipped', frozen = 1, next_action_at = NULL, updated_at = ?, revision = revision + 1 WHERE person_id = ?").run(now.toISOString(), person.id);
        db.prepare("UPDATE messages SET status = 'skipped', skip_reason = 'opted out' WHERE status IN ('draft','approved') AND lead_id IN (SELECT id FROM leads WHERE person_id = ?)").run(person.id);
      } else {
        // Freeze on every channel: nothing automatic goes out until you decide.
        db.prepare("UPDATE leads SET stage = 'replied', frozen = 1, updated_at = ?, revision = revision + 1 WHERE person_id = ?").run(now.toISOString(), person.id);
      }
    });
    res.stored++;
    res.byClass[cls] = (res.byClass[cls] ?? 0) + 1;
  }
  return res;
}

async function answerDraft(cls: ReplyClass, e: { body: string; providerId: string }, person: { full_name: string; company: string | null }, config: WorkspaceConfig, lang: Lang, llm: Llm | null): Promise<string> {
  const first = person.full_name.split(/\s+/)[0];
  const sign = config.sender?.signature || config.sender?.name || "";
  const link = config.bookingLink;
  const de = lang === "de";
  const t: Partial<Record<ReplyClass, string>> = {
    meeting_intent: de
      ? `Hallo ${person.full_name},\n\ndanke, das freut mich.${link ? ` Hier können Sie direkt einen Termin wählen: ${link}` : " Welche zwei Zeiten passen Ihnen nächste Woche?"}\n\n${sign}`
      : `Hi ${first},\n\nthanks, glad it is useful.${link ? ` Here is my calendar, pick any time that suits you: ${link}` : " Which two times work for you next week?"}\n\n${sign}`,
    referral: de
      ? `Hallo ${person.full_name},\n\nvielen Dank für den Hinweis. Ich melde mich direkt bei der genannten Person und beziehe mich auf Sie, wenn das in Ordnung ist.\n\n${sign}`
      : `Hi ${first},\n\nthank you for pointing me the right way. I will reach out to them directly and mention you, if that is all right.\n\n${sign}`,
    relevant_later: de
      ? `Hallo ${person.full_name},\n\ndanke für die offene Antwort. Ich melde mich dann zum genannten Zeitpunkt noch einmal kurz.\n\n${sign}`
      : `Hi ${first},\n\nthanks for the honest answer. I will check back briefly around then.\n\n${sign}`,
  };
  if (t[cls] && !(cls === "question" || cls === "objection" || cls === "interview" || cls === "other")) return t[cls]!;
  if (llm) {
    const w = await writeDraft(
      {
        channel: "email", step: "followup", language: lang, person: { name: person.full_name }, company: person.company ?? "",
        signal: { type: "reply", summary: `They replied (${cls.replace("_", " ")}): ${e.body.slice(0, 600)}`, evidenceUrl: e.providerId },
        offer: config.offer, sender: { name: config.sender?.name ?? "", signature: config.sender?.signature }, previous: [e.body.slice(0, 1500)],
      },
      llm,
    );
    if (w.draft.writer === "llm") return w.draft.body;
  }
  return de
    ? `Hallo ${person.full_name},\n\ndanke für Ihre Nachricht. [Ihre Antwort]\n\n${sign}`
    : `Hi ${first},\n\nthanks for getting back to me. [your answer]\n\n${sign}`;
}

export type ReplyItem = { id: string; person: string; company: string | null; class: ReplyClass; body: string; draft: string | null; receivedAt: string };

/** Replies waiting for your decision, newest first. */
export function listReplies(db: Db): ReplyItem[] {
  return (
    db
      .prepare(
        `SELECT r.id, p.full_name AS person, a.name AS company, r.class, r.body, r.draft_answer AS draft, r.received_at AS receivedAt
         FROM replies r JOIN people p ON p.id = r.person_id LEFT JOIN accounts a ON a.id = p.account_id
         WHERE r.decision IS NULL AND r.class NOT IN ('out_of_office', 'rejection') ORDER BY r.received_at DESC`,
      )
      .all() as ReplyItem[]
  );
}

export type Decision = "send" | "booking_link" | "snooze" | "meeting_booked" | "dismiss" | "opt_out";

/**
 * Apply your decision. `send` and `booking_link` create an approved answer that
 * the normal send gate delivers in the same thread; nothing is sent here.
 */
export function decideReply(db: Db, replyId: string, decision: Decision, opts: { text?: string; days?: number; now?: Date; bookingLink?: string } = {}): void {
  const now = opts.now ?? new Date();
  const r = db.prepare("SELECT r.id, r.lead_id, r.person_id, r.channel, r.provider_id, r.draft_answer, r.decision, p.email, p.linkedin_url FROM replies r JOIN people p ON p.id = r.person_id WHERE r.id = ?").get(replyId) as
    | { id: string; lead_id: string | null; person_id: string; channel: string; provider_id: string; draft_answer: string | null; decision: string | null; email: string | null; linkedin_url: string | null }
    | undefined;
  if (!r) throw notFound("reply", replyId);
  if (r.decision) throw new HuntError(409, "already_decided", `reply already decided: ${r.decision}`);

  tx(db, () => {
    if (decision === "send" || decision === "booking_link") {
      if (!r.lead_id) throw new HuntError(409, "no_lead", "this reply is not linked to a sequence");
      let text = (opts.text ?? r.draft_answer ?? "").trim();
      if (decision === "booking_link") {
        if (!opts.bookingLink) throw new HuntError(400, "no_booking_link", "set bookingLink in workspace.yml");
        if (!text.includes(opts.bookingLink)) text = `${text}\n\n${opts.bookingLink}`.trim();
      }
      if (!text || /\[(your answer|ihre antwort)\]/i.test(text)) throw new HuntError(400, "no_text", "write the answer first (the draft still has a placeholder)");
      db.prepare(
        `INSERT INTO messages (id, lead_id, step_id, channel, kind, subject, body, why_now, status, approved_at, writer)
         VALUES (?, ?, 'reply', ?, 'reply', NULL, ?, ?, 'approved', ?, 'you')`,
      ).run(randomUUID(), r.lead_id, r.channel === "linkedin" ? "linkedin" : "email", text, `answer to their reply (${r.provider_id})`, now.toISOString());
    } else if (decision === "snooze") {
      const days = opts.days ?? 30;
      if (!(days >= 1 && days <= 365)) throw new HuntError(400, "bad_days", "snooze 1 to 365 days");
      db.prepare("UPDATE leads SET frozen = 0, stage = 'followed_up', next_action_at = ?, updated_at = ?, revision = revision + 1 WHERE person_id = ?").run(
        new Date(now.getTime() + days * 86_400_000).toISOString(), now.toISOString(), r.person_id,
      );
    } else if (decision === "meeting_booked") {
      db.prepare("UPDATE leads SET stage = 'meeting_booked', next_action_at = NULL, updated_at = ?, revision = revision + 1 WHERE person_id = ?").run(now.toISOString(), r.person_id);
      db.prepare(
        "INSERT INTO events (id, account_id, kind, title, source, occurred_at) SELECT ?, account_id, 'meeting', 'Meeting booked from a reply', 'huntgtm', ? FROM people WHERE id = ? AND account_id IS NOT NULL",
      ).run(randomUUID(), now.toISOString(), r.person_id);
    } else if (decision === "opt_out") {
      if (r.email) suppress(db, "email", r.email, "opt-out decided on a reply");
      if (r.linkedin_url) suppress(db, "linkedin", r.linkedin_url, "opt-out decided on a reply");
      db.prepare("UPDATE leads SET stage = 'skipped', next_action_at = NULL, updated_at = ?, revision = revision + 1 WHERE person_id = ?").run(now.toISOString(), r.person_id);
    }
    db.prepare("UPDATE replies SET decision = ?, decided_at = ? WHERE id = ?").run(decision, now.toISOString(), r.id);
  });
}

/**
 * Draft the next message for leads whose wait is over. Drafts go to the review
 * queue like first touches; nothing is approved here.
 */
export async function draftDueFollowups(db: Db, config: WorkspaceConfig, opts: { llm: Llm | null; now?: Date; limit?: number }): Promise<number> {
  const now = opts.now ?? new Date();
  const due = db
    .prepare(
      `SELECT l.id, l.current_step, s.steps, p.full_name, p.title, p.language, a.name AS company
       FROM leads l JOIN sequences s ON s.id = l.sequence_id JOIN people p ON p.id = l.person_id LEFT JOIN accounts a ON a.id = p.account_id
       WHERE l.frozen = 0 AND l.stage IN ('accepted','messaged','followed_up') AND l.current_step IS NOT NULL AND l.next_action_at <= ?
         AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.lead_id = l.id AND m.step_id = l.current_step)
       LIMIT ?`,
    )
    .all(now.toISOString(), opts.limit ?? 20) as { id: string; current_step: string; steps: string; full_name: string; title: string | null; language: string | null; company: string | null }[];
  let n = 0;
  for (const l of due) {
    const step = (JSON.parse(l.steps) as Step[]).find((s) => s.id === l.current_step);
    if (!step || step.kind === "wait") continue;
    const previous = (db.prepare("SELECT body FROM messages WHERE lead_id = ? AND status = 'sent' ORDER BY sent_at").all(l.id) as { body: string }[]).map((m) => m.body);
    const signal = db.prepare(
      "SELECT s.type, s.summary, s.evidence_url FROM signals s JOIN people p ON p.account_id = s.account_id JOIN leads l ON l.person_id = p.id WHERE l.id = ? ORDER BY s.strength DESC LIMIT 1",
    ).get(l.id) as { type: string; summary: string; evidence_url: string } | undefined;
    const lang = (l.language === "de" ? "de" : config.languages[0] ?? "en") as Lang;
    const w = await writeDraft(
      {
        channel: step.kind === "email" ? "email" : step.kind, step: step.step, language: lang, person: { name: l.full_name, title: l.title }, company: l.company ?? "",
        signal: { type: signal?.type ?? "followup", summary: signal?.summary ?? "", evidenceUrl: signal?.evidence_url ?? "" },
        offer: config.offer, sender: { name: config.sender?.name ?? "", signature: config.sender?.signature }, previous,
      },
      opts.llm,
    );
    db.prepare(
      "INSERT INTO messages (id, lead_id, step_id, channel, kind, subject, body, why_now, writer, lint_issues) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?)",
    ).run(
      randomUUID(), l.id, step.id, step.kind === "email" ? "email" : "linkedin", step.kind, w.draft.body,
      `follow-up ${previous.length} after no reply${signal ? `; original signal: ${signal.summary}` : ""}`, w.draft.writer, w.issues.length ? JSON.stringify(w.issues) : null,
    );
    n++;
  }
  return n;
}
