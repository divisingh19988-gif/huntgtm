import { promises as dns } from "node:dns";

export type Resolver = {
  resolveTxt(name: string): Promise<string[][]>;
  resolveMx(name: string): Promise<{ exchange: string; priority: number }[]>;
};

export type Check = { ok: boolean; detail: string };
export type DomainReport = { domain: string; ok: boolean; mx: Check; spf: Check; dmarc: Check; dkim: Check; skipped?: string };

/** Consumer mailbox domains sign and publish their own records; nothing to check. */
const PROVIDER_DOMAINS = new Set(["gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "icloud.com", "gmx.de", "gmx.net", "web.de", "yahoo.com"]);
/** DKIM selectors used by Google Workspace, Microsoft 365 and common providers. */
export const DKIM_SELECTORS = ["google", "selector1", "selector2", "default", "k1", "s1", "dkim", "mail"];

async function txt(r: Resolver, name: string): Promise<string[]> {
  try {
    return (await r.resolveTxt(name)).map((parts) => parts.join(""));
  } catch {
    return [];
  }
}

/**
 * Check a sending domain: MX, SPF, DMARC and DKIM. Uses plain DNS lookups,
 * which cost nothing. `ok` requires SPF, DMARC and a DKIM key; MX is reported
 * because replies need somewhere to land.
 */
export async function checkDomain(domain: string, opts: { resolver?: Resolver; selectors?: string[] } = {}): Promise<DomainReport> {
  const d = domain.trim().toLowerCase();
  const ok: Check = { ok: true, detail: "provider-managed" };
  if (PROVIDER_DOMAINS.has(d)) return { domain: d, ok: true, mx: ok, spf: ok, dmarc: ok, dkim: ok, skipped: "consumer mailbox: the provider publishes and signs" };
  const r = opts.resolver ?? dns;

  let mx: Check;
  try {
    const recs = await r.resolveMx(d);
    mx = recs.length ? { ok: true, detail: recs.sort((a, b) => a.priority - b.priority).map((x) => x.exchange).slice(0, 3).join(", ") } : { ok: false, detail: "no MX records" };
  } catch {
    mx = { ok: false, detail: "no MX records" };
  }

  const spfRecs = (await txt(r, d)).filter((t) => /^v=spf1\b/i.test(t));
  const spf: Check =
    spfRecs.length === 0 ? { ok: false, detail: "no SPF record" }
    : spfRecs.length > 1 ? { ok: false, detail: "more than one SPF record (receivers treat this as a failure)" }
    : /\+all\b/.test(spfRecs[0]!) ? { ok: false, detail: "SPF ends in +all, which lets anyone send as you" }
    : { ok: true, detail: spfRecs[0]! };

  const dmarcRec = (await txt(r, `_dmarc.${d}`)).find((t) => /^v=DMARC1\b/i.test(t));
  const policy = dmarcRec ? /\bp=(\w+)/i.exec(dmarcRec)?.[1]?.toLowerCase() : undefined;
  const dmarc: Check = !dmarcRec ? { ok: false, detail: "no DMARC record" } : { ok: true, detail: `policy ${policy ?? "missing"}${policy === "none" ? " (monitoring only)" : ""}` };

  let dkim: Check = { ok: false, detail: `no DKIM key found for selectors ${(opts.selectors ?? DKIM_SELECTORS).join(", ")}` };
  for (const sel of opts.selectors ?? DKIM_SELECTORS) {
    const rec = (await txt(r, `${sel}._domainkey.${d}`)).find((t) => /\bp=[A-Za-z0-9+/]/.test(t));
    if (rec) {
      dkim = { ok: true, detail: `selector ${sel}` };
      break;
    }
  }
  return { domain: d, ok: spf.ok && dmarc.ok && dkim.ok, mx, spf, dmarc, dkim };
}
