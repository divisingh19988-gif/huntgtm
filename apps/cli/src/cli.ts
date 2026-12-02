#!/usr/bin/env node
import { existsSync, readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import {
  createWorkspace,
  HuntError,
  importPeopleCsv,
  listWorkspaces,
  openWorkspace,
  readWorkspaceConfig,
  type Workspace,
} from "@huntgtm/core";
import {
  fetchAllSources,
  fetchFundingFeeds,
  fetchRedditSignals,
  fundingSignals,
  hiringSignals,
  storeSignals,
  type FeedItem,
  type RawJob,
  type SignalDraft,
} from "@huntgtm/signals";
import { approveMessage, buildQueue, editMessage, listQueue, resolveMessageId, skipMessage } from "@huntgtm/outreach";
import { claudeCli, type Llm } from "@huntgtm/writer";

/** Everything the CLI touches outside the workspace, injectable for tests. */
export type Deps = {
  out: (line: string) => void;
  err: (line: string) => void;
  home?: string;
  fetchJobs?: (roles: string[], locations: string[]) => Promise<RawJob[]>;
  fetchFunding?: () => Promise<FeedItem[]>;
  fetchReddit?: (ws: Workspace) => Promise<SignalDraft[]>;
  /** Model for drafts. Default: local claude -p. null: template only. */
  llm?: Llm | null;
  now?: Date;
};

const HELP = `huntgtm: signal-led GTM engine

Usage:
  huntgtm init <workspace> --from <workspace.yml>
  huntgtm list
  huntgtm signals run <workspace> [--only hiring,funding,reddit]
  huntgtm signals list <workspace> [--type hiring] [--limit 20]
  huntgtm import <workspace> <file.csv> --source "<list name>" [--signal 0.4]
  huntgtm queue build <workspace> [--limit 10] [--tier warm] [--no-llm]
  huntgtm queue list <workspace>
  huntgtm queue approve <workspace> <id>
  huntgtm queue edit <workspace> <id> --body-file <file> [--subject "..."]
  huntgtm queue skip <workspace> <id> [--reason "..."]
  huntgtm status <workspace>

Workspaces live in ~/.huntgtm (or $HUNTGTM_HOME). Nothing here sends messages.`;

export async function main(argv: string[], deps: Deps): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      from: { type: "string" },
      only: { type: "string" },
      type: { type: "string" },
      limit: { type: "string" },
      source: { type: "string" },
      signal: { type: "string" },
      help: { type: "boolean", short: "h" },
      tier: { type: "string" },
      "no-llm": { type: "boolean" },
      "body-file": { type: "string" },
      subject: { type: "string" },
      reason: { type: "string" },
    },
  });
  const [cmd, sub, ...rest] = positionals;
  const { out, err } = deps;

  try {
    if (!cmd || values.help) {
      out(HELP);
      return cmd ? 0 : 1;
    }

    if (cmd === "init") {
      const slug = sub;
      if (!slug || !values.from) throw usage("init <workspace> --from <workspace.yml>");
      if (!existsSync(values.from)) throw usage(`file not found: ${values.from}`);
      const ws = createWorkspace(slug, readWorkspaceConfig(values.from), deps.home);
      out(`created workspace "${slug}" at ${ws.dir}`);
      return 0;
    }

    if (cmd === "list") {
      const all = listWorkspaces(deps.home);
      out(all.length ? all.join("\n") : "no workspaces yet: huntgtm init <name> --from <workspace.yml>");
      return 0;
    }

    if (cmd === "signals" && sub === "run") {
      const ws = open(rest[0], deps);
      const only = new Set((values.only ?? "hiring,funding,reddit").split(",").map((s) => s.trim()));
      const cfg = ws.config;
      const drafts: SignalDraft[] = [];

      if (only.has("hiring")) {
        if (!cfg.signals.hiringRoles.length) err("hiring: skipped, set signals.hiringRoles in workspace.yml");
        else {
          const jobs = await (deps.fetchJobs ?? ((roles, locations) => fetchAllSources({ roles, locations, remote: true })))(
            cfg.signals.hiringRoles,
            cfg.markets.cities,
          );
          const sigs = hiringSignals(jobs, {
            rolePhrases: cfg.signals.hiringRoles,
            countries: cfg.markets.countries,
            excludeKeywords: cfg.exclusions.keywords,
            maxAgeDays: cfg.signals.maxAgeDays,
            now: deps.now,
          });
          out(`hiring: ${jobs.length} postings -> ${sigs.length} signals`);
          drafts.push(...sigs);
        }
      }
      if (only.has("funding")) {
        const items = await (deps.fetchFunding ?? (() => fetchFundingFeeds()))();
        const sigs = fundingSignals(items, { now: deps.now }).filter(
          (s) => !cfg.markets.countries.length || !s.account?.country || cfg.markets.countries.includes(s.account.country),
        );
        out(`funding: ${items.length} articles -> ${sigs.length} signals`);
        drafts.push(...sigs);
      }
      if (only.has("reddit")) {
        if (!cfg.signals.redditPhrases.length) err("reddit: skipped, set signals.redditPhrases in workspace.yml");
        else {
          const sigs = await (deps.fetchReddit ??
            ((w: Workspace) =>
              fetchRedditSignals({
                phrases: w.config.signals.redditPhrases,
                competitors: w.config.signals.competitors,
                subreddits: w.config.signals.subreddits,
              })))(ws);
          out(`reddit: ${sigs.length} signals`);
          drafts.push(...sigs);
        }
      }
      const r = storeSignals(ws.db, drafts);
      out(`stored ${r.inserted} new, ${r.duplicate} already known, ${r.suppressed.length} on do-not-contact`);
      return 0;
    }

    if (cmd === "signals" && sub === "list") {
      const ws = open(rest[0], deps);
      const limit = Math.max(1, Math.min(500, Number(values.limit ?? 20) || 20));
      const rows = (values.type
        ? ws.db.prepare("SELECT s.type, s.strength, s.summary, s.evidence_url, s.observed_at FROM signals s WHERE s.type = ? ORDER BY s.strength DESC, s.observed_at DESC LIMIT ?").all(values.type, limit)
        : ws.db.prepare("SELECT s.type, s.strength, s.summary, s.evidence_url, s.observed_at FROM signals s ORDER BY s.strength DESC, s.observed_at DESC LIMIT ?").all(limit)) as {
        type: string; strength: number; summary: string; evidence_url: string; observed_at: string;
      }[];
      if (!rows.length) out("no signals yet: huntgtm signals run " + ws.slug);
      for (const r of rows) out(`${r.strength.toFixed(2)}  ${r.type.padEnd(9)} ${r.observed_at.slice(0, 10)}  ${r.summary}\n      ${r.evidence_url}`);
      return 0;
    }

    if (cmd === "import") {
      const ws = open(sub, deps);
      const file = rest[0];
      if (!file || !values.source) throw usage('import <workspace> <file.csv> --source "<list name>"');
      if (!existsSync(file)) throw usage(`file not found: ${file}`);
      const strength = values.signal != null ? Number(values.signal) : undefined;
      if (strength != null && !(strength >= 0 && strength <= 1)) throw usage("--signal must be between 0 and 1");
      const r = importPeopleCsv(ws.db, readFileSync(file, "utf8"), { source: values.source, signalStrength: strength, now: deps.now });
      out(`${r.rows} rows: ${r.createdPeople} new people, ${r.updatedPeople} updated, ${r.createdAccounts} new companies, ${r.skipped.length} skipped`);
      for (const s of r.skipped.slice(0, 20)) out(`  row ${s.row}: ${s.reason}`);
      if (r.skipped.length > 20) out(`  ... and ${r.skipped.length - 20} more`);
      return 0;
    }

    if (cmd === "queue") {
      const ws = open(rest[0], deps);
      if (sub === "build") {
        const tier = (values.tier ?? "warm") as "hot" | "warm" | "watching";
        if (!["hot", "warm", "watching"].includes(tier)) throw usage("--tier must be hot, warm or watching");
        const llm = values["no-llm"] ? null : deps.llm === undefined ? claudeCli() : deps.llm;
        const r = await buildQueue(ws.db, ws.config, { llm, limit: Number(values.limit ?? 10) || 10, minTier: tier, now: deps.now });
        out(`considered ${r.considered} people with a company signal, queued ${r.queued.length}`);
        for (const q of r.queued) out(`  + ${q.messageId.slice(0, 8)}  ${q.tier.padEnd(5)} ${String(q.score).padStart(3)}  ${q.person}, ${q.company}  (${q.writer})`);
        const counts = new Map<string, number>();
        for (const s of r.skipped) counts.set(s.reason.replace(/ \(\d+\)$/, ""), (counts.get(s.reason.replace(/ \(\d+\)$/, "")) ?? 0) + 1);
        for (const [reason, n] of counts) out(`  - skipped ${n}: ${reason}`);
        return 0;
      }
      if (sub === "list") {
        const items = listQueue(ws.db);
        if (!items.length) out("queue is empty: huntgtm queue build " + ws.slug);
        for (const i of items) {
          out(`\n[${i.id.slice(0, 8)}] ${i.tier ?? "?"} ${i.score ?? "?"}  ${i.person}${i.title ? `, ${i.title}` : ""} at ${i.company}  <${i.email ?? "no email"}>`);
          out(`  why now: ${i.whyNow}`);
          for (const r of i.reasons.slice(0, 3)) out(`  - ${r}`);
          if (i.subject) out(`  subject: ${i.subject}`);
          out(i.body.split("\n").map((l) => `  | ${l}`).join("\n"));
          if (i.issues.length) out(`  ! ${i.issues.map((x) => `${x.rule}: ${x.detail}`).join("; ")}`);
        }
        return 0;
      }
      const target = rest[1];
      if (!target) throw usage(`queue ${sub ?? "<action>"} <workspace> <id>`);
      const id = resolveMessageId(ws.db, target);
      if (sub === "approve") {
        approveMessage(ws.db, id, undefined, deps.now);
        out(`approved ${id.slice(0, 8)}. It will only be sent once sending is set up for this workspace.`);
        return 0;
      }
      if (sub === "edit") {
        if (!values["body-file"] || !existsSync(values["body-file"])) throw usage("queue edit <workspace> <id> --body-file <file>");
        const r = editMessage(ws.db, id, { body: readFileSync(values["body-file"], "utf8").trim(), subject: values.subject });
        out(r.issues.length ? `saved, but fix before approving: ${r.issues.map((i) => i.detail).join("; ")}` : `saved ${id.slice(0, 8)}, ready to approve`);
        return 0;
      }
      if (sub === "skip") {
        skipMessage(ws.db, id, values.reason ?? "skipped");
        out(`skipped ${id.slice(0, 8)}`);
        return 0;
      }
      throw usage(`unknown queue action: ${sub}`);
    }

    if (cmd === "status") {
      const ws = open(sub, deps);
      const n = (sql: string) => (ws.db.prepare(sql).get() as { n: number }).n;
      out(`workspace ${ws.slug}: ${ws.config.name}`);
      out(`  accounts ${n("SELECT count(*) AS n FROM accounts")}, people ${n("SELECT count(*) AS n FROM people")}, signals ${n("SELECT count(*) AS n FROM signals")}`);
      const byType = ws.db.prepare("SELECT type, count(*) AS n FROM signals GROUP BY type ORDER BY n DESC, type").all() as { type: string; n: number }[];
      if (byType.length) out(`  by type: ${byType.map((t) => `${t.type} ${t.n}`).join(", ")}`);
      out(`  do-not-contact entries ${n("SELECT count(*) AS n FROM suppressions")}`);
      out(`  messages: ${n("SELECT count(*) AS n FROM messages WHERE status = 'draft'")} drafts, ${n("SELECT count(*) AS n FROM messages WHERE status = 'sent'")} sent`);
      return 0;
    }

    throw usage(`unknown command: ${[cmd, sub].filter(Boolean).join(" ")}`);
  } catch (e) {
    if (e instanceof HuntError) {
      err(`error: ${e.message}`);
      return 2;
    }
    throw e;
  }
}

const usage = (msg: string) => new HuntError(400, "usage", `${msg}\n\n${HELP}`);

function open(slug: string | undefined, deps: Deps): Workspace {
  if (!slug) throw usage("missing workspace name");
  return openWorkspace(slug, deps.home);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2), { out: (l) => console.log(l), err: (l) => console.error(l) }).then(
    (code) => process.exit(code),
    (e) => {
      console.error(e);
      process.exit(1);
    },
  );
}
