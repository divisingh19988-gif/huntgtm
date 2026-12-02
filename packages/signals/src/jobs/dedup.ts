import { type RawJob } from "./types.ts";

// Stable dedup key from the identity triple. Each field is normalized
// (lowercased, collapsed whitespace, trimmed) BEFORE joining so a stray space
// inside one field cannot leak across the separator. Then FNV-1a hashed so the
// key is short and dependency-free (identical in node, edge, and tests).
export function jobHash(
  job: Pick<RawJob, "company" | "title" | "location">
): string {
  const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
  const key = `${norm(job.company)}|${norm(job.title)}|${norm(job.location)}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

// How rich a record is, so that across duplicate postings from several sources
// we keep the most complete one (has salary, longer description, has a type).
function richness(job: RawJob): number {
  let score = 0;
  if (job.salaryMin != null || job.salaryMax != null) score += 2;
  score += Math.min(job.description.length, 2000) / 1000;
  if (job.employmentType) score += 0.5;
  if (job.applyUrl) score += 0.25;
  return score;
}

// Collapse cross-source duplicates by jobHash, keeping the richest record.
export function dedupe(jobs: RawJob[]): RawJob[] {
  const best = new Map<string, RawJob>();
  for (const job of jobs) {
    const key = jobHash(job);
    const current = best.get(key);
    if (!current || richness(job) > richness(current)) best.set(key, job);
  }
  return [...best.values()];
}
