import { type JobSource, type JobQuery, type RawJob } from "../types.ts";
import { greenhouseSource } from "./greenhouse.ts";
import { ashbySource } from "./ashby.ts";
import { personioSource } from "./personio.ts";
import { recruiteeSource } from "./recruitee.ts";
import { smartrecruitersSource } from "./smartrecruiters.ts";
import { arbeitnowSource } from "./arbeitnow.ts";
import { adzunaSource } from "./adzuna.ts";
import { joobleSource } from "./jooble.ts";
import { bundesagenturSource } from "./bundesagentur.ts";

// All registered job sources. ATS first-party feeds, then Germany-volume APIs.
// Adapters that need env config return [] when unconfigured, so an incomplete
// deployment simply pulls from fewer sources rather than failing.
export const SOURCES: JobSource[] = [
  greenhouseSource,
  ashbySource,
  personioSource,
  recruiteeSource,
  smartrecruitersSource,
  arbeitnowSource,
  adzunaSource,
  joobleSource,
  bundesagenturSource,
];

const CONCURRENCY = 4;

// Fetch every source with bounded concurrency. Each source is wrapped in a
// try/catch so a single failing source is logged and skipped, never fatal.
export async function fetchAllSources(
  query: JobQuery,
  sources: JobSource[] = SOURCES
): Promise<RawJob[]> {
  const out: RawJob[] = [];
  const queue = [...sources];

  async function worker(): Promise<void> {
    for (;;) {
      const src = queue.shift();
      if (!src) return;
      try {
        const jobs = await src.fetch(query);
        out.push(...jobs);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        console.error(`[jobs] source "${src.id}" failed: ${msg}`);
      }
    }
  }

  const workers = Array.from(
    { length: Math.min(CONCURRENCY, sources.length) },
    () => worker()
  );
  await Promise.all(workers);
  return out;
}
