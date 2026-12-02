import type { Db } from "./db.ts";

export type Contact = {
  email?: string | null;
  linkedinUrl?: string | null;
  company?: string | null;
};

const norm = (s: string) => s.trim().toLowerCase();

/** Normalise a LinkedIn profile URL to `linkedin.com/in/<slug>` so variants match. */
export function normLinkedin(url: string): string {
  const m = /linkedin\.com\/in\/([^/?#]+)/i.exec(url);
  return m?.[1] ? `linkedin.com/in/${decodeURIComponent(m[1]).toLowerCase()}` : norm(url);
}

/** Returns the reason a contact is suppressed, or null when it is clear to contact. */
export function suppressedReason(db: Db, c: Contact): string | null {
  const q = db.prepare("SELECT reason FROM suppressions WHERE kind = ? AND value = ?");
  const hit = (kind: string, value: string) =>
    (q.get(kind, value) as { reason: string } | undefined)?.reason ?? null;

  if (c.email) {
    const email = norm(c.email);
    const r = hit("email", email) ?? hit("domain", email.split("@")[1] ?? "");
    if (r) return r;
  }
  if (c.linkedinUrl) {
    const r = hit("linkedin", normLinkedin(c.linkedinUrl));
    if (r) return r;
  }
  if (c.company) {
    const r = hit("company", norm(c.company));
    if (r) return r;
  }
  return null;
}

export function suppress(db: Db, kind: "email" | "linkedin" | "domain" | "company", value: string, reason: string) {
  const v = kind === "linkedin" ? normLinkedin(value) : norm(value);
  db.prepare("INSERT OR REPLACE INTO suppressions (kind, value, reason) VALUES (?, ?, ?)").run(kind, v, reason);
}
