import { createHash } from "node:crypto";
import type { SignalDraft } from "./hiring.ts";
import { normCompany } from "./hiring.ts";
import { inferCountry } from "./geo.ts";

/** One item from an RSS feed. */
export type FeedItem = { title: string; link: string; pubDate: string; description: string; feed: string };

export type FundingSignal = SignalDraft & {
  type: "funding";
  payload: {
    amount: number | null;
    currency: string | null;
    round: string | null;
    headline: string;
    feed: string;
    sources: string[];
  };
};

/** EU funding news feeds checked live on 2026-12-02. */
export const FUNDING_FEEDS: Record<string, string> = {
  "eu-startups": "https://www.eu-startups.com/feed/",
  "tech.eu": "https://tech.eu/feed/",
};

const ENTITIES: Record<string, string> = {
  "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'", "&#039;": "'", "&#8217;": "’",
  "&#8216;": "‘", "&#8220;": "“", "&#8221;": "”", "&#8211;": "-", "&#8212;": "-", "&nbsp;": " ",
};
const decode = (s: string) =>
  s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&\w+;/g, (e) => ENTITIES[e] ?? e)
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();

const tag = (block: string, name: string) => {
  const m = new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`, "i").exec(block);
  return m ? decode(m[1] ?? "") : "";
};

/** Minimal RSS 2.0 parser: title, link, pubDate, description per item. */
export function parseRss(xml: string, feed: string): FeedItem[] {
  return [...xml.matchAll(/<item\b[\s\S]*?<\/item>/gi)].map((m) => ({
    title: tag(m[0], "title"),
    link: tag(m[0], "link"),
    pubDate: tag(m[0], "pubDate"),
    description: tag(m[0], "description").slice(0, 500),
    feed,
  }));
}

const CURRENCY: Record<string, string> = { "€": "EUR", eur: "EUR", $: "USD", usd: "USD", "£": "GBP", gbp: "GBP", chf: "CHF" };
const SCALE: Record<string, number> = { k: 1e3, m: 1e6, mn: 1e6, million: 1e6, bn: 1e9, billion: 1e9 };

/** First money amount in a headline, e.g. "€920.6k", "$2M", "EUR 12 million". */
export function parseAmount(text: string): { amount: number; currency: string } | null {
  const m = /(€|\$|£|\b(?:EUR|USD|GBP|CHF)\s?)(\d+(?:[.,]\d+)?)\s?(k|mn|m|million|bn|billion)?\b/i.exec(text);
  if (!m) return null;
  const cur = CURRENCY[(m[1] ?? "").trim().toLowerCase()] ?? CURRENCY[(m[1] ?? "").trim()];
  const num = Number((m[2] ?? "").replace(",", "."));
  const scale = SCALE[(m[3] ?? "").toLowerCase()] ?? 1;
  if (!cur || !Number.isFinite(num)) return null;
  return { amount: Math.round(num * scale), currency: cur };
}

export function parseRound(text: string): string | null {
  const m = /\b(pre-seed|preseed|seed|series [a-f]|bridge|growth|pre-series [a-f])\b/i.exec(text);
  return m ? m[1]!.toLowerCase().replace("preseed", "pre-seed") : null;
}

const VERBS = "raises|raised|secures|secured|bags|lands|nets|closes|picks up|snaps up|grabs|scores|collects|attracts|emerges from stealth with|announces|gets";
const DEMONYM: Record<string, string> = {
  german: "DE", "germany's": "DE", berlin: "DE", munich: "DE", hamburg: "DE", austrian: "AT", vienna: "AT",
  swiss: "CH", zurich: "CH", dutch: "NL", amsterdam: "NL", french: "FR", "france's": "FR", paris: "FR",
  british: "GB", "uk's": "GB", london: "GB", spanish: "ES", "spain's": "ES", italian: "IT", "italy's": "IT",
  danish: "DK", swedish: "SE", norwegian: "NO", finnish: "FI", estonian: "EE", polish: "PL", irish: "IE",
  portuguese: "PT", belgian: "BE", "germany’s": "DE", "france’s": "FR", "spain’s": "ES", "italy’s": "IT", "uk’s": "GB",
};

/** Strip lead-ins like "EXCLUSIVE:", "Berlin-based", "German" and pull out a country. */
function cleanName(raw: string): { name: string; country: string } {
  let country = "";
  let name = raw.replace(/^(exclusive|breaking|funding|update)\s*:\s*/i, "").trim();
  for (;;) {
    const m = /^([A-Za-zÀ-ſ]+(?:[’']s)?)(?:-based)?\s+/.exec(name);
    const key = m?.[1]?.toLowerCase();
    if (!m || !key) break;
    const based = /-based$/.test(m[0].trim());
    const c = DEMONYM[key] ?? (based ? inferCountry({ country: "", location: key, url: "" }) : undefined);
    if (c === undefined) break;
    if (c) country ||= c;
    name = name.slice(m[0].length);
  }
  name = name.replace(/^(startup|scaleup|fintech|healthtech|proptech|insurtech|platform|company)\s+/i, "").trim();
  // "EU carbon trading fintech Initiativ": a description, then the name. Keep the trailing capitalised words.
  const words = name.split(" ");
  if (words.length > 4) {
    const tail: string[] = [];
    for (let i = words.length - 1; i >= 0 && /^[A-Z0-9]/.test(words[i]!); i--) tail.unshift(words[i]!);
    if (tail.length && tail.length < words.length) name = tail.join(" ");
  }
  return { name, country };
}

const looksLikeName = (s: string) => s.length >= 2 && s.length <= 40 && /^[A-Z0-9]/.test(s) && s.split(" ").length <= 4;

/**
 * Pull company, amount and round from a funding headline. Returns null unless
 * all of company, amount and a funding verb are present: we never guess a company.
 */
export function parseFundingTitle(title: string): { company: string; country: string; amount: number; currency: string; round: string | null } | null {
  if (/\b(launches|closes|unveils|announces)\b[^.]*\bfund\b/i.test(title) && !/\braises\b/i.test(title)) return null; // a VC's own fund
  const money = parseAmount(title);
  if (!money) return null;

  // "Acme raises €5M ..." / "Backwater emerges from stealth with $2M"
  let m = new RegExp(`^(.{2,80}?)\\s+(?:${VERBS})\\b`, "i").exec(title);
  // "With €4 million in funding, France's Initiativ prepares to ..."
  if (!m) m = /^with [^,]+ (?:in )?(?:funding|investment|round)[^,]*,\s*(.{2,80}?)\s+(?:prepares|plans|aims|sets|is|will|looks|moves|expands|launches)\b/i.exec(title);
  // "M12 backs Model ML" / "Index leads €10M round in Acme"
  if (!m) m = /\b(?:backs|invests in|leads [^,]*? (?:round|investment) in)\s+(.{2,40}?)(?:\s+(?:in|with|to|as)\b|,|$)/i.exec(title);
  if (!m?.[1]) return null;

  const { name, country } = cleanName(m[1]);
  if (!looksLikeName(name)) return null;
  return { company: name, country, ...money, round: parseRound(title) };
}

/**
 * Strength: 0.5 base, +0.1 at 1M, +0.2 at 10M (any currency, face value),
 * +0.1 for a priced round (seed to series C). Capped at 1.
 */
export function fundingStrength(amount: number, round: string | null): number {
  let s = 0.5;
  if (amount >= 10_000_000) s += 0.2;
  else if (amount >= 1_000_000) s += 0.1;
  if (round && /seed|series [a-c]/.test(round)) s += 0.1;
  return Math.min(1, Math.round(s * 100) / 100);
}

export function fundingSignals(items: FeedItem[], opts: { maxAgeDays?: number; now?: Date } = {}): FundingSignal[] {
  const now = (opts.now ?? new Date()).getTime();
  const maxAge = (opts.maxAgeDays ?? 45) * 86_400_000;
  const byCompany = new Map<string, FundingSignal>();
  for (const item of items) {
    if (!item.link) continue;
    const at = Date.parse(item.pubDate);
    if (!Number.isNaN(at) && now - at > maxAge) continue;
    const f = parseFundingTitle(item.title);
    if (!f) continue;
    const observedAt = Number.isNaN(at) ? new Date(now).toISOString() : new Date(at).toISOString();
    // One funding signal per company per month: the same round shows up in several feeds.
    const key = `funding:${normCompany(f.company)}:${observedAt.slice(0, 7)}`;
    const prior = byCompany.get(key);
    if (prior) {
      prior.payload.sources.push(item.link);
      if (!prior.account?.country && f.country) prior.account = { country: f.country };
      continue;
    }
    const amountText = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(f.amount);
    byCompany.set(key, {
      dedupKey: key,
      type: "funding",
      company: f.company,
      summary: `${f.company} raised ${f.currency} ${amountText}${f.round ? ` (${f.round})` : ""}`,
      evidenceUrl: item.link,
      excerpt: item.description.slice(0, 280),
      strength: fundingStrength(f.amount, f.round),
      observedAt,
      account: f.country ? { country: f.country } : undefined,
      payload: { amount: f.amount, currency: f.currency, round: f.round, headline: item.title, feed: item.feed, sources: [item.link] },
    });
  }
  const out = [...byCompany.values()];
  return out.sort((a, b) => b.strength - a.strength);
}

/** Fetch every feed; a failing feed is logged and skipped. */
export async function fetchFundingFeeds(feeds: Record<string, string> = FUNDING_FEEDS): Promise<FeedItem[]> {
  const out: FeedItem[] = [];
  await Promise.all(
    Object.entries(feeds).map(async ([name, url]) => {
      try {
        const res = await fetch(url, { headers: { "User-Agent": "huntgtm (+https://github.com/divisingh19988-gif/huntgtm)" } });
        if (!res.ok) return console.error(`[funding] ${name} HTTP ${res.status}`);
        out.push(...parseRss(await res.text(), name));
      } catch (err) {
        console.error(`[funding] ${name} failed:`, (err as Error).message);
      }
    }),
  );
  return out;
}
