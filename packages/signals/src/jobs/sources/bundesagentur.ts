import type { JobSource, JobQuery, RawJob } from "../types.ts";

// Shape of a single job listing from the Bundesagentur fuer Arbeit API.
interface BundesagenturArbeitsort {
  ort: string;
  land: string;
  plz?: string;
}

interface BundesagenturStellenangebot {
  titel: string;
  arbeitgeber: string;
  arbeitsort: BundesagenturArbeitsort;
  refnr: string;
  beruf: string;
  aktuelleVeroeffentlichungsdatum: string;
  eintrittsdatum: string;
}

// Response envelope from the Bundesagentur Jobboerse API.
interface BundesagenturResponse {
  stellenangebote: BundesagenturStellenangebot[];
}

function isArbeitsort(v: unknown): v is BundesagenturArbeitsort {
  if (typeof v !== "object" || v === null) return false;
  const obj = v as Record<string, unknown>;
  return (
    typeof obj["ort"] === "string" &&
    typeof obj["land"] === "string"
  );
}

function isStellenangebot(v: unknown): v is BundesagenturStellenangebot {
  if (typeof v !== "object" || v === null) return false;
  const obj = v as Record<string, unknown>;
  return (
    typeof obj["titel"] === "string" &&
    typeof obj["arbeitgeber"] === "string" &&
    isArbeitsort(obj["arbeitsort"]) &&
    typeof obj["refnr"] === "string" &&
    typeof obj["beruf"] === "string" &&
    typeof obj["aktuelleVeroeffentlichungsdatum"] === "string" &&
    typeof obj["eintrittsdatum"] === "string"
  );
}

function isBundesagenturResponse(v: unknown): v is BundesagenturResponse {
  if (typeof v !== "object" || v === null) return false;
  const obj = v as Record<string, unknown>;
  return Array.isArray(obj["stellenangebote"]);
}

// Pure mapping function - exported for unit testing without network.
export function mapStellenangebotToRawJob(
  item: BundesagenturStellenangebot
): RawJob {
  const detailUrl = `https://www.arbeitsagentur.de/jobsuche/jobdetail/${item.refnr}`;
  return {
    title: item.titel,
    company: item.arbeitgeber,
    location: item.arbeitsort.ort,
    country: item.arbeitsort.land || "DE",
    url: detailUrl,
    applyUrl: detailUrl,
    description: "",
    employmentType: "",
    source: "bundesagentur",
    postedAt: item.aktuelleVeroeffentlichungsdatum || "",
    salaryMin: null,
    salaryMax: null,
    currency: "",
    lang: "de",
  };
}

async function fetch(query: JobQuery): Promise<RawJob[]> {
  const BASE_URL =
    "https://rest.arbeitsagentur.de/jobboerse/jobsuche-service/pc/v4/jobs";
  const API_KEY = "jobboerse-jobsuche";

  const params = new URLSearchParams({ size: "50" });

  const role = query.roles[0];
  if (role) {
    params.set("was", role);
  }

  const location = query.locations[0];
  if (location) {
    params.set("wo", location);
  }

  const url = `${BASE_URL}?${params.toString()}`;

  let raw: unknown;
  try {
    const res = await globalThis.fetch(url, {
      headers: {
        "X-API-Key": API_KEY,
        Accept: "application/json",
      },
    });
    if (!res.ok) {
      console.error(
        `[bundesagentur] HTTP ${res.status} ${res.statusText}`
      );
      return [];
    }
    raw = await res.json();
  } catch (err) {
    console.error("[bundesagentur] network error:", err);
    return [];
  }

  if (!isBundesagenturResponse(raw)) {
    console.error("[bundesagentur] unexpected response shape");
    return [];
  }

  const jobs: RawJob[] = [];
  for (const item of raw.stellenangebote) {
    if (!isStellenangebot(item)) {
      console.warn("[bundesagentur] skipping malformed item:", item);
      continue;
    }
    try {
      jobs.push(mapStellenangebotToRawJob(item));
    } catch (err) {
      console.warn("[bundesagentur] mapping error:", err);
    }
  }

  return jobs;
}

export const bundesagenturSource: JobSource = {
  id: "bundesagentur",
  label: "Bundesagentur fuer Arbeit",
  fetch,
};
