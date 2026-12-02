import type { JobSource, JobQuery, RawJob } from "../types.ts";

// Shape of a single result item from the Adzuna search API.
interface AdzunaCompany {
  display_name: string;
}

interface AdzunaLocation {
  display_name: string;
  area: string[];
}

interface AdzunaResult {
  title: string;
  company: AdzunaCompany;
  location: AdzunaLocation;
  redirect_url: string;
  description: string;
  contract_time?: string;
  contract_type?: string;
  salary_min?: number;
  salary_max?: number;
  created: string;
}

// Response envelope returned by the Adzuna job search API.
interface AdzunaResponse {
  results: AdzunaResult[];
}

function isAdzunaCompany(v: unknown): v is AdzunaCompany {
  if (typeof v !== "object" || v === null) return false;
  const obj = v as Record<string, unknown>;
  return typeof obj["display_name"] === "string";
}

function isAdzunaLocation(v: unknown): v is AdzunaLocation {
  if (typeof v !== "object" || v === null) return false;
  const obj = v as Record<string, unknown>;
  return (
    typeof obj["display_name"] === "string" && Array.isArray(obj["area"])
  );
}

function isAdzunaResult(v: unknown): v is AdzunaResult {
  if (typeof v !== "object" || v === null) return false;
  const obj = v as Record<string, unknown>;
  return (
    typeof obj["title"] === "string" &&
    isAdzunaCompany(obj["company"]) &&
    isAdzunaLocation(obj["location"]) &&
    typeof obj["redirect_url"] === "string" &&
    typeof obj["description"] === "string" &&
    typeof obj["created"] === "string"
  );
}

function isAdzunaResponse(v: unknown): v is AdzunaResponse {
  if (typeof v !== "object" || v === null) return false;
  const obj = v as Record<string, unknown>;
  return Array.isArray(obj["results"]);
}

// Pure mapping function - exported for unit testing without network.
export function mapAdzunaResultToRawJob(item: AdzunaResult): RawJob {
  return {
    title: item.title,
    company: item.company.display_name,
    location: item.location.display_name,
    country: "DE",
    url: item.redirect_url,
    applyUrl: item.redirect_url,
    description: item.description,
    employmentType: item.contract_time ?? "",
    source: "adzuna",
    postedAt: item.created,
    salaryMin: item.salary_min ?? null,
    salaryMax: item.salary_max ?? null,
    currency: "EUR",
    lang: "",
  };
}

async function fetch(query: JobQuery): Promise<RawJob[]> {
  const appId = process.env["HUNTGTM_ADZUNA_ID"];
  const appKey = process.env["HUNTGTM_ADZUNA_KEY"];

  if (!appId || !appKey) {
    console.warn("[adzuna] HUNTGTM_ADZUNA_ID or HUNTGTM_ADZUNA_KEY not set - skipping");
    return [];
  }

  const roles = query.roles.length > 0 ? query.roles : [""];
  const jobs: RawJob[] = [];

  for (const role of roles) {
    const url = new URL("https://api.adzuna.com/v1/api/jobs/de/search/1");
    url.searchParams.set("app_id", appId);
    url.searchParams.set("app_key", appKey);
    url.searchParams.set("results_per_page", "50");
    if (role) {
      url.searchParams.set("what", role);
    }

    let raw: unknown;
    try {
      const res = await globalThis.fetch(url.toString(), {
        headers: { Accept: "application/json" },
      });
      if (!res.ok) {
        console.error(
          `[adzuna] HTTP ${res.status} ${res.statusText} for role "${role}"`
        );
        continue;
      }
      raw = await res.json();
    } catch (err) {
      console.error(`[adzuna] network error for role "${role}":`, err);
      continue;
    }

    if (!isAdzunaResponse(raw)) {
      console.error(`[adzuna] unexpected response shape for role "${role}"`);
      continue;
    }

    for (const item of raw.results) {
      if (!isAdzunaResult(item)) {
        console.warn("[adzuna] skipping malformed result:", item);
        continue;
      }
      try {
        jobs.push(mapAdzunaResultToRawJob(item));
      } catch (err) {
        console.warn("[adzuna] mapping error:", err);
      }
    }
  }

  return jobs;
}

export const adzunaSource: JobSource = {
  id: "adzuna",
  label: "Adzuna",
  fetch,
};
