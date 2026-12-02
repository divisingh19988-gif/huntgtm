import { type JobSource, type JobQuery, type RawJob } from "../types.ts";

// ---------------------------------------------------------------------------
// SmartRecruiters public postings adapter
// Env: HUNTGTM_SMARTRECRUITERS_COMPANIES - comma-separated company IDs/slugs
// API: GET https://api.smartrecruiters.com/v1/companies/{id}/postings
// ---------------------------------------------------------------------------

// Raw shapes from the SmartRecruiters API - typed strictly (no any)

interface SrLocation {
  city: string | null;
  country: string | null;
  region?: string | null;
}

interface SrEmploymentType {
  id: string;
  label: string;
}

interface SrCompany {
  name: string;
}

interface SrLanguage {
  code: string;
}

interface SrPosting {
  name: string;
  company: SrCompany;
  location: SrLocation;
  typeOfEmployment: SrEmploymentType;
  experienceLevel?: { id: string };
  ref: string;
  releasedDate: string;
  language?: SrLanguage;
}

interface SrPostingsResponse {
  content: SrPosting[];
}

// Guard: narrow unknown API response to SrPostingsResponse
function isSrPosting(v: unknown): v is SrPosting {
  if (typeof v !== "object" || v === null) return false;
  const obj = v as Record<string, unknown>;
  return (
    typeof obj["name"] === "string" &&
    typeof obj["ref"] === "string" &&
    typeof obj["releasedDate"] === "string" &&
    typeof obj["company"] === "object" &&
    obj["company"] !== null &&
    typeof (obj["company"] as Record<string, unknown>)["name"] === "string" &&
    typeof obj["location"] === "object" &&
    obj["location"] !== null &&
    typeof obj["typeOfEmployment"] === "object" &&
    obj["typeOfEmployment"] !== null &&
    typeof (obj["typeOfEmployment"] as Record<string, unknown>)["label"] === "string"
  );
}

function parseSrResponse(body: unknown): SrPosting[] {
  if (typeof body !== "object" || body === null) return [];
  const obj = body as Record<string, unknown>;
  if (!Array.isArray(obj["content"])) return [];
  return (obj["content"] as unknown[]).filter(isSrPosting);
}

// ---------------------------------------------------------------------------
// Mapping helper - exported so the unit test can call it directly
// ---------------------------------------------------------------------------
export function mapSrPostingToRawJob(posting: SrPosting): RawJob {
  return {
    title: posting.name,
    company: posting.company.name,
    location: posting.location.city ?? "",
    country: posting.location.country ?? "",
    url: posting.ref,
    applyUrl: posting.ref,
    description: "",
    employmentType: posting.typeOfEmployment.label,
    source: "smartrecruiters",
    postedAt: posting.releasedDate,
    salaryMin: null,
    salaryMax: null,
    currency: "",
    lang: posting.language?.code ?? "",
  };
}

// ---------------------------------------------------------------------------
// Fetch implementation
// ---------------------------------------------------------------------------
async function fetchCompanyPostings(companyId: string): Promise<RawJob[]> {
  const url = `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(companyId)}/postings`;
  const response = await fetch(url, {
    headers: { Accept: "application/json" },
  });

  if (!response.ok) {
    console.warn(
      `[smartrecruiters] company "${companyId}" returned HTTP ${response.status} - skipping`
    );
    return [];
  }

  const body: unknown = await response.json();
  const postings = parseSrResponse(body);
  return postings.map(mapSrPostingToRawJob);
}

async function fetchSmartRecruiters(query: JobQuery): Promise<RawJob[]> {
  void query; // SmartRecruiters public board returns all open roles; filtering is done downstream

  const raw = process.env["HUNTGTM_SMARTRECRUITERS_COMPANIES"] ?? "";
  if (!raw.trim()) {
    return [];
  }

  const companyIds = raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  if (companyIds.length === 0) {
    return [];
  }

  const results = await Promise.all(
    companyIds.map(async (id) => {
      try {
        return await fetchCompanyPostings(id);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.error(`[smartrecruiters] failed to fetch company "${id}": ${msg}`);
        return [] as RawJob[];
      }
    })
  );

  return results.flat();
}

export const smartrecruitersSource: JobSource = {
  id: "smartrecruiters",
  label: "SmartRecruiters",
  fetch: fetchSmartRecruiters,
};
