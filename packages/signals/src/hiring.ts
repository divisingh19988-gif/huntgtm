import { createHash, randomUUID } from "node:crypto";
import { suppressedReason, tx, type Db } from "@huntgtm/core";
import type { RawJob } from "./jobs/types.ts";
import { inferCountry, inMarket } from "./geo.ts";

/** A signal ready to store: who, why now, and the proof. */
export type SignalDraft = {
  dedupKey: string;
  type: string;
  company: string;
  summary: string;
  evidenceUrl: string;
  excerpt: string;
  strength: number;
  observedAt: string;
  /** Optional account facts the signal reveals (e.g. country from a news article). */
  account?: { country?: string };
  payload: Record<string, unknown>;
};

export type HiringSignal = SignalDraft & {
  type: "hiring";
  payload: {
    role: string;
    country: string;
    postings: { title: string; url: string; postedAt: string; location: string; country: string }[];
  };
};

export type HiringOptions = {
  /** Role phrases, e.g. ["gtm engineer", "growth marketing"]. Every word of a phrase must appear in the title. */
  rolePhrases: string[];
  /** Ignore postings older than this many days. Postings without a date are kept at lower strength. */
  maxAgeDays?: number;
  now?: Date;
  maxEvidence?: number;
  /** ISO country codes. Postings in other known countries are dropped; unknown ones are kept. */
  countries?: string[];
  /** Drop postings whose title contains any of these (case-insensitive), e.g. ["Werkstudent", "Praktikum"]. */
  excludeKeywords?: string[];
};

const DAY = 86_400_000;
const words = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(" ").filter(Boolean);
export const normCompany = (s: string) => words(s).join(" ");

/** The first phrase whose every word appears as a whole word in the title, or null. */
export function matchRole(title: string, phrases: string[]): string | null {
  const t = new Set(words(title));
  for (const p of phrases) {
    const w = words(p);
    if (w.length > 0 && w.every((x) => t.has(x))) return p;
  }
  return null;
}

/**
 * Group matching postings by company into one hiring signal each.
 * Strength rises with posting count and freshness: 0.4 base, +0.1 per extra
 * posting (max +0.3), +0.3 scaled by recency of the newest posting.
 */
export function hiringSignals(jobs: RawJob[], opts: HiringOptions): HiringSignal[] {
  const now = (opts.now ?? new Date()).getTime();
  const maxAge = (opts.maxAgeDays ?? 30) * DAY;
  const maxEvidence = opts.maxEvidence ?? 5;

  const byCompany = new Map<string, { company: string; role: string; jobs: RawJob[] }>();
  for (const job of jobs) {
    if (!job.company.trim() || !job.url) continue;
    if (!inMarket(job, opts.countries ?? [])) continue;
    const lowerTitle = job.title.toLowerCase();
    if ((opts.excludeKeywords ?? []).some((k) => k.trim() && lowerTitle.includes(k.trim().toLowerCase()))) continue;
    const role = matchRole(job.title, opts.rolePhrases);
    if (!role) continue;
    const posted = job.postedAt ? Date.parse(job.postedAt) : NaN;
    if (!Number.isNaN(posted) && now - posted > maxAge) continue;
    const key = normCompany(job.company);
    const g = byCompany.get(key) ?? { company: job.company.trim(), role, jobs: [] };
    if (!g.jobs.some((j) => j.url === job.url)) g.jobs.push(job);
    byCompany.set(key, g);
  }

  const out: HiringSignal[] = [];
  for (const [key, g] of byCompany) {
    const sorted = [...g.jobs].sort((a, b) => (Date.parse(b.postedAt) || 0) - (Date.parse(a.postedAt) || 0));
    const evidence = sorted.slice(0, maxEvidence);
    const newest = evidence[0]!;
    const newestAt = Date.parse(newest.postedAt);
    const recency = Number.isNaN(newestAt) ? 0 : Math.max(0, 1 - (now - newestAt) / maxAge);
    const strength = Math.min(1, 0.4 + Math.min(0.3, 0.1 * (g.jobs.length - 1)) + 0.3 * recency);
    const urls = evidence.map((j) => j.url).sort().join("|");
    const n = g.jobs.length;
    out.push({
      dedupKey: `hiring:${key}:${createHash("sha256").update(urls).digest("hex").slice(0, 16)}`,
      type: "hiring",
      company: g.company,
      summary: `${g.company} is hiring: ${newest.title}${n > 1 ? ` (+${n - 1} more matching role${n > 2 ? "s" : ""})` : ""}`,
      evidenceUrl: newest.url,
      excerpt: newest.description.slice(0, 280),
      strength: Math.round(strength * 100) / 100,
      observedAt: Number.isNaN(newestAt) ? new Date(now).toISOString() : new Date(newestAt).toISOString(),
      payload: {
        role: g.role,
        country: inferCountry(newest),
        postings: evidence.map((j) => ({
          title: j.title, url: j.url, postedAt: j.postedAt, location: j.location, country: inferCountry(j),
        })),
      },
    });
  }
  return out.sort((a, b) => b.strength - a.strength);
}

export type StoreResult = { inserted: number; duplicate: number; suppressed: string[] };

/** Store signals, creating accounts by company name. Suppressed companies are skipped, never stored. */
export function storeSignals(db: Db, drafts: SignalDraft[]): StoreResult {
  const result: StoreResult = { inserted: 0, duplicate: 0, suppressed: [] };
  const findAccount = db.prepare("SELECT id FROM accounts WHERE lower(name) = ?");
  const allAccounts = db.prepare("SELECT id, name FROM accounts");
  const insAccount = db.prepare("INSERT INTO accounts (id, name, country) VALUES (?, ?, ?)");
  const fillCountry = db.prepare("UPDATE accounts SET country = ? WHERE id = ? AND country IS NULL");
  const insSignal = db.prepare(
    `INSERT OR IGNORE INTO signals (id, dedup_key, type, account_id, summary, evidence_url, excerpt, strength, payload, observed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );

  tx(db, () => {
    for (const d of drafts) {
      // Listening signals (e.g. Reddit asks) have no company: store them without an account.
      if (!d.company.trim()) {
        const r = insSignal.run(
          randomUUID(), d.dedupKey, d.type, null, d.summary, d.evidenceUrl, d.excerpt, d.strength,
          JSON.stringify(d.payload), d.observedAt,
        );
        if (r.changes > 0) result.inserted++;
        else result.duplicate++;
        continue;
      }
      if (suppressedReason(db, { company: d.company })) {
        result.suppressed.push(d.company);
        continue;
      }
      const norm = normCompany(d.company);
      let acc = findAccount.get(d.company.toLowerCase()) as { id: string } | undefined;
      acc ??= (allAccounts.all() as { id: string; name: string }[]).find((a) => normCompany(a.name) === norm);
      const accountId = acc?.id ?? randomUUID();
      const country = d.account?.country || (typeof d.payload.country === "string" ? d.payload.country : "") || null;
      if (!acc) insAccount.run(accountId, d.company, country);
      else if (country) fillCountry.run(country, accountId);
      const r = insSignal.run(
        randomUUID(), d.dedupKey, d.type, accountId, d.summary, d.evidenceUrl, d.excerpt, d.strength,
        JSON.stringify(d.payload), d.observedAt,
      );
      if (r.changes > 0) result.inserted++;
      else result.duplicate++;
    }
  });
  return result;
}
