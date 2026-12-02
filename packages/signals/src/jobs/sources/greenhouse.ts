import { type JobSource, type JobQuery, type RawJob } from "../types.ts";

// Shape of a single job returned by the Greenhouse Boards API.
interface GreenhouseLocation {
  name: string;
}

interface GreenhouseJob {
  title: unknown;
  location: unknown;
  absolute_url: unknown;
  content: unknown;
  updated_at: unknown;
}

interface GreenhouseResponse {
  jobs: GreenhouseJob[];
}

function isGreenhouseLocation(v: unknown): v is GreenhouseLocation {
  return (
    typeof v === "object" &&
    v !== null &&
    "name" in v &&
    typeof (v as Record<string, unknown>).name === "string"
  );
}

function isGreenhouseJob(v: unknown): v is GreenhouseJob {
  return typeof v === "object" && v !== null;
}

function isGreenhouseResponse(v: unknown): v is GreenhouseResponse {
  return (
    typeof v === "object" &&
    v !== null &&
    "jobs" in v &&
    Array.isArray((v as Record<string, unknown>).jobs)
  );
}

/**
 * Maps a raw Greenhouse API job object and the board token to a RawJob.
 * Exported so tests can call it directly without network.
 */
export function mapGreenhouseJobToRawJob(
  job: GreenhouseJob,
  token: string
): RawJob {
  const title = typeof job.title === "string" ? job.title : "";
  const locationName = isGreenhouseLocation(job.location)
    ? job.location.name
    : "";
  const url = typeof job.absolute_url === "string" ? job.absolute_url : "";
  const description = typeof job.content === "string" ? job.content : "";
  const postedAt = typeof job.updated_at === "string" ? job.updated_at : "";

  return {
    title,
    company: token,
    location: locationName,
    country: "",
    url,
    applyUrl: url,
    description,
    employmentType: "",
    source: "greenhouse",
    postedAt,
    salaryMin: null,
    salaryMax: null,
    currency: "",
    lang: "",
  };
}

async function fetchToken(token: string): Promise<RawJob[]> {
  const endpoint = `https://boards-api.greenhouse.io/v1/boards/${token}/jobs?content=true`;
  let response: Response;
  try {
    response = await fetch(endpoint);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[greenhouse] network error for token "${token}": ${msg}`);
    return [];
  }

  if (!response.ok) {
    console.error(`[greenhouse] HTTP ${response.status} for token "${token}"`);
    return [];
  }

  let data: unknown;
  try {
    data = await response.json();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[greenhouse] JSON parse error for token "${token}": ${msg}`);
    return [];
  }

  if (!isGreenhouseResponse(data)) {
    console.error(`[greenhouse] unexpected response shape for token "${token}"`);
    return [];
  }

  const jobs: RawJob[] = [];
  for (const raw of data.jobs) {
    if (!isGreenhouseJob(raw)) continue;
    try {
      jobs.push(mapGreenhouseJobToRawJob(raw, token));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`[greenhouse] failed to map job for token "${token}": ${msg}`);
    }
  }
  return jobs;
}

// Named to avoid shadowing the global fetch used inside fetchToken.
async function fetchGreenhouse(_query: JobQuery): Promise<RawJob[]> {
  const raw = process.env.HUNTGTM_GREENHOUSE_TOKENS ?? "";
  if (!raw.trim()) return [];

  const tokens = raw
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);

  const results = await Promise.all(tokens.map(fetchToken));
  return results.flat();
}

export const greenhouseSource: JobSource = {
  id: "greenhouse",
  label: "Greenhouse",
  fetch: fetchGreenhouse,
};
