import { type JobSource, type JobQuery, type RawJob } from "../types.ts";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Extract the text content of the first occurrence of <tagName>...</tagName>
 *  inside `block`. Handles optional CDATA wrappers.
 *  Returns "" when the tag is absent or empty.
 */
function extractTag(block: string, tagName: string): string {
  const re = new RegExp(`<${tagName}[^>]*>(?:<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>|([\\s\\S]*?))<\\/${tagName}>`, "i");
  const m = re.exec(block);
  if (!m) return "";
  // group 1 is CDATA content, group 2 is plain text
  return (m[1] ?? m[2] ?? "").trim();
}

/** Split the full XML body into individual <position>...</position> blocks. */
function splitPositions(xml: string): string[] {
  const blocks: string[] = [];
  const re = /<position>([\s\S]*?)<\/position>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    blocks.push(m[1] ?? "");
  }
  return blocks;
}

/** Extract the first <value>...</value> inside a <jobDescriptions> block. */
function extractFirstDescription(block: string): string {
  const descRe = /<jobDescriptions>([\s\S]*?)<\/jobDescriptions>/i;
  const outer = descRe.exec(block);
  if (!outer) return "";
  return extractTag(outer[1] ?? "", "value");
}

// ---------------------------------------------------------------------------
// Mapping - exported so the unit test can call it directly without network
// ---------------------------------------------------------------------------

export function mapPersonioPositionToRawJob(
  block: string,
  companySlug: string
): RawJob {
  const id = extractTag(block, "id");
  const name = extractTag(block, "name");
  const office = extractTag(block, "office");
  const employmentType = extractTag(block, "employmentType");
  const description = extractFirstDescription(block);

  const url = `https://${companySlug}.jobs.personio.de/job/${id}`;

  return {
    title: name,
    company: companySlug,
    location: office,
    country: "",
    url,
    applyUrl: url,
    description,
    employmentType,
    source: "personio",
    postedAt: "",
    salaryMin: null,
    salaryMax: null,
    currency: "",
    lang: "",
  };
}

// ---------------------------------------------------------------------------
// Fetch
// ---------------------------------------------------------------------------

async function fetchCompany(
  companySlug: string,
  _query: JobQuery
): Promise<RawJob[]> {
  const endpoint = `https://${companySlug}.jobs.personio.de/xml?language=en`;
  let xml: string;
  try {
    const res = await fetch(endpoint, {
      headers: { Accept: "application/xml, text/xml, */*" },
    });
    if (!res.ok) {
      console.error(
        `[personio] HTTP ${res.status} for company "${companySlug}"`
      );
      return [];
    }
    xml = await res.text();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[personio] network error for company "${companySlug}": ${msg}`);
    return [];
  }

  const blocks = splitPositions(xml);
  return blocks.map((b) => mapPersonioPositionToRawJob(b, companySlug));
}

// ---------------------------------------------------------------------------
// JobSource export
// ---------------------------------------------------------------------------

export const personioSource: JobSource = {
  id: "personio",
  label: "Personio",

  async fetch(query: JobQuery): Promise<RawJob[]> {
    const raw = process.env.HUNTGTM_PERSONIO_COMPANIES ?? "";
    if (!raw.trim()) {
      console.warn("[personio] HUNTGTM_PERSONIO_COMPANIES is not set - skipping");
      return [];
    }

    const slugs = raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    const results = await Promise.all(
      slugs.map((slug) => fetchCompany(slug, query))
    );

    return results.flat();
  },
};
