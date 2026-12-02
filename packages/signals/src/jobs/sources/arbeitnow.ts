import type { JobSource, JobQuery, RawJob } from "../types.ts";

// Shape of a single item from the Arbeitnow API.
interface ArbeitnowItem {
  slug: string;
  company_name: string;
  title: string;
  description: string;
  remote: boolean;
  url: string;
  tags: string[];
  job_types: string[];
  location: string;
  created_at: number;
}

// Response envelope returned by the Arbeitnow job board API.
interface ArbeitnowResponse {
  data: ArbeitnowItem[];
}

function isArbeitnowItem(v: unknown): v is ArbeitnowItem {
  if (typeof v !== "object" || v === null) return false;
  const obj = v as Record<string, unknown>;
  return (
    typeof obj["slug"] === "string" &&
    typeof obj["company_name"] === "string" &&
    typeof obj["title"] === "string" &&
    typeof obj["description"] === "string" &&
    typeof obj["remote"] === "boolean" &&
    typeof obj["url"] === "string" &&
    Array.isArray(obj["tags"]) &&
    Array.isArray(obj["job_types"]) &&
    typeof obj["location"] === "string" &&
    typeof obj["created_at"] === "number"
  );
}

function isArbeitnowResponse(v: unknown): v is ArbeitnowResponse {
  if (typeof v !== "object" || v === null) return false;
  const obj = v as Record<string, unknown>;
  return Array.isArray(obj["data"]);
}

// Pure mapping function - exported for unit testing without network.
export function mapArbeitnowItemToRawJob(item: ArbeitnowItem): RawJob {
  const employmentType =
    item.job_types.length > 0 ? item.job_types[0] ?? "" : "";
  const postedAt =
    typeof item.created_at === "number" && item.created_at > 0
      ? new Date(item.created_at * 1000).toISOString()
      : "";

  return {
    title: item.title,
    company: item.company_name,
    location: item.location,
    country: "",
    url: item.url,
    applyUrl: item.url,
    description: item.description,
    employmentType,
    source: "arbeitnow",
    postedAt,
    salaryMin: null,
    salaryMax: null,
    currency: "",
    lang: "",
  };
}

async function fetch(_query: JobQuery): Promise<RawJob[]> {
  const API_URL = "https://www.arbeitnow.com/api/job-board-api";

  let raw: unknown;
  try {
    const res = await globalThis.fetch(API_URL, {
      headers: { Accept: "application/json" },
    });
    if (!res.ok) {
      console.error(
        `[arbeitnow] HTTP ${res.status} ${res.statusText}`
      );
      return [];
    }
    raw = await res.json();
  } catch (err) {
    console.error("[arbeitnow] network error:", err);
    return [];
  }

  if (!isArbeitnowResponse(raw)) {
    console.error("[arbeitnow] unexpected response shape");
    return [];
  }

  const jobs: RawJob[] = [];
  for (const item of raw.data) {
    if (!isArbeitnowItem(item)) {
      console.warn("[arbeitnow] skipping malformed item:", item);
      continue;
    }
    try {
      jobs.push(mapArbeitnowItemToRawJob(item));
    } catch (err) {
      console.warn("[arbeitnow] mapping error:", err);
    }
  }

  return jobs;
}

export const arbeitnowSource: JobSource = {
  id: "arbeitnow",
  label: "Arbeitnow",
  fetch,
};
