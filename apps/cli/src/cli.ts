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
  storeEngagers,
  type FeedItem,
  type RawJob,
  type SignalDraft,
} from "@huntgtm/signals";
import { buildDigest, formatDigest, processTaps, pushDrafts, checkSender, ingestBounces, variantReport, addEmailSender, addLinkedInSender, DEFAULT_LINKEDIN_SEQUENCE, ingestLinkedInReplies, linkedinTick, manualTasks, markManualDone, syncAcceptances, approveMessage, approveSequence, buildQueue, decideReply, draftDueFollowups, editMessage, ingestReplies, listQueue, listReplies, resolveMessageId, sendDue, skipMessage, type Decision } from "@huntgtm/outreach";
import { postSlack, TelegramBot, DryRunLinkedIn, DryRunTransport, GmailInbox, gmailFromEnv, unipileFromEnv, type EmailTransport, type InboundEmail, type LinkedInClient } from "@huntgtm/channels";
import { randomUUID } from "node:crypto";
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
  /** Real transports by provider, used only with --live. */
  liveTransports?: () => Record<string, EmailTransport>;
  /** Live inbox reader, used only with --live. */
  liveLinkedIn?: () => LinkedInClient | null;
  /** Chat clients (tests); default from HUNTGTM_TELEGRAM_* and HUNTGTM_SLACK_WEBHOOK_URL. */
  telegram?: { bot: Pick<TelegramBot, "send" | "taps" | "answer">; chatId: string } | null;
  slack?: ((text: string) => Promise<void>) | null;
  /** DNS resolver for sender checks (tests). */
  resolver?: import("@huntgtm/channels").Resolver;
  /** Random source for the LinkedIn scheduler (tests). */
  rng?: () => number;
  liveInbox?: () => { fetchSince(since: Date): Promise<InboundEmail[]> } | null;
  now?: Date;
};

