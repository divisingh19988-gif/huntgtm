import { createHash, randomUUID } from "node:crypto";
import { normLinkedin, suppressedReason, tx, type Db } from "@huntgtm/core";
import { normCompany } from "./hiring.ts";

/** Someone who reacted to or commented on a LinkedIn post. */
export type Engager = { name: string; headline: string; profileUrl: string; providerId?: string; kind: "reaction" | "comment"; at?: string };

/** "Head of Growth at Acme GmbH" / "CFO @ Beta" / "Leiterin Finanzen bei Gamma AG" -> title and company. */
export function parseHeadline(headline: string): { title: string; company: string | null } {
  const h = headline.split(/\s[|·•]\s/)[0]!.trim();
  const m = /^(.{2,80}?)\s+(?:at|@|bei|chez)\s+(.{2,60})$/i.exec(h);
  if (!m) return { title: h, company: null };
  return { title: m[1]!.trim(), company: m[2]!.replace(/[.,;]+$/, "").trim() };
}

export type EngagerResult = { people: number; signals: number; noCompany: number; suppressed: number };

/**
 * Turn the engagers of one post into people and person-level signals.
 * A comment counts more than a reaction; engaging with a competitor's post
 * counts more than engaging with your own. Engagers whose headline names no
 * company are stored as people with a signal but cannot be scored by account.
 */
export function storeEngagers(db: Db, engagers: Engager[], opts: { postUrl: string; competitor?: string; now?: Date }): EngagerResult {
  const at = (opts.now ?? new Date()).toISOString();
  const res: EngagerResult = { people: 0, signals: 0, noCompany: 0, suppressed: 0 };
  const whose = opts.competitor ? `${opts.competitor}'s` : "your";
  tx(db, () => {
    for (const e of engagers) {
      const li = normLinkedin(e.profileUrl);
      const { title, company } = parseHeadline(e.headline);
      if (suppressedReason(db, { linkedinUrl: li, company })) {
        res.suppressed++;
        continue;
      }
      let accountId: string | null = null;
      if (company) {
        const acc = (db.prepare("SELECT id, name FROM accounts").all() as { id: string; name: string }[]).find((a) => normCompany(a.name) === normCompany(company));
        accountId = acc?.id ?? randomUUID();
        if (!acc) db.prepare("INSERT INTO accounts (id, name) VALUES (?, ?)").run(accountId, company);
      } else res.noCompany++;

      let person = db.prepare("SELECT id FROM people WHERE linkedin_url = ?").get(li) as { id: string } | undefined;
      if (!person) {
        person = { id: randomUUID() };
        db.prepare("INSERT INTO people (id, account_id, full_name, title, linkedin_url, linkedin_provider_id) VALUES (?, ?, ?, ?, ?, ?)").run(
          person.id, accountId, e.name, title || null, li, e.providerId ?? null,
        );
        res.people++;
      }
      const strength = Math.round(Math.min(1, (e.kind === "comment" ? 0.7 : 0.6) + (opts.competitor ? 0.1 : 0)) * 100) / 100;
      const key = `engaged:${createHash("sha256").update(`${opts.postUrl}|${li}|${e.kind}`).digest("hex").slice(0, 20)}`;
      const r = db
        .prepare(
          `INSERT OR IGNORE INTO signals (id, dedup_key, type, account_id, person_id, summary, evidence_url, strength, payload, observed_at)
           VALUES (?, ?, 'engaged', ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          randomUUID(), key, accountId, person.id,
          `${e.name}${company ? ` (${company})` : ""} ${e.kind === "comment" ? "commented on" : "reacted to"} ${whose} LinkedIn post`,
          opts.postUrl, strength, JSON.stringify({ kind: e.kind, competitor: opts.competitor ?? null, headline: e.headline }), e.at ?? at,
        );
      res.signals += Number(r.changes);
    }
  });
  return res;
}
