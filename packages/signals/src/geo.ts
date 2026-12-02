import type { RawJob } from "./jobs/types.ts";

// Small, explicit lookup. Covers the markets huntgtm targets first (DACH, Benelux,
// Nordics, UK, FR, ES, IT, PL, US). Unknown stays unknown: we never guess wide.
const PLACES: Record<string, string> = {
  // countries, several spellings
  germany: "DE", deutschland: "DE", austria: "AT", oesterreich: "AT", österreich: "AT",
  switzerland: "CH", schweiz: "CH", suisse: "CH", netherlands: "NL", nederland: "NL",
  belgium: "BE", belgie: "BE", france: "FR", spain: "ES", espana: "ES", italy: "IT", italia: "IT",
  poland: "PL", polska: "PL", denmark: "DK", sweden: "SE", norway: "NO", finland: "FI",
  ireland: "IE", portugal: "PT", "united kingdom": "GB", uk: "GB", england: "GB", scotland: "GB",
  "united states": "US", usa: "US",
  // cities
  berlin: "DE", munich: "DE", münchen: "DE", muenchen: "DE", hamburg: "DE", cologne: "DE", köln: "DE",
  koeln: "DE", frankfurt: "DE", stuttgart: "DE", düsseldorf: "DE", duesseldorf: "DE", leipzig: "DE",
  dresden: "DE", hannover: "DE", nuremberg: "DE", nürnberg: "DE", bremen: "DE", essen: "DE",
  dortmund: "DE", bonn: "DE", karlsruhe: "DE", mannheim: "DE", potsdam: "DE", paderborn: "DE",
  vienna: "AT", wien: "AT", graz: "AT", linz: "AT", salzburg: "AT",
  zurich: "CH", zürich: "CH", geneva: "CH", basel: "CH", bern: "CH", lausanne: "CH",
  amsterdam: "NL", rotterdam: "NL", utrecht: "NL", "the hague": "NL", eindhoven: "NL",
  brussels: "BE", antwerp: "BE", paris: "FR", lyon: "FR", madrid: "ES", barcelona: "ES",
  milan: "IT", milano: "IT", rome: "IT", warsaw: "PL", krakow: "PL", copenhagen: "DK",
  stockholm: "SE", oslo: "NO", helsinki: "FI", dublin: "IE", lisbon: "PT",
  london: "GB", manchester: "GB", edinburgh: "GB", bristol: "GB",
  "new york": "US", "san francisco": "US", "los angeles": "US", boston: "US", seattle: "US",
  austin: "US", chicago: "US",
};

const TLD: Record<string, string> = {
  de: "DE", at: "AT", ch: "CH", nl: "NL", be: "BE", fr: "FR", es: "ES", it: "IT", pl: "PL",
  dk: "DK", se: "SE", no: "NO", fi: "FI", ie: "IE", pt: "PT", uk: "GB",
};

const norm = (s: string) => s.toLowerCase().replace(/[(),/|;-]+/g, " ").replace(/\s+/g, " ").trim();

/** Best-effort ISO country for a posting, or "" when unknown. */
export function inferCountry(job: Pick<RawJob, "country" | "location" | "url">): string {
  const explicit = job.country.trim().toUpperCase();
  if (/^[A-Z]{2}$/.test(explicit)) return explicit === "UK" ? "GB" : explicit;
  const fromName = PLACES[job.country.trim().toLowerCase()];
  if (fromName) return fromName;

  const loc = ` ${norm(job.location)} `;
  // Longest names first so "new york" wins over "york"-like partials.
  for (const name of Object.keys(PLACES).sort((a, b) => b.length - a.length)) {
    if (loc.includes(` ${name} `)) return PLACES[name]!;
  }

  try {
    const host = new URL(job.url).hostname;
    const tld = host.split(".").pop() ?? "";
    if (TLD[tld]) return TLD[tld]!;
  } catch {
    // no or relative URL
  }
  return "";
}

/**
 * Keep jobs in the given countries. Jobs whose country cannot be inferred are
 * kept, because dropping them would silently lose real signals.
 */
export function inMarket(job: Pick<RawJob, "country" | "location" | "url">, countries: string[]): boolean {
  if (countries.length === 0) return true;
  const c = inferCountry(job);
  return c === "" || countries.map((x) => x.toUpperCase()).includes(c);
}
