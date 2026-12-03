import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FeedItem, RawJob } from "@huntgtm/signals";
import { main, type Deps } from "./cli.ts";

const EXAMPLE = fileURLToPath(new URL("../../../examples/workspaces/job-hunt.yml", import.meta.url));
const NOW = new Date("2026-12-02T12:00:00Z");

const job = (o: Partial<RawJob>): RawJob => ({
  title: "Founding GTM Engineer", company: "Acme GmbH", location: "Berlin", country: "", url: "https://jobs.example/acme/1",
  applyUrl: "", description: "", employmentType: "", source: "test", postedAt: "2026-11-30T00:00:00Z",
  salaryMin: null, salaryMax: null, currency: "", lang: "", ...o,
});
const item: FeedItem = { title: "Berlin-based Beta raises €5M Seed", link: "https://news.example/beta", pubDate: "Mon, 01 Dec 2026 09:00:00 +0000", description: "", feed: "t" };

describe("huntgtm cli", () => {
  let home: string;
  let lines: string[];
  let errs: string[];
  let deps: Deps;
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "huntgtm-cli-"));
    lines = [];
    errs = [];
    deps = {
      home,
      now: NOW,
      out: (l) => lines.push(l),
      err: (l) => errs.push(l),
      fetchJobs: async () => [job({}), job({ company: "London Ltd", location: "London", url: "https://jobs.example/l" })],
      fetchFunding: async () => [item],
      fetchReddit: async () => [],
    };
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  it("prints help and fails without a command", async () => {
    expect(await main([], deps)).toBe(1);
    expect(lines[0]).toContain("Usage:");
  });

  it("init, list, signals run, signals list, status", async () => {
    expect(await main(["init", "me", "--from", EXAMPLE], deps)).toBe(0);
    expect(lines.at(-1)).toContain('created workspace "me"');
    await main(["list"], deps);
    expect(lines.at(-1)).toBe("me");

    expect(await main(["signals", "run", "me"], deps)).toBe(0);
    expect(lines).toContain("hiring: 2 postings -> 1 signals"); // London dropped by market filter
    expect(lines).toContain("funding: 1 articles -> 1 signals");
    expect(lines).toContain("stored 2 new, 0 already known, 0 on do-not-contact");
    expect(errs).toContain("reddit: skipped, set signals.redditPhrases in workspace.yml");

    await main(["signals", "run", "me", "--only", "funding"], deps);
    expect(lines.at(-1)).toBe("stored 0 new, 1 already known, 0 on do-not-contact");

    lines = [];
    await main(["signals", "list", "me", "--type", "funding"], deps);
    expect(lines[0]).toContain("Beta raised EUR 5M (seed)");
    expect(lines[0]).toContain("https://news.example/beta");

    lines = [];
    await main(["status", "me"], deps);
    expect(lines.join("\n")).toContain("accounts 2, people 0, signals 2");
    expect(lines.join("\n")).toContain("by type: funding 1, hiring 1");
  });

  it("imports a CSV and reports skips", async () => {
    await main(["init", "me", "--from", EXAMPLE], deps);
    const csv = join(home, "list.csv");
    writeFileSync(csv, "Name,Email,Company\nJana Berg,jana@acme.example,Acme GmbH\nNo Email,,Acme GmbH\n");
    expect(await main(["import", "me", csv, "--source", "test list", "--signal", "0.4"], deps)).toBe(0);
    expect(lines).toContain("2 rows: 1 new people, 0 updated, 1 new companies, 1 skipped");
    expect(lines).toContain("  row 3: no email or LinkedIn URL");
  });

  it("builds and works the review queue", async () => {
    await main(["init", "me", "--from", EXAMPLE], deps);
    await main(["signals", "run", "me", "--only", "hiring"], deps);
    const csv = join(home, "people.csv");
    writeFileSync(csv, "Name,Email,Title,Company,Country\nMara Klein,mara@acme.example,Head of Growth,Acme GmbH,DE\n");
    await main(["import", "me", csv, "--source", "t"], deps);
    lines = [];
    expect(await main(["queue", "build", "me", "--no-llm"], deps)).toBe(0);
    expect(lines[0]).toBe("considered 1 people with a company signal, queued 1");
    const id = /\+ ([0-9a-f]{8})/.exec(lines[1]!)![1]!;
    lines = [];
    await main(["queue", "list", "me"], deps);
    expect(lines.join("\n")).toContain("why now: Acme GmbH is hiring: Founding GTM Engineer");
    const body = join(home, "body.txt");
    writeFileSync(body, "Hi Mara, quick call? Sam");
    await main(["queue", "edit", "me", id, "--body-file", body], deps);
    expect(lines.at(-1)).toMatch(/^saved, but fix before approving/);
    expect(await main(["queue", "approve", "me", id], deps)).toBe(2);
    expect(errs.at(-1)).toContain("still breaks writing rules");
    expect(await main(["queue", "skip", "me", id, "--reason", "test"], deps)).toBe(0);
    expect(lines.at(-1)).toBe(`skipped ${id}`);
  });

  it("sends approved mail in dry run only, after sequence approval", async () => {
    await main(["init", "me", "--from", EXAMPLE], deps);
    await main(["signals", "run", "me", "--only", "hiring"], deps);
    const csv = join(home, "people.csv");
    writeFileSync(csv, "Name,Email,Title,Company,Country\nMara Klein,mara@acme.example,Head of Growth,Acme GmbH,DE\n");
    await main(["import", "me", csv, "--source", "t"], deps);
    await main(["queue", "build", "me", "--no-llm"], deps);
    const id = /\+ ([0-9a-f]{8})/.exec(lines.find((l) => l.includes("+ "))!)![1]!;
    await main(["queue", "approve", "me", id], deps);
    await main(["sender", "add", "me", "--email", "me@sender.example", "--name", "Me"], deps);
    lines = [];
    await main(["send", "run", "me"], deps);
    expect(lines[0]).toBe("dry run: nothing leaves this machine (add --live to send for real)");
    expect(lines[1]).toBe("0 would be sent, 1 held, 0 skipped, 0 failed");
    await main(["sequence", "approve", "me", "default email"], deps);
    lines = [];
    await main(["send", "run", "me"], deps);
    expect(lines[1]).toBe("1 would be sent, 0 held, 0 skipped, 0 failed");
    expect(await main(["send", "run", "me", "--live"], { ...deps, liveTransports: () => ({}) })).toBe(2);
    expect(errs.at(-1)).toContain("--live needs credentials");
  });

  it("ingests replies from a file, lists and decides them", async () => {
    await main(["init", "me", "--from", EXAMPLE], deps);
    const csv = join(home, "people.csv");
    writeFileSync(csv, "Name,Email,Title,Company\nMara Klein,mara@acme.example,Head of Growth,Acme GmbH\n");
    await main(["import", "me", csv, "--source", "t"], deps);
    const file = join(home, "replies.json");
    writeFileSync(file, JSON.stringify([{ providerId: "gmail:1", from: "mara@acme.example", subject: "Re", body: "Not right now, maybe next quarter.", receivedAt: "2026-12-02T10:00:00Z" }]));
    lines = [];
    await main(["replies", "fetch", "me", "--from-file", file, "--no-llm"], deps);
    expect(lines).toEqual(["1 new replies, 0 already seen, 0 from people not in this workspace", "  relevant later 1"]);
    lines = [];
    await main(["replies", "list", "me"], deps);
    const id = /\[([0-9a-f]{8})\]/.exec(lines.join("\n"))![1]!;
    expect(await main(["replies", "decide", "me", id, "snooze", "--days", "60"], deps)).toBe(0);
    expect(lines.at(-1)).toBe("recorded: snooze");
    expect(await main(["replies", "fetch", "me", "--live"], { ...deps, liveInbox: () => null })).toBe(2);
  });

  it("runs LinkedIn in dry run: queue, approve, tick", async () => {
    await main(["init", "me", "--from", EXAMPLE], deps);
    await main(["signals", "run", "me", "--only", "hiring"], deps);
    const csv = join(home, "people.csv");
    writeFileSync(csv, "Name,LinkedIn,Title,Company,Country\nMara Klein,https://linkedin.com/in/mara,Head of Growth,Acme GmbH,DE\n");
    await main(["import", "me", csv, "--source", "t"], deps);
    await main(["queue", "build", "me", "--channel", "linkedin", "--no-llm"], deps);
    const id = /\+ ([0-9a-f]{8})/.exec(lines.find((l) => l.includes("+ "))!)![1]!;
    await main(["queue", "approve", "me", id], deps);
    await main(["sequence", "approve", "me", "default linkedin"], deps);
    await main(["sender", "add-linkedin", "me", "--name", "Me"], deps);
    lines = [];
    expect(await main(["linkedin", "tick", "me"], { ...deps, rng: () => 0 })).toBe(0);
    expect(lines[0]).toBe("dry run: 1 would be done, 0 held, 0 skipped, 0 failed");
    lines = [];
    await main(["linkedin", "tick", "me"], { ...deps, rng: () => 0.9 });
    expect(lines[0]).toBe("idle tick (most ticks do nothing on purpose)");
    expect(await main(["linkedin", "tick", "me", "--live"], { ...deps, liveLinkedIn: () => null })).toBe(2);
  });

  it("semi-manual LinkedIn: tasks, done", async () => {
    await main(["init", "me", "--from", EXAMPLE], deps);
    await main(["signals", "run", "me", "--only", "hiring"], deps);
    const csv = join(home, "people.csv");
    writeFileSync(csv, "Name,LinkedIn,Title,Company,Country\nMara Klein,https://linkedin.com/in/mara,Head of Growth,Acme GmbH,DE\n");
    await main(["import", "me", csv, "--source", "t"], deps);
    await main(["queue", "build", "me", "--channel", "linkedin", "--no-llm"], deps);
    const id = /\+ ([0-9a-f]{8})/.exec(lines.find((l) => l.includes("+ "))!)![1]!;
    await main(["queue", "approve", "me", id], deps);
    await main(["sequence", "approve", "me", "default linkedin"], deps);
    await main(["sender", "add-linkedin", "me", "--name", "Me", "--manual"], deps);
    lines = [];
    await main(["linkedin", "tasks", "me"], deps);
    expect(lines.join("\n")).toContain("send a connection request (no note): https://www.linkedin.com/in/mara");
    expect(await main(["linkedin", "done", "me", id], deps)).toBe(0);
    expect(lines.at(-1)).toBe(`recorded ${id} as done`);
    expect(await main(["linkedin", "done", "me", id], deps)).toBe(2);
    expect(await main(["linkedin", "replies", "me"], deps)).toBe(2);
  });

  it("post engagers and the variants report", async () => {
    const { DryRunLinkedIn } = await import("@huntgtm/channels");
    await main(["init", "me", "--from", EXAMPLE], deps);
    const li = new DryRunLinkedIn();
    li.engagers = [{ name: "Mara Klein", headline: "Head of Growth at Acme GmbH", profileUrl: "https://linkedin.com/in/mara", kind: "comment" }];
    lines = [];
    expect(await main(["signals", "engagers", "me", "https://www.linkedin.com/posts/x-activity-7270000000000000000-a", "--competitor", "Rival", "--live"], { ...deps, liveLinkedIn: () => li })).toBe(0);
    expect(lines[0]).toBe("1 engager signals, 1 new people, 0 without a company in their headline, 0 on do-not-contact");
    expect(await main(["signals", "engagers", "me", "https://x"], deps)).toBe(2);
    lines = [];
    await main(["report", "variants", "me"], deps);
    expect(lines[0]).toBe("no A/B results yet: add variants to a sequence step and send");
  });

  it("checks sender DNS, refuses live sends from unchecked domains, splits bounces from replies", async () => {
    await main(["init", "me", "--from", EXAMPLE], deps);
    await main(["sender", "add", "me", "--email", "me@mydomain.example", "--name", "Me"], deps);
    expect(await main(["send", "run", "me", "--live"], { ...deps, liveTransports: () => ({ gmail: { name: "x", live: true, send: async () => ({ providerId: "x" }) } }) })).toBe(2);
    expect(errs.at(-1)).toContain("never had a DNS check");
    lines = [];
    const resolver = { resolveTxt: async () => { throw new Error("ENODATA"); }, resolveMx: async () => [] };
    await main(["sender", "check", "me"], { ...deps, resolver });
    expect(lines[0]).toBe("me@mydomain.example: NOT ready, inbox paused");
    expect(lines).toContain("  FAIL SPF: no SPF record");
    lines = [];
    await main(["sender", "list", "me"], deps);
    expect(lines[0]).toContain("paused (DNS: no SPF record");
    const file = join(home, "in.json");
    writeFileSync(file, JSON.stringify([{ providerId: "b1", from: "mailer-daemon@googlemail.com", subject: "Delivery Status Notification (Failure)", body: "wasn't delivered to x@y.example 550 5.1.1", receivedAt: "2026-12-02T10:00:00Z" }]));
    lines = [];
    await main(["replies", "fetch", "me", "--from-file", file, "--no-llm"], deps);
    expect(lines[0]).toBe("1 bounces, 0 complaints");
  });

  it("notify: digest printed without chat, pushed and polled with Telegram", async () => {
    await main(["init", "me", "--from", EXAMPLE], deps);
    lines = [];
    await main(["notify", "digest", "me"], { ...deps, telegram: null, slack: null });
    expect(lines[0]!.split("\n")[0]).toBe("huntgtm me: daily digest");
    expect(await main(["notify", "push", "me"], { ...deps, telegram: null, slack: null })).toBe(2);
    const posted: string[] = [];
    lines = [];
    await main(["notify", "digest", "me"], { ...deps, telegram: null, slack: async (t) => { posted.push(t); } });
    expect(lines[0]).toBe("digest sent to Slack");
    expect(posted[0]).toContain("Needs you:");
    const bot = { send: async () => {}, taps: async () => [], answer: async () => {} };
    lines = [];
    await main(["notify", "poll", "me"], { ...deps, telegram: { bot, chatId: "42" }, slack: null });
    expect(lines[0]).toBe("0 approved, 0 skipped, 0 ignored");
  });

  it("gives usage errors with exit code 2", async () => {
    expect(await main(["status", "nope"], deps)).toBe(2);
    expect(errs.at(-1)).toContain("workspace nope not found");
    expect(await main(["init", "me"], deps)).toBe(2);
    expect(await main(["frobnicate"], deps)).toBe(2);
    await main(["init", "me", "--from", EXAMPLE], deps);
    expect(await main(["import", "me", "x.csv", "--source", "s", "--signal", "2"], deps)).toBe(2);
  });
});
