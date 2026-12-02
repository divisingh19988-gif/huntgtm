import { type RawJob } from "./types.ts";

// The user's feed preferences. These drive the four fixes for the problems the
// old dashboard had: role variety, no internships/working-student, no
// mandatory-German roles, and a fresh daily set (freshness is handled upstream
// via seen_jobs; this module handles the other three plus role/location match).
export type FeedPrefs = {
  roles: string[];
  locations: string[];
  remote: boolean;
  excludeInternships: boolean;
  requireNoGerman: boolean;
};

// Multilingual internship / working-student detection. Word-boundaried "intern"
// so "international" and "internal" do not false-positive.
const INTERN_RE =
  /(werkstudent|praktikum|praktikant|working student|\bintern\b|internship|trainee|duales studium|dual study|apprentic)/i;

// Structured employment-type values (lowercased) that mean internship-like.
const INTERN_TYPES = new Set([
  "intern", "internship", "trainee", "working student", "werkstudent", "praktikum",
]);

// Precise "German is required" phrasings. Deliberately narrow so a passing
// mention like "German market" does not trigger it; only real language demands.
const GERMAN_REQ_RE =
  /(fließend(?:es)? deutsch|verhandlungssicher(?:es)? deutsch|deutsch(?:kenntnisse)? \(?c[12]\)?|german \(?c[12]\)?|fluent (?:in )?german|native german|muttersprache deutsch|sehr gute deutschkenntnisse)/i;

// Max postings kept per identical title, so the feed cannot collapse into one
// role repeated (the "everything was founder associate" problem).
const MAX_PER_TITLE = 3;

function isIntern(job: RawJob): boolean {
  if (INTERN_TYPES.has(job.employmentType.toLowerCase().trim())) return true;
  return INTERN_RE.test(job.title);
}

function requiresGerman(job: RawJob): boolean {
  return GERMAN_REQ_RE.test(job.description) || GERMAN_REQ_RE.test(job.title);
}

function matchesRoles(job: RawJob, roles: string[]): boolean {
  if (roles.length === 0) return true;
  const hay = `${job.title} ${job.description}`.toLowerCase();
  return roles.some((r) => hay.includes(r.toLowerCase().trim()));
}

function matchesLocation(job: RawJob, locations: string[], remote: boolean): boolean {
  if (locations.length === 0) return true;
  const hay = `${job.location} ${job.country}`.toLowerCase();
  if (remote && /remote/.test(hay)) return true;
  return locations.some((l) => hay.includes(l.toLowerCase().trim()));
}

export function filterJobs(jobs: RawJob[], prefs: FeedPrefs): RawJob[] {
  const perTitle = new Map<string, number>();
  const out: RawJob[] = [];
  for (const job of jobs) {
    if (prefs.excludeInternships && isIntern(job)) continue;
    if (prefs.requireNoGerman && requiresGerman(job)) continue;
    if (!matchesRoles(job, prefs.roles)) continue;
    if (!matchesLocation(job, prefs.locations, prefs.remote)) continue;

    const key = job.title.toLowerCase().replace(/\s+/g, " ").trim();
    const seen = perTitle.get(key) ?? 0;
    if (seen >= MAX_PER_TITLE) continue; // variety cap
    perTitle.set(key, seen + 1);
    out.push(job);
  }
  return out;
}
