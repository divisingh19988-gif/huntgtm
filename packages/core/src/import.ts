import { createHash, randomUUID } from "node:crypto";
import { csvRecords } from "./csv.ts";
import { tx, type Db } from "./db.ts";
import { normLinkedin, suppressedReason } from "./suppression.ts";

/** Header aliases seen in Sales Navigator, Clay, Apollo, HubSpot and hand-made exports. */
const ALIASES: Record<string, string[]> = {
  fullName: ["full name", "name", "person name", "contact name"],
  firstName: ["first name", "firstname", "given name"],
  lastName: ["last name", "lastname", "surname", "family name"],
  email: ["email", "e-mail", "work email", "email address", "business email"],
  linkedin: ["linkedin", "linkedin url", "linkedin profile", "person linkedin url", "profile url", "linkedin profile url"],
  title: ["title", "job title", "position", "role", "headline"],
  company: ["company", "company name", "organization", "organisation", "account", "account name", "employer"],
  domain: ["domain", "company domain", "website", "company website", "url"],
  country: ["country", "company country", "person country"],
  location: ["location", "city", "person location"],
};

const norm = (h: string) => h.toLowerCase().replace(/[_\-.]+/g, " ").replace(/\s+/g, " ").trim();

export function mapHeaders(headers: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [field, aliases] of Object.entries(ALIASES)) {
    const hit = headers.find((h) => aliases.includes(norm(h)));
    if (hit) out[field] = hit;
  }
  return out;
}

const domainOf = (v: string) => {
  const s = v.trim().toLowerCase();
  if (!s) return null;
  try {
    return new URL(s.includes("://") ? s : `https://${s}`).hostname.replace(/^www\./, "") || null;
  } catch {
    return null;
  }
};

export type ImportResult = {
  rows: number;
  createdPeople: number;
  updatedPeople: number;
  createdAccounts: number;
  signals: number;
  skipped: { row: number; reason: string }[];
};

export type ImportOptions = {
  /** Name of the list, recorded as the observation source. */
  source: string;
  /** Also store a `list` signal per person with this strength (0 to 1). */
  signalStrength?: number;
  now?: Date;
};

/**
 * Import people from CSV text. Rows need a name plus an email or LinkedIn URL.
 * Existing people (same email or LinkedIn) are updated, never duplicated.
 * Suppressed people and companies are skipped and reported.
 */
export function importPeopleCsv(db: Db, csv: string, opts: ImportOptions): ImportResult {
  const records = csvRecords(csv);
  const cols = mapHeaders(Object.keys(records[0] ?? {}));
  const get = (r: Record<string, string>, f: string) => (cols[f] ? (r[cols[f]!] ?? "").trim() : "");
  const at = (opts.now ?? new Date()).toISOString();
  const result: ImportResult = { rows: records.length, createdPeople: 0, updatedPeople: 0, createdAccounts: 0, signals: 0, skipped: [] };

  const q = {
    accByDomain: db.prepare("SELECT id FROM accounts WHERE domain = ?"),
    accByName: db.prepare("SELECT id FROM accounts WHERE lower(name) = lower(?)"),
    insAcc: db.prepare("INSERT INTO accounts (id, name, domain, country) VALUES (?, ?, ?, ?)"),
    personBy: db.prepare("SELECT id FROM people WHERE (email IS NOT NULL AND email = ?) OR (linkedin_url IS NOT NULL AND linkedin_url = ?)"),
    insPerson: db.prepare(
      "INSERT INTO people (id, account_id, full_name, title, email, email_status, linkedin_url, location) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    ),
    updPerson: db.prepare(
      `UPDATE people SET account_id = coalesce(?, account_id), title = coalesce(?, title), email = coalesce(email, ?),
       linkedin_url = coalesce(linkedin_url, ?), location = coalesce(?, location),
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), revision = revision + 1 WHERE id = ?`,
    ),
    obs: db.prepare(
      "INSERT INTO observations (id, person_id, kind, value, source, observed_at) VALUES (?, ?, 'list_membership', ?, ?, ?)",
    ),
    sig: db.prepare(
      `INSERT OR IGNORE INTO signals (id, dedup_key, type, account_id, person_id, summary, evidence_url, strength, observed_at)
       VALUES (?, ?, 'list', ?, ?, ?, ?, ?, ?)`,
    ),
  };

  tx(db, () => {
    records.forEach((r, i) => {
      const row = i + 2; // header is row 1
      const name = get(r, "fullName") || [get(r, "firstName"), get(r, "lastName")].filter(Boolean).join(" ");
      const email = get(r, "email").toLowerCase() || null;
      const li = get(r, "linkedin") ? normLinkedin(get(r, "linkedin")) : null;
      const company = get(r, "company");
      if (!name) return result.skipped.push({ row, reason: "no name" });
      if (!email && !li) return result.skipped.push({ row, reason: "no email or LinkedIn URL" });
      if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return result.skipped.push({ row, reason: `bad email ${email}` });
      const why = suppressedReason(db, { email, linkedinUrl: li, company });
      if (why) return result.skipped.push({ row, reason: `do-not-contact: ${why}` });

      let accountId: string | null = null;
      if (company) {
        const domain = domainOf(get(r, "domain"));
        const acc = ((domain && q.accByDomain.get(domain)) || q.accByName.get(company)) as { id: string } | undefined;
        if (acc) accountId = acc.id;
        else {
          accountId = randomUUID();
          q.insAcc.run(accountId, company, domain, get(r, "country").toUpperCase().slice(0, 2) || null);
          result.createdAccounts++;
        }
      }

      const existing = q.personBy.get(email, li) as { id: string } | undefined;
      let personId: string;
      if (existing) {
        personId = existing.id;
        q.updPerson.run(accountId, get(r, "title") || null, email, li, get(r, "location") || null, personId);
        result.updatedPeople++;
      } else {
        personId = randomUUID();
        q.insPerson.run(personId, accountId, name, get(r, "title") || null, email, email ? "unknown" : null, li, get(r, "location") || null);
        result.createdPeople++;
      }
      q.obs.run(randomUUID(), personId, opts.source, opts.source, at);

      if (opts.signalStrength != null) {
        const key = `list:${createHash("sha256").update(`${opts.source}|${email ?? li}`).digest("hex").slice(0, 20)}`;
        const res = q.sig.run(
          randomUUID(), key, accountId, personId, `${name} is on the list "${opts.source}"`,
          `list:${encodeURIComponent(opts.source)}#row-${row}`, Math.max(0, Math.min(1, opts.signalStrength)), at,
        );
        result.signals += Number(res.changes);
      }
    });
  });
  return result;
}