const HELP = `huntgtm: signal-led GTM engine

Usage:
  huntgtm init <workspace> --from <workspace.yml>
  huntgtm list
  huntgtm signals run <workspace> [--only hiring,funding,reddit]
  huntgtm signals list <workspace> [--type hiring] [--limit 20]
  huntgtm signals engagers <workspace> <post-url> [--competitor "<name>"] --live
  huntgtm report variants <workspace> [--sequence "<name>"]
  huntgtm import <workspace> <file.csv> --source "<list name>" [--signal 0.4]
  huntgtm queue build <workspace> [--limit 10] [--tier warm] [--channel email|linkedin] [--no-llm]
  huntgtm queue list <workspace>
  huntgtm queue approve <workspace> <id>
  huntgtm queue edit <workspace> <id> --body-file <file> [--subject "..."]
  huntgtm queue skip <workspace> <id> [--reason "..."]
  huntgtm sender add <workspace> --email <address> --name "<from name>" [--provider gmail] [--daily 20] [--warmup]
  huntgtm sender add-linkedin <workspace> --name "<you>" [--account <unipile account id> | --manual] [--daily 15] [--warmup]
  huntgtm sender check <workspace>             DNS check (SPF, DKIM, DMARC, MX) for every email inbox
  huntgtm sender list <workspace>
  huntgtm linkedin tick <workspace> [--live]   one scheduler tick (run every few minutes); dry run unless --live
  huntgtm linkedin sync <workspace> [--live]   mark accepted connection requests
  huntgtm linkedin replies <workspace> --live  read LinkedIn messages into the reply inbox
  huntgtm linkedin tasks <workspace>           semi-manual: what to do by hand now
  huntgtm linkedin done <workspace> <id>       semi-manual: record that you did it
  huntgtm sequence list <workspace>
  huntgtm sequence approve <workspace> <name>
  huntgtm send run <workspace> [--live]      dry run unless --live
  huntgtm queue followups <workspace> [--no-llm]
  huntgtm replies fetch <workspace> (--from-file replies.json | --live) [--days 7]
  huntgtm replies list <workspace>
  huntgtm replies decide <workspace> <id> send|booking_link|snooze|meeting_booked|dismiss|opt_out [--body-file f] [--days 30]
  huntgtm notify push <workspace>              send new drafts to Telegram with Approve / Skip buttons
  huntgtm notify poll <workspace>              apply the buttons you tapped
  huntgtm notify digest <workspace>            daily digest to Slack and/or Telegram (printed if neither is set)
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
      email: { type: "string" },
      name: { type: "string" },
      provider: { type: "string" },
      daily: { type: "string" },
      warmup: { type: "boolean" },
      live: { type: "boolean" },
      "from-file": { type: "string" },
      channel: { type: "string" },
      account: { type: "string" },
      manual: { type: "boolean" },
      competitor: { type: "string" },
      sequence: { type: "string" },
      days: { type: "string" },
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

    if (cmd === "signals" && sub === "engagers") {
      const ws = open(rest[0], deps);
      const postUrl = rest[1];
      if (!postUrl) throw usage("signals engagers <workspace> <post-url> --live");
      if (!values.live) throw usage("signals engagers needs --live (it reads the post through Unipile)");
      const client = (deps.liveLinkedIn ?? (() => unipileFromEnv()))();
      if (!client) throw usage("--live needs Unipile credentials: see docs/CREDENTIALS.md");
      const r = storeEngagers(ws.db, await client.postEngagers(postUrl), { postUrl, competitor: values.competitor, now: deps.now });
      out(`${r.signals} engager signals, ${r.people} new people, ${r.noCompany} without a company in their headline, ${r.suppressed} on do-not-contact`);
      return 0;
    }

    if (cmd === "report" && sub === "variants") {
      const ws = open(rest[0], deps);
      const r = variantReport(ws.db, values.sequence ?? "default email");
      if (!r || !r.variants.length) {
        out("no A/B results yet: add variants to a sequence step and send");
        return 0;
      }
      for (const v of r.variants) out(`${v.variant}  contacted ${v.contacted}  replied ${v.replied} (${(v.replyRate * 100).toFixed(1)}%)  meetings ${v.meetings} (${(v.meetingRate * 100).toFixed(1)}%)`);
      if (r.comparison) out(`${r.comparison.verdict} (p = ${r.comparison.pValue.toFixed(3)})`);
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
        const ch = values.channel ?? "email";
        if (!["email", "linkedin"].includes(ch)) throw usage("--channel must be email or linkedin");
        const r = await buildQueue(ws.db, ws.config, {
          llm, limit: Number(values.limit ?? 10) || 10, minTier: tier, now: deps.now,
          ...(ch === "linkedin" ? { sequenceName: "default linkedin", steps: DEFAULT_LINKEDIN_SEQUENCE } : {}),
        });
        out(`considered ${r.considered} people with a company signal, queued ${r.queued.length}`);
        for (const q of r.queued) out(`  + ${q.messageId.slice(0, 8)}  ${q.tier.padEnd(5)} ${String(q.score).padStart(3)}  ${q.person}, ${q.company}  (${q.writer})`);
        const counts = new Map<string, number>();
        for (const s of r.skipped) counts.set(s.reason.replace(/ \(\d+\)$/, ""), (counts.get(s.reason.replace(/ \(\d+\)$/, "")) ?? 0) + 1);
        for (const [reason, n] of counts) out(`  - skipped ${n}: ${reason}`);
        return 0;
      }
      if (sub === "followups") {
        const llm = values["no-llm"] ? null : deps.llm === undefined ? claudeCli() : deps.llm;
        const n = await draftDueFollowups(ws.db, ws.config, { llm, now: deps.now });
        out(`${n} follow-up draft${n === 1 ? "" : "s"} added to the queue`);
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

    if (cmd === "sender") {
      const ws = open(rest[0], deps);
      if (sub === "add") {
        if (!values.email || !values.name) throw usage('sender add <workspace> --email <address> --name "<from name>"');
        const daily = Number(values.daily ?? 20);
        if (!(daily >= 1 && daily <= 200)) throw usage("--daily must be 1 to 200");
        addEmailSender(ws.db, {
          id: randomUUID(), label: values.name, address: values.email, provider: values.provider ?? "gmail",
          timezone: ws.config.timezone, dailyLimit: daily,
          warmupStartedOn: values.warmup ? (deps.now ?? new Date()).toISOString().slice(0, 10) : undefined,
        });
        out(`added inbox ${values.email} (${values.provider ?? "gmail"}, ${daily}/day${values.warmup ? ", warming up" : ""})`);
        return 0;
      }
      if (sub === "add-linkedin") {
        if (!values.name) throw usage('sender add-linkedin <workspace> --name "<you>" [--account <id>]');
        const live = !!values.account;
        if (live && values.manual) throw usage("use either --account or --manual");
        const provider = values.manual ? "manual" : live ? "unipile" : "dry";
        addLinkedInSender(ws.db, {
          id: randomUUID(), label: values.name, accountId: values.account ?? provider, provider,
          timezone: ws.config.timezone, dailyLimit: Number(values.daily ?? 15),
          warmupStartedOn: values.warmup || live ? (deps.now ?? new Date()).toISOString().slice(0, 10) : undefined,
        });
        out(`added LinkedIn sender ${values.name} (${provider === "dry" ? "dry run" : provider}, ${values.daily ?? 15}/day${values.warmup || live ? ", warming up" : ""})`);
        return 0;
      }
      if (sub === "check") {
        const ids = ws.db.prepare("SELECT id, address FROM senders WHERE channel = 'email'").all() as { id: string; address: string }[];
        if (!ids.length) out("no email inboxes to check");
        for (const { id, address } of ids) {
          const r = await checkSender(ws.db, id, { resolver: deps.resolver, now: deps.now });
          out(`${address}: ${r.ok ? "ok" : "NOT ready, inbox paused"}${r.skipped ? ` (${r.skipped})` : ""}`);
          if (!r.skipped) for (const [k, c] of Object.entries({ MX: r.mx, SPF: r.spf, DMARC: r.dmarc, DKIM: r.dkim })) out(`  ${c.ok ? "ok  " : "FAIL"} ${k}: ${c.detail}`);
        }
        return 0;
      }
      if (sub === "list") {
        const rows = ws.db.prepare("SELECT channel || ' ' || address AS address, provider, daily_limit, status, warmup_started_on, health, paused_reason, dns_ok FROM senders ORDER BY created_at").all() as Record<string, string | number | null>[];
        if (!rows.length) out(`no inboxes: huntgtm sender add ${ws.slug} --email you@example.com --name "You"`);
        for (const r of rows)
          out(`${r.address}  ${r.provider}  ${r.daily_limit}/day  ${r.status}${r.paused_reason ? ` (${r.paused_reason})` : ""}  health ${r.health}${r.dns_ok === 1 ? "  dns ok" : r.dns_ok === 0 ? "  dns FAIL" : ""}${r.warmup_started_on ? `  warm-up since ${r.warmup_started_on}` : ""}`);
        return 0;
      }
      throw usage(`unknown sender action: ${sub}`);
    }

    if (cmd === "sequence") {
      const ws = open(rest[0], deps);
      if (sub === "list") {
        const rows = ws.db.prepare("SELECT name, status, revision, approved_revision, steps FROM sequences ORDER BY created_at").all() as Record<string, string | number | null>[];
        if (!rows.length) out("no sequences yet: huntgtm queue build creates the default one");
        for (const r of rows) {
          const ok = r.approved_revision === r.revision && r.status !== "draft";
          out(`${r.name}  ${ok ? "approved" : "needs approval"}  steps: ${(JSON.parse(r.steps as string) as { kind: string; days?: number }[]).map((st) => (st.kind === "wait" ? `wait ${st.days}d` : st.kind)).join(" > ")}`);
        }
        return 0;
      }
      if (sub === "approve") {
        const name = rest[1];
        const row = name ? (ws.db.prepare("SELECT id FROM sequences WHERE name = ?").get(name) as { id: string } | undefined) : undefined;
        if (!row) throw usage(`sequence approve <workspace> "<name>" (see huntgtm sequence list ${ws.slug})`);
        approveSequence(ws.db, row.id);
        out(`approved sequence "${name}"`);
        return 0;
      }
      throw usage(`unknown sequence action: ${sub}`);
    }

    if (cmd === "send" && sub === "run") {
      const ws = open(rest[0], deps);
      const providers = (ws.db.prepare("SELECT DISTINCT provider FROM senders").all() as { provider: string }[]).map((r) => r.provider);
      let transports: Record<string, EmailTransport>;
      if (values.live) {
        transports = (deps.liveTransports ?? (() => {
          const t: Record<string, EmailTransport> = {};
          const g = gmailFromEnv();
          if (g) t.gmail = g;
          return t;
        }))();
        if (!Object.keys(transports).length) throw usage("--live needs credentials: see docs/CREDENTIALS.md (Gmail)");
        const unchecked = (ws.db.prepare("SELECT address FROM senders WHERE channel = 'email' AND status = 'active' AND dns_ok IS NULL").all() as { address: string }[])
          .map((r) => r.address).filter((a) => !/@(gmail|googlemail)\.com$/.test(a));
        if (unchecked.length) throw usage(`run huntgtm sender check ${ws.slug} first: ${unchecked.join(", ")} never had a DNS check`);
        out("LIVE: messages will really be sent");
      } else {
        const dry = new DryRunTransport();
        transports = Object.fromEntries(providers.map((p) => [p, dry]));
        out("dry run: nothing leaves this machine (add --live to send for real)");
      }
      const results = await sendDue(ws.db, { transports, now: deps.now, language: ws.config.languages[0] === "de" ? "de" : "en" });
      const n = (st: string) => results.filter((r) => r.status === st).length;
      out(`${n("sent")} ${values.live ? "sent" : "would be sent"}, ${n("held")} held, ${n("skipped")} skipped, ${n("failed")} failed`);
      for (const r of results) if (r.status !== "sent") out(`  ${r.messageId.slice(0, 8)} ${r.status}: ${"reason" in r ? r.reason : r.error}`);
      return 0;
    }

    if (cmd === "linkedin") {
      const ws = open(rest[0], deps);
      let client: LinkedInClient;
      if (values.live) {
        const c = (deps.liveLinkedIn ?? (() => unipileFromEnv()))();
        if (!c) throw usage("--live needs Unipile credentials: see docs/CREDENTIALS.md");
        client = c;
      } else client = new DryRunLinkedIn();
      if (sub === "tick") {
        const r = await linkedinTick(ws.db, { clients: values.live ? { unipile: client } : { dry: client, unipile: client }, now: deps.now, rng: deps.rng, sleep: deps.rng ? async () => {} : undefined });
        if (!r.acted) out("idle tick (most ticks do nothing on purpose)");
        else {
          const n = (st: string) => r.outcomes.filter((o) => o.status === st).length;
          out(`${values.live ? "" : "dry run: "}${n("sent")} ${values.live ? "done" : "would be done"}, ${n("held")} held, ${n("skipped")} skipped, ${n("failed")} failed`);
          for (const o of r.outcomes) if (o.status !== "sent") out(`  ${o.messageId.slice(0, 8)} ${o.status}: ${"reason" in o ? o.reason : o.error}`);
        }
        return 0;
      }
      if (sub === "tasks") {
        const tasks = manualTasks(ws.db, deps.now);
        if (!tasks.length) out("nothing to do by hand right now (outside hours, caps reached, or nothing approved)");
        for (const t of tasks) {
          out(`\n[${t.messageId.slice(0, 8)}] ${t.kind === "linkedin_invite" ? "send a connection request (no note)" : "send this message"}: https://www.${t.profileUrl}`);
          if (t.body) out(t.body.split("\n").map((l) => `  | ${l}`).join("\n"));
        }
        if (tasks.length) out(`\nwhen done: huntgtm linkedin done ${ws.slug} <id>`);
        return 0;
      }
      if (sub === "done") {
        const prefix = rest[1];
        const task = prefix ? manualTasks(ws.db, deps.now).find((t) => t.messageId.startsWith(prefix.toLowerCase())) : undefined;
        if (!task) throw usage(`no due task ${prefix ?? ""}: see huntgtm linkedin tasks ${ws.slug}`);
        markManualDone(ws.db, task.messageId, deps.now);
        out(`recorded ${task.messageId.slice(0, 8)} as done`);
        return 0;
      }
      if (sub === "replies") {
        if (!values.live) throw usage("linkedin replies needs --live (it reads your LinkedIn inbox through Unipile)");
        const since = new Date((deps.now ?? new Date()).getTime() - (Number(values.days ?? 7) || 7) * 86_400_000);
        const llm = values["no-llm"] ? null : deps.llm === undefined ? claudeCli() : deps.llm;
        const r = await ingestLinkedInReplies(ws.db, await client.inbox(since), ws.config, { llm, now: deps.now });
        out(`${r.stored} new LinkedIn replies, ${r.duplicates} already seen, ${r.unmatched.length} from people not in this workspace`);
        return 0;
      }
      if (sub === "sync") {
        out(`${await syncAcceptances(ws.db, client, deps.now)} connection requests accepted`);
        return 0;
      }
      throw usage(`unknown linkedin action: ${sub}`);
    }

    if (cmd === "replies") {
      const ws = open(rest[0], deps);
      if (sub === "fetch") {
        let emails: InboundEmail[];
        if (values["from-file"]) {
          if (!existsSync(values["from-file"])) throw usage(`file not found: ${values["from-file"]}`);
          emails = JSON.parse(readFileSync(values["from-file"], "utf8")) as InboundEmail[];
          if (!Array.isArray(emails)) throw usage("--from-file must hold a JSON array of replies");
        } else if (values.live) {
          const inbox = (deps.liveInbox ?? (() => { const g = gmailFromEnv(); return g ? new GmailInbox(() => g.accessToken()) : null; }))();
          if (!inbox) throw usage("--live needs Gmail credentials with the gmail.readonly scope: see docs/CREDENTIALS.md");
          const days = Number(values.days ?? 7) || 7;
          emails = await inbox.fetchSince(new Date((deps.now ?? new Date()).getTime() - days * 86_400_000));
        } else throw usage("replies fetch <workspace> --from-file <replies.json> | --live");
        const llm = values["no-llm"] ? null : deps.llm === undefined ? claudeCli() : deps.llm;
        const b = ingestBounces(ws.db, emails, deps.now);
        if (b.bounces || b.complaints) out(`${b.bounces} bounces, ${b.complaints} complaints${b.paused.length ? `; paused ${b.paused.length} inbox(es), see huntgtm sender list` : ""}`);
        emails = b.rest;
        const r = await ingestReplies(ws.db, emails, ws.config, { llm, now: deps.now });
        out(`${r.stored} new replies, ${r.duplicates} already seen, ${r.unmatched.length} from people not in this workspace`);
        const classes = Object.entries(r.byClass).map(([k, v]) => `${k.replace("_", " ")} ${v}`).join(", ");
        if (classes) out(`  ${classes}`);
        return 0;
      }
      if (sub === "list") {
        const items = listReplies(ws.db);
        if (!items.length) out("no replies waiting");
        for (const i of items) {
          out(`\n[${i.id.slice(0, 8)}] ${i.class.replace("_", " ")}  ${i.person}${i.company ? `, ${i.company}` : ""}  ${i.receivedAt.slice(0, 16).replace("T", " ")}`);
          out(i.body.split("\n").map((l) => `  > ${l}`).join("\n"));
          if (i.draft) out(`  draft answer:\n${i.draft.split("\n").map((l) => `  | ${l}`).join("\n")}`);
        }
        return 0;
      }
      if (sub === "decide") {
        const [, prefix, decision] = rest;
        const all = ["send", "booking_link", "snooze", "meeting_booked", "dismiss", "opt_out"];
        if (!prefix || !decision || !all.includes(decision)) throw usage(`replies decide <workspace> <id> ${all.join("|")}`);
        const ids = (ws.db.prepare("SELECT id FROM replies WHERE id LIKE ? LIMIT 2").all(`${prefix.toLowerCase()}%`) as { id: string }[]);
        if (ids.length !== 1) throw usage(ids.length ? `more than one reply starts with ${prefix}` : `no reply ${prefix}`);
        const text = values["body-file"] ? readFileSync(values["body-file"], "utf8").trim() : undefined;
        decideReply(ws.db, ids[0]!.id, decision as Decision, { text, days: values.days ? Number(values.days) : undefined, now: deps.now, bookingLink: ws.config.bookingLink });
        out(decision === "send" || decision === "booking_link" ? "answer approved; it goes out with the next huntgtm send run" : `recorded: ${decision}`);
        return 0;
      }
      throw usage(`unknown replies action: ${sub}`);
    }

    if (cmd === "notify") {
      const ws = open(rest[0], deps);
      const env = process.env;
      const telegram = deps.telegram !== undefined ? deps.telegram
        : env.HUNTGTM_TELEGRAM_BOT_TOKEN && env.HUNTGTM_TELEGRAM_CHAT_ID ? { bot: new TelegramBot(env.HUNTGTM_TELEGRAM_BOT_TOKEN), chatId: env.HUNTGTM_TELEGRAM_CHAT_ID } : null;
      const slack = deps.slack !== undefined ? deps.slack
        : env.HUNTGTM_SLACK_WEBHOOK_URL ? (text: string) => postSlack(env.HUNTGTM_SLACK_WEBHOOK_URL!, text) : null;
      if (sub === "push" || sub === "poll") {
        if (!telegram) throw usage("set HUNTGTM_TELEGRAM_BOT_TOKEN and HUNTGTM_TELEGRAM_CHAT_ID: see docs/CREDENTIALS.md");
        if (sub === "push") out(`${await pushDrafts(ws.db, telegram.bot, telegram.chatId, { now: deps.now })} drafts sent to Telegram`);
        else {
          const r = await processTaps(ws.db, telegram.bot, telegram.chatId, deps.now);
          out(`${r.approved} approved, ${r.skipped} skipped, ${r.ignored} ignored${r.errors.length ? `, ${r.errors.length} not applied: ${r.errors.join("; ")}` : ""}`);
        }
        return 0;
      }
      if (sub === "digest") {
        const text = formatDigest(buildDigest(ws.db, deps.now), ws.slug);
        if (slack) await slack(text);
        if (telegram) await telegram.bot.send(telegram.chatId, text);
        out(slack || telegram ? `digest sent to ${[slack && "Slack", telegram && "Telegram"].filter(Boolean).join(" and ")}` : text);
        return 0;
      }
      throw usage(`unknown notify action: ${sub}`);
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
