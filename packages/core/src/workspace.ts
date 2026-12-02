import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parse, stringify } from "yaml";
import { z } from "zod";
import { openDb, type Db } from "./db.ts";
import { HuntError } from "./errors.ts";

/**
 * A workspace is one market you sell into: your own job hunt, or one employer.
 * Each lives in its own folder under HUNTGTM_HOME (default ~/.huntgtm), outside
 * the code repo, so customer data is never committed and never mixes.
 */
export const WorkspaceConfigSchema = z.object({
  name: z.string().min(1),
  offer: z.string().min(1).describe("What you sell, in one or two sentences"),
  personas: z
    .array(
      z.object({
        name: z.string(),
        titles: z.array(z.string()).min(1),
        seniority: z.array(z.string()).default([]),
      }),
    )
    .min(1),
  markets: z
    .object({
      countries: z.array(z.string().length(2)).default([]),
      cities: z.array(z.string()).default([]),
      headcount: z.tuple([z.number().int(), z.number().int()]).optional(),
      industries: z.array(z.string()).default([]),
    })
    .default({ countries: [], cities: [], industries: [] }),
  exclusions: z
    .object({
      companies: z.array(z.string()).default([]),
      domains: z.array(z.string()).default([]),
      keywords: z.array(z.string()).default([]),
    })
    .default({ companies: [], domains: [], keywords: [] }),
  languages: z.array(z.enum(["en", "de"])).default(["en"]),
  timezone: z.string().default("Europe/Berlin"),
  packs: z.array(z.string()).default([]),
  bookingLink: z.string().url().optional(),
  sender: z
    .object({ name: z.string(), signature: z.string().default("") })
    .optional(),
  signals: z
    .object({
      /** Job titles whose postings count as a hiring signal, e.g. ["gtm engineer", "head of growth"]. */
      hiringRoles: z.array(z.string()).default([]),
      competitors: z.array(z.string()).default([]),
      redditPhrases: z.array(z.string()).default([]),
      subreddits: z.array(z.string()).default([]),
      maxAgeDays: z.number().int().positive().default(30),
    })
    .default({ hiringRoles: [], competitors: [], redditPhrases: [], subreddits: [], maxAgeDays: 30 }),
  careerOps: z
    .object({ enabled: z.boolean().default(false), dir: z.string().optional() })
    .default({ enabled: false }),
});
export type WorkspaceConfig = z.infer<typeof WorkspaceConfigSchema>;

const SLUG = /^[a-z0-9][a-z0-9-]{0,39}$/;

export const huntHome = () => process.env.HUNTGTM_HOME ?? join(homedir(), ".huntgtm");

function dirFor(slug: string, home: string) {
  if (!SLUG.test(slug)) {
    throw new HuntError(400, "bad_slug", "workspace slug must be lowercase letters, digits, dashes (max 40)");
  }
  return join(home, "workspaces", slug);
}

/** Read and validate a workspace.yml (or any YAML config file) from disk. */
export function readWorkspaceConfig(path: string): WorkspaceConfig {
  return WorkspaceConfigSchema.parse(parse(readFileSync(path, "utf8")));
}

export type Workspace = { slug: string; dir: string; config: WorkspaceConfig; db: Db };

export function createWorkspace(slug: string, config: unknown, home = huntHome()): Workspace {
  const dir = dirFor(slug, home);
  if (existsSync(join(dir, "workspace.yml"))) {
    throw new HuntError(409, "workspace_exists", `workspace ${slug} already exists`);
  }
  const parsed = WorkspaceConfigSchema.parse(config);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(join(dir, "workspace.yml"), stringify(parsed), { mode: 0o600 });
  const db = openDb(join(dir, "huntgtm.db"));
  seedSuppressions(db, parsed);
  return { slug, dir, config: parsed, db };
}

export function openWorkspace(slug: string, home = huntHome()): Workspace {
  const dir = dirFor(slug, home);
  const file = join(dir, "workspace.yml");
  if (!existsSync(file)) throw new HuntError(404, "workspace_not_found", `workspace ${slug} not found`);
  const config = WorkspaceConfigSchema.parse(parse(readFileSync(file, "utf8")));
  const db = openDb(join(dir, "huntgtm.db"));
  seedSuppressions(db, config);
  return { slug, dir, config, db };
}

export function listWorkspaces(home = huntHome()): string[] {
  const root = join(home, "workspaces");
  if (!existsSync(root)) return [];
  return readdirSync(root)
    .filter((d) => SLUG.test(d) && existsSync(join(root, d, "workspace.yml")))
    .sort();
}

/** Config exclusions become suppression rows so every send path checks one table. */
function seedSuppressions(db: Db, config: WorkspaceConfig) {
  const ins = db.prepare(
    "INSERT OR IGNORE INTO suppressions (kind, value, reason) VALUES (?, ?, 'workspace.yml exclusion')",
  );
  for (const c of config.exclusions.companies) ins.run("company", c.trim().toLowerCase());
  for (const d of config.exclusions.domains) ins.run("domain", d.trim().toLowerCase());
}
