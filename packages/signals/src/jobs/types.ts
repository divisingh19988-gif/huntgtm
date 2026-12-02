import { z } from "zod";

// A raw job as returned by a source adapter, before dedup/normalize to a DB row.
// Every adapter maps its source shape onto this. Unknown fields are dropped.
export const RawJobSchema = z.object({
  title: z.string(),
  company: z.string(),
  location: z.string().default(""),
  country: z.string().default(""),
  url: z.string().default(""),
  applyUrl: z.string().default(""),
  description: z.string().default(""),
  employmentType: z.string().default(""),
  source: z.string(),
  postedAt: z.string().default(""), // ISO 8601 or ""
  salaryMin: z.number().nullable().default(null),
  salaryMax: z.number().nullable().default(null),
  currency: z.string().default(""),
  lang: z.string().default(""),
});
export type RawJob = z.infer<typeof RawJobSchema>;

// What the user is looking for, passed to every source.
export type JobQuery = {
  roles: string[];
  locations: string[];
  remote: boolean;
};

// One job source (an ATS board set, a gov API, an aggregator). One file each,
// registered in sources/index.ts. fetch never throws for expected failures;
// it returns [] and lets the registry log, so one dead source never fails a run.
export interface JobSource {
  id: string;
  label: string;
  fetch(query: JobQuery): Promise<RawJob[]>;
}
