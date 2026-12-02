import type { JobSource, JobQuery, RawJob } from "../types.ts";

// Shape of a single offer from Recruitee's public API
interface RecruiteeSalary {
  min?: number | null;
  max?: number | null;
  currency?: string | null;
}

interface RecruiteeOffer {
  title?: unknown;
  company_name?: unknown;
  location?: unknown;
  city?: unknown;
  country_code?: unknown;
  careers_url?: unknown;
  description?: unknown;
  employment_type_code?: unknown;
  min_hours?: unknown;
  salary?: RecruiteeSalary | null;
  published_at?: unknown;
}

interface RecruiteeResponse {
  offers: RecruiteeOffer[];
}

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

function numOrNull(v: unknown): number | null {
  return typeof v === "number" ? v : null;
}

export function mapRecruiteeOfferToRawJob(
  offer: RecruiteeOffer,
  _company: string
): RawJob {
  const salary = offer.salary ?? null;
  return {
    title: str(offer.title),
    company: str(offer.company_name),
    location: str(offer.location) || str(offer.city),
    country: str(offer.country_code),
    url: str(offer.careers_url),
    applyUrl: str(offer.careers_url),
    description: str(offer.description),
    employmentType: str(offer.employment_type_code),
    source: "recruitee",
    postedAt: str(offer.published_at),
    salaryMin: salary ? (numOrNull(salary.min) ?? null) : null,
    salaryMax: salary ? (numOrNull(salary.max) ?? null) : null,
    currency: salary ? str(salary.currency) : "",
    lang: "",
  };
}

function isRecruiteeResponse(data: unknown): data is RecruiteeResponse {
  return (
    typeof data === "object" &&
    data !== null &&
    "offers" in data &&
    Array.isArray((data as Record<string, unknown>)["offers"])
  );
}

async function fetch(_query: JobQuery): Promise<RawJob[]> {
  const raw = process.env["HUNTGTM_RECRUITEE_COMPANIES"] ?? "";
  if (!raw.trim()) {
    console.warn("[recruitee] HUNTGTM_RECRUITEE_COMPANIES not set - returning []");
    return [];
  }

  const companies = raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  const results: RawJob[] = [];

  for (const company of companies) {
    try {
      const url = `https://${company}.recruitee.com/api/offers/`;
      const res = await globalThis.fetch(url, {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) {
        console.warn(
          `[recruitee] ${company}: HTTP ${res.status} - skipping`
        );
        continue;
      }
      const data: unknown = await res.json();
      if (!isRecruiteeResponse(data)) {
        console.warn(`[recruitee] ${company}: unexpected response shape`);
        continue;
      }
      for (const offer of data.offers) {
        results.push(mapRecruiteeOfferToRawJob(offer, company));
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`[recruitee] ${company}: ${msg}`);
    }
  }

  return results;
}

export const recruiteeSource: JobSource = {
  id: "recruitee",
  label: "Recruitee",
  fetch,
};
