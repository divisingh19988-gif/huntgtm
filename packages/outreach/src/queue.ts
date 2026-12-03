import { randomUUID } from "node:crypto";
import { HuntError, notFound, staleRevision, suppressedReason, tx, updateWithRevision, type Db, type WorkspaceConfig } from "@huntgtm/core";
import { scoreCandidate, type Tier } from "@huntgtm/score";
import { lint, writeDraft, type Channel, type Lang, type Llm } from "@huntgtm/writer";

/** A sequence step. Steps form a graph through `next`. */
export type Step =
  | { id: string; kind: "email" | "linkedin_invite" | "linkedin_message"; step: "first" | "followup"; next: string | null; /** Invites only: send a note. Default none. */ note?: boolean; /** A/B test: one angle per variant, leads alternate between them. */ variants?: string[] }
  | { id: string; kind: "wait"; days: number; next: string | null };

export const DEFAULT_EMAIL_SEQUENCE: Step[] = [
  { id: "s1", kind: "email", step: "first", next: "s2" },
  { id: "s2", kind: "wait", days: 4, next: "s3" },
  { id: "s3", kind: "email", step: "followup", next: null },
];

/** Find or create a sequence by name. New sequences start as drafts. */
export function ensureSequence(db: Db, name: string, steps: Step[] = DEFAULT_EMAIL_SEQUENCE): string {
  const row = db.prepare("SELECT id FROM sequences WHERE name = ?").get(name) as { id: string } | undefined;
  if (row) return row.id;
  const id = randomUUID();
  db.prepare("INSERT INTO sequences (id, name, steps) VALUES (?, ?, ?)").run(id, name, JSON.stringify(steps));
  return id;
}

type CandidateRow = {
  person_id: string; full_name: string; title: string | null; email: string | null; linkedin_url: string | null;
  account_id: string; account: string; country: string | null; headcount: number | null; language: string | null;
};

export type BuildOptions = {
  sequenceName?: string;
  /** Steps for a new sequence (default: the email sequence). */
  steps?: Step[];
  limit?: number;
  /** Lowest tier to queue. Default warm. */
  minTier?: Tier;
  llm: Llm | null;
  now?: Date;
};

export type BuildResult = {
  considered: number;
  queued: { leadId: string; messageId: string; person: string; company: string; score: number; tier: Tier; writer: string }[];
  skipped: { person: string; reason: string }[];
};

const TIER_RANK: Record<Tier, number> = { hot: 2, warm: 1, watching: 0 };

/**
 * Score everyone with a company signal, and turn the best ones into leads with
 * a first draft each. Drafts are never approved here: that is your call.
 */
