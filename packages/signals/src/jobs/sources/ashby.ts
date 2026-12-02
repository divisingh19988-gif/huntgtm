import type { JobSource, JobQuery, RawJob } from "../types.ts";

// Shape of one job entry from the Ashby posting API.
interface AshbyJob {
  title?: unknown;
  location?: unknown;
  employmentType?: unknown;
  jobUrl?: unknown;
  applyUrl?: unknown;
  descriptionPlain?: unknown;
  descriptionHtml?: unknown;
  publishedAt?: unknown;
  compensation?: {
    compensationTierSummary?: unknown;
  };
}

// Shape of the Ashby board API response.
interface AshbyBoardResponse {
  jobs?: unknown;
  organizationName?: unknown;
}

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

function isAshbyJob(v: unknown): v is AshbyJob {
  return typeof v === "object" && v !== null;
}

function isAshbyBoardResponse(v: unknown): v is AshbyBoardResponse {
  return typeof v === "object" && v !== null;
}

// Map a single Ashby job object to a RawJob. Exported for unit testing.
export function mapAshbyJobToRawJob(
  job: AshbyJob,
  boardName: string,
  organizationName: string
): RawJob {
  const title = str(job.title);
  const company = organizationName || boardName;
  const location = str(job.location);
  const employmentType = str(job.employmentType);
  const url = str(job.jobUrl);
  const applyUrl = str(job.applyUrl) || url;
  const description = str(job.descriptionPlain) || str(job.descriptionHtml) || "";
  const postedAt = str(job.publishedAt);

  // Salary: leave null unless we can reliably parse numerics from the summary string.
  // The compensation field is usually a human-readable summary; we do not attempt
  // heuristic parsing - default to null per spec.
  const salaryMin: number | null = null;
  const salaryMax: number | null = null;

  // Currency: default to "" unless the compensation summary clearly mentions EUR.
  let currency = "";
  const tierSummary = str(
    job.compensation?.compensationTierSummary
  ).toLowerCase();
  if (tierSummary.includes("eur") || tierSummary.includes("€")) {
    currency = "EUR";
  }

  return {
    title,
    company,
    location,
    country: "",
    url,
    applyUrl,
    description,
    employmentType,
    source: "ashby",
    postedAt,
    salaryMin,
    salaryMax,
    currency,
    lang: "",
  };
}

async function fetchBoard(boardName: string): Promise<RawJob[]> {
  const endpoint = `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(
    boardName
  )}?includeCompensation=true`;

  let raw: unknown;
  try {
    const res = await fetch(endpoint, {
      headers: { Accept: "application/json" },
    });
    if (!res.ok) {
      console.error(
        `[ashby] board "${boardName}" returned HTTP ${res.status}`
      );
      return [];
    }
    raw = await res.json();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[ashby] network error for board "${boardName}": ${msg}`);
    return [];
  }

  if (!isAshbyBoardResponse(raw)) {
    console.error(`[ashby] unexpected response shape for board "${boardName}"`);
    return [];
  }

  const organizationName = str(raw.organizationName);
  const jobsRaw = raw.jobs;

  if (!Array.isArray(jobsRaw)) {
    console.error(`[ashby] "jobs" is not an array for board "${boardName}"`);
    return [];
  }

  const results: RawJob[] = [];
  for (const item of jobsRaw) {
    if (!isAshbyJob(item)) continue;
    try {
      results.push(mapAshbyJobToRawJob(item, boardName, organizationName));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`[ashby] failed to map job from board "${boardName}": ${msg}`);
    }
  }
  return results;
}

export const ashbySource: JobSource = {
  id: "ashby",
  label: "Ashby",
  async fetch(_query: JobQuery): Promise<RawJob[]> {
    const env = process.env["HUNTGTM_ASHBY_BOARDS"] ?? "";
    if (!env.trim()) {
      console.warn("[ashby] HUNTGTM_ASHBY_BOARDS is not set - returning []");
      return [];
    }

    const boards = env
      .split(",")
      .map((b) => b.trim())
      .filter(Boolean);

    const settled = await Promise.allSettled(boards.map(fetchBoard));

    const out: RawJob[] = [];
    for (const result of settled) {
      if (result.status === "fulfilled") {
        out.push(...result.value);
      } else {
        const msg =
          result.reason instanceof Error
            ? result.reason.message
            : String(result.reason);
        console.error(`[ashby] board fetch rejected: ${msg}`);
      }
    }
    return out;
  },
};
