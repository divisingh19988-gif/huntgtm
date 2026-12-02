import type { JobSource, JobQuery, RawJob } from "../types.ts";

// Bundesagentur fuer Arbeit job search, API v6.
// v4 started answering 403 "No match found for request"; v6 is the live path
// (verified 2026-12-02). The key is the shared public key the official apps use.
const BASE_URL = "https://rest.arbeitsagentur.de/jobboerse/jobsuche-service/pc/v6/jobs";
const API_KEY = "jobboerse-jobsuche";

type V6Address = { ort?: string; plz?: string; region?: string; land?: string };
type V6Item = {
  stellenangebotsart?: string;
  stellenangebotsTitel?: string;
  firma?: string;
  referenznummer?: string;
  hauptberuf?: string;
  stellenlokationen?: { adresse?: V6Address }[];
  veroeffentlichungszeitraum?: { von?: string };
  aenderungsdatum?: string;
  homeofficemoeglich?: boolean;
  arbeitszeitVollzeit?: boolean;
};

// Country names as the API writes them, mapped to ISO codes.
const LAND: Record<string, string> = {
  DEUTSCHLAND: "DE",
  OESTERREICH: "AT",
  ÖSTERREICH: "AT",
  SCHWEIZ: "CH",
  NIEDERLANDE: "NL",
};

/** Map one v6 result to a RawJob. Returns null for non-employment offers or incomplete items. */
export function mapV6Item(item: V6Item): RawJob | null {
  if (item.stellenangebotsart && item.stellenangebotsart !== "ARBEIT") return null;
  const title = item.stellenangebotsTitel?.trim();
  const company = item.firma?.trim();
  const ref = item.referenznummer?.trim();
  if (!title || !company || !ref) return null;

  const addr = item.stellenlokationen?.[0]?.adresse ?? {};
  const land = (addr.land ?? "").toUpperCase();
  const detailUrl = `https://www.arbeitsagentur.de/jobsuche/jobdetail/${encodeURIComponent(ref)}`;
  return {
    title,
    company,
    location: addr.ort ?? "",
    country: LAND[land] ?? (land ? land : "DE"),
    url: detailUrl,
    applyUrl: detailUrl,
    description: item.hauptberuf ?? "",
    employmentType: item.arbeitszeitVollzeit === false ? "part-time" : item.arbeitszeitVollzeit ? "full-time" : "",
    source: "bundesagentur",
    postedAt: item.veroeffentlichungszeitraum?.von ?? "",
    salaryMin: null,
    salaryMax: null,
    currency: "",
    lang: "de",
  };
}

/** Parse a v6 response body. Unknown shapes yield []. */
export function parseV6Response(body: unknown): RawJob[] {
  const list = (body as { ergebnisliste?: unknown })?.ergebnisliste;
  if (!Array.isArray(list)) return [];
  const out: RawJob[] = [];
  for (const raw of list) {
    if (typeof raw !== "object" || raw === null) continue;
    const job = mapV6Item(raw as V6Item);
    if (job) out.push(job);
  }
  return out;
}

export function buildUrl(query: JobQuery, size = 50): string {
  // angebotsart=1 = employment ("Arbeit"), excludes training and self-employment.
  const params = new URLSearchParams({ size: String(size), angebotsart: "1" });
  if (query.roles[0]) params.set("was", query.roles[0]);
  if (query.locations[0]) params.set("wo", query.locations[0]);
  return `${BASE_URL}?${params.toString()}`;
}

async function fetchJobs(query: JobQuery): Promise<RawJob[]> {
  // One request per role (max 5), since the API takes a single "was" term.
  const roles = query.roles.length ? query.roles.slice(0, 5) : [""];
  const out: RawJob[] = [];
  for (const role of roles) {
    const url = buildUrl({ ...query, roles: role ? [role] : [] });
    try {
      const res = await globalThis.fetch(url, { headers: { "X-API-Key": API_KEY, Accept: "application/json" } });
      if (!res.ok) {
        console.error(`[bundesagentur] HTTP ${res.status} for "${role}"`);
        continue;
      }
      out.push(...parseV6Response(await res.json()));
    } catch (err) {
      console.error("[bundesagentur] network error:", (err as Error).message);
    }
  }
  return out;
}

export const bundesagenturSource: JobSource = {
  id: "bundesagentur",
  label: "Bundesagentur fuer Arbeit",
  fetch: fetchJobs,
};