export async function buildQueue(db: Db, config: WorkspaceConfig, opts: BuildOptions): Promise<BuildResult> {
  const now = opts.now ?? new Date();
  const seqName = opts.sequenceName ?? "default email";
  const sequenceId = ensureSequence(db, seqName, opts.steps);
  const steps = JSON.parse((db.prepare("SELECT steps FROM sequences WHERE id = ?").get(sequenceId) as { steps: string }).steps) as Step[];
  const first = steps[0];
  if (!first || first.kind === "wait") throw new HuntError(400, "bad_sequence", `sequence "${seqName}" must start with a message step`);
  const channel = first.kind as Channel;

  const people = db
    .prepare(
      `SELECT p.id AS person_id, p.full_name, p.title, p.email, p.linkedin_url, p.language,
              a.id AS account_id, a.name AS account, a.country, a.headcount
       FROM people p JOIN accounts a ON a.id = p.account_id
       WHERE EXISTS (SELECT 1 FROM signals s WHERE s.account_id = a.id)
         AND NOT EXISTS (SELECT 1 FROM leads l WHERE l.person_id = p.id AND l.sequence_id = ?)`,
    )
    .all(sequenceId) as CandidateRow[];
  const signalsFor = db.prepare(
    "SELECT type, strength, observed_at AS observedAt, summary, evidence_url AS evidenceUrl FROM signals WHERE account_id = ? ORDER BY strength DESC, observed_at DESC",
  );

  const result: BuildResult = { considered: people.length, queued: [], skipped: [] };
  const scored = people
    .map((p) => {
      const signals = signalsFor.all(p.account_id) as { type: string; strength: number; observedAt: string; summary: string; evidenceUrl: string }[];
      return { p, signals, s: scoreCandidate({ person: { title: p.title }, account: { name: p.account, country: p.country, headcount: p.headcount }, signals, now }, config) };
    })
    .sort((a, b) => b.s.score - a.s.score);

  const min = TIER_RANK[opts.minTier ?? "warm"];
  for (const { p, signals, s } of scored) {
    if (result.queued.length >= (opts.limit ?? 10)) break;
    if (TIER_RANK[s.tier] < min) { result.skipped.push({ person: p.full_name, reason: `${s.tier} (${s.score})` }); continue; }
    const why = suppressedReason(db, { email: p.email, linkedinUrl: p.linkedin_url, company: p.account });
    if (why) { result.skipped.push({ person: p.full_name, reason: `do-not-contact: ${why}` }); continue; }
    if (channel === "email" && !p.email) { result.skipped.push({ person: p.full_name, reason: "no email" }); continue; }
    if (channel !== "email" && !p.linkedin_url) { result.skipped.push({ person: p.full_name, reason: "no LinkedIn URL" }); continue; }

    const top = signals[0]!;
    // A/B: alternate leads between the step's variants, A, B, C...
    const variants = first.variants ?? [];
    const vIndex = variants.length
      ? (db.prepare("SELECT count(*) AS n FROM leads WHERE sequence_id = ?").get(sequenceId) as { n: number }).n % variants.length
      : -1;
    const variant = vIndex >= 0 ? String.fromCharCode(65 + vIndex) : null;
    const language = (p.language === "de" || p.language === "en" ? p.language : config.languages[0] ?? "en") as Lang;
    // Connection requests go without a note unless the step asks for one.
    const w = channel === "linkedin_invite" && !first.note
      ? { draft: { subject: null, body: "", writer: "none" as const }, issues: [] }
      : await writeDraft(
      {
        channel, step: first.step, language,
        person: { name: p.full_name, title: p.title }, company: p.account,
        signal: { type: top.type, summary: top.summary, evidenceUrl: top.evidenceUrl },
        offer: config.offer, sender: { name: config.sender?.name ?? "", signature: config.sender?.signature },
        angle: vIndex >= 0 ? variants[vIndex] : undefined,
      },
      opts.llm,
    );
    const leadId = randomUUID();
    const messageId = randomUUID();
    tx(db, () => {
      db.prepare(
        "INSERT INTO leads (id, person_id, sequence_id, current_step, intent_score, intent_tier, score_reasons, variant) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      ).run(leadId, p.person_id, sequenceId, first.id, s.score, s.tier, JSON.stringify(s.reasons), variant);
      db.prepare(
        `INSERT INTO messages (id, lead_id, step_id, channel, kind, subject, body, why_now, writer, lint_issues)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        messageId, leadId, first.id, channel === "email" ? "email" : "linkedin", first.kind, w.draft.subject, w.draft.body,
        `${top.summary} (${top.evidenceUrl})`, w.draft.writer, w.issues.length ? JSON.stringify(w.issues) : null,
      );
    });
    result.queued.push({ leadId, messageId, person: p.full_name, company: p.account, score: s.score, tier: s.tier, writer: w.draft.writer });
  }
  return result;
}

export type QueueItem = {
  id: string; revision: number; person: string; title: string | null; company: string; email: string | null;
  channel: string; subject: string | null; body: string; whyNow: string; score: number | null; tier: string | null;
  reasons: string[]; writer: string | null; issues: { rule: string; detail: string }[];
};

/** Drafts waiting for you, best score first. */
export function listQueue(db: Db, limit = 50): QueueItem[] {
  const rows = db
    .prepare(
      `SELECT m.id, m.revision, p.full_name AS person, p.title, a.name AS company, p.email, m.channel, m.subject, m.body,
              m.why_now, l.intent_score, l.intent_tier, l.score_reasons, m.writer, m.lint_issues
       FROM messages m JOIN leads l ON l.id = m.lead_id JOIN people p ON p.id = l.person_id LEFT JOIN accounts a ON a.id = p.account_id
       WHERE m.status = 'draft' ORDER BY l.intent_score DESC, m.created_at LIMIT ?`,
    )
    .all(limit) as Record<string, unknown>[];
  return rows.map((r) => ({
    id: r.id as string, revision: r.revision as number, person: r.person as string, title: r.title as string | null,
    company: (r.company as string) ?? "", email: r.email as string | null, channel: r.channel as string,
    subject: r.subject as string | null, body: r.body as string, whyNow: r.why_now as string,
    score: r.intent_score as number | null, tier: r.intent_tier as string | null,
    reasons: r.score_reasons ? (JSON.parse(r.score_reasons as string) as string[]) : [],
    writer: r.writer as string | null, issues: r.lint_issues ? JSON.parse(r.lint_issues as string) : [],
  }));
}

/** Resolve a full id or a unique prefix (the CLI shows 8 characters). */
export function resolveMessageId(db: Db, idOrPrefix: string): string {
  if (!/^[0-9a-f-]{4,36}$/i.test(idOrPrefix)) throw new HuntError(400, "bad_id", `not a message id: ${idOrPrefix}`);
  const rows = db.prepare("SELECT id FROM messages WHERE id LIKE ? LIMIT 2").all(`${idOrPrefix.toLowerCase()}%`) as { id: string }[];
  if (rows.length === 0) throw notFound("message", idOrPrefix);
  if (rows.length > 1) throw new HuntError(409, "ambiguous_id", `more than one message starts with ${idOrPrefix}`);
  return rows[0]!.id;
}

function current(db: Db, id: string) {
  const m = db.prepare("SELECT id, status, revision, lead_id FROM messages WHERE id = ?").get(id) as
    | { id: string; status: string; revision: number; lead_id: string } | undefined;
  if (!m) throw notFound("message", id);
  if (m.status !== "draft") throw new HuntError(409, "not_a_draft", `message ${id.slice(0, 8)} is ${m.status}, not a draft`);
  return m;
}

/** Approve a draft. This is the only way a message becomes sendable. */
export function approveMessage(db: Db, id: string, expectedRevision?: number, now = new Date()): number {
  const m = current(db, id);
  if (expectedRevision != null && expectedRevision !== m.revision) throw staleRevision("messages", id, expectedRevision, m.revision);
  const issues = JSON.parse((db.prepare("SELECT coalesce(lint_issues, '[]') AS i FROM messages WHERE id = ?").get(id) as { i: string }).i) as unknown[];
  if (issues.length) throw new HuntError(409, "has_issues", `message ${id.slice(0, 8)} still breaks writing rules; edit it first`);
  return updateWithRevision(db, "messages", id, expectedRevision ?? m.revision, { status: "approved", approved_at: now.toISOString() });
}

/** Replace a draft's text. The rules are re-checked; problems are stored and block approval. */
export function editMessage(db: Db, id: string, patch: { subject?: string | null; body: string }, expectedRevision?: number): { revision: number; issues: { rule: string; detail: string }[] } {
  const m = current(db, id);
  const ctx = db
    .prepare(
      `SELECT m.channel, m.kind, m.subject, a.name AS company, p.full_name AS person FROM messages m JOIN leads l ON l.id = m.lead_id
       JOIN people p ON p.id = l.person_id LEFT JOIN accounts a ON a.id = p.account_id WHERE m.id = ?`,
    )
    .get(id) as { channel: string; kind: string; subject: string | null; company: string; person: string };
  const subject = patch.subject === undefined ? ctx.subject : patch.subject;
  const issues = lint(
    { subject, body: patch.body },
    {
      channel: (ctx.kind === "email" ? "email" : ctx.kind) as Channel, step: "first", language: "en",
      person: { name: ctx.person }, company: ctx.company ?? "", signal: { type: "", summary: "", evidenceUrl: "" }, offer: "", sender: { name: "" },
    },
  );
  const revision = updateWithRevision(db, "messages", id, expectedRevision ?? m.revision, {
    subject, body: patch.body, writer: "you", lint_issues: issues.length ? JSON.stringify(issues) : null,
  });
  return { revision, issues };
}

/** Skip a draft; its lead is marked skipped so it is not queued again. */
export function skipMessage(db: Db, id: string, reason: string, expectedRevision?: number): number {
  const m = current(db, id);
  return tx(db, () => {
    const rev = updateWithRevision(db, "messages", id, expectedRevision ?? m.revision, { status: "skipped", skip_reason: reason || "skipped" });
    db.prepare("UPDATE leads SET stage = 'skipped', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), revision = revision + 1 WHERE id = ?").run(m.lead_id);
    return rev;
  });
}
