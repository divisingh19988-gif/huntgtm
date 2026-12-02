import type { JobSource, JobQuery, RawJob } from "../types.ts";

// Shape of a single job item returned by the Jooble API.
interface JoobleJob {
  title: string;
  location: string;
  snippet: string;
  salary: string;
  source: string;
  type: string;
  link: string;
  company: string;
  updated: string;
  id: string;
}

// Response envelope returned by the Jooble API.
interface JoobleResponse {
  totalCount: number;
  jobs: JoobleJob[];
}

function isJoobleJob(v: unknown): v is JoobleJob {
  if (typeof v !== "object" || v === null) return false;
  const obj = v as Record<string, unknown>;
  return (
    typeof obj["title"] === "string" &&
    typeof obj["location"] === "string" &&
    typeof obj["snippet"] === "string" &&
    typeof obj["salary"] === "string" &&
    typeof obj["source"] === "string" &&
    typeof obj["type"] === "string" &&
    typeof obj["link"] === "string" &&
    typeof obj["company"] === "string" &&
    typeof obj["updated"] === "string" &&
    typeof obj["id"] === "string"
  );
}

function isJoobleResponse(v: unknown): v is JoobleResponse {
  if (typeof v !== "object" || v === null) return false;
  const obj = v as Record<string, unknown>;
  return (
    typeof obj["totalCount"] === "number" && Array.isArray(obj["jobs"])
  );
}

// Pure mapping function - exported for unit testing without network.
export function mapJoobleJobToRawJob(job: JoobleJob): RawJob {
  return {
    title: job.title,
    company: job.company || "",
    location: job.location,
    country: "",
    url: job.link,
    applyUrl: job.link,
    description: job.snippet,
    employmentType: job.type || "",
    source: "jooble",
    postedAt: job.updated || "",
    salaryMin: null,
    salaryMax: null,
    currency: "",
    lang: "",
  };
}

async function fetch(query: JobQuery): Promise<RawJob[]> {
  const key = process.env["HUNTGTM_JOOBLE_KEY"];
  if (!key) {
    console.warn("[jooble] HUNTGTM_JOOBLE_KEY not set - skipping");
    return [];
  }

  const url = `https://jooble.org/api/${key}`;
  const body = {
    keywords: query.roles.join(" ") || "",
    location: query.locations[0] ?? "",
  };

  let raw: unknown;
  try {
    const res = await globalThis.fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      console.error(`[jooble] HTTP ${res.status} ${res.statusText}`);
      return [];
    }
    raw = await res.json();
  } catch (err) {
    console.error("[jooble] network error:", err);
    return [];
  }

  if (!isJoobleResponse(raw)) {
    console.error("[jooble] unexpected response shape");
    return [];
  }

  const jobs: RawJob[] = [];
  for (const item of raw.jobs) {
    if (!isJoobleJob(item)) {
      console.warn("[jooble] skipping malformed item:", item);
      continue;
    }
    try {
      jobs.push(mapJoobleJobToRawJob(item));
    } catch (err) {
      console.warn("[jooble] mapping error:", err);
    }
  }

  return jobs;
}

export const joobleSource: JobSource = {
  id: "jooble",
  label: "Jooble",
  fetch,
};
