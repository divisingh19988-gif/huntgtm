import { describe, expect, it } from "vitest";
import { importPeopleCsv, openDb, WorkspaceConfigSchema, type Db } from "@huntgtm/core";
import { DryRunLinkedIn } from "@huntgtm/channels";
import { approveMessage, buildQueue, listQueue } from "./queue.ts";
import { approveSequence, localTime } from "./send.ts";
import { draftDueFollowups } from "./replies.ts";
import {
  addLinkedInSender, DEFAULT_LINKEDIN_SEQUENCE, LINKEDIN_WEEKLY_MAX, linkedinInviteCap, linkedinTick, syncAcceptances,
} from "./linkedin.ts";

const config = WorkspaceConfigSchema.parse({
  name: "S", offer: "We help finance teams close faster.", personas: [{ name: "Finance", titles: ["CFO"] }], markets: { countries: ["DE"] }, sender: { name: "Sam" },
});
const MON = new Date("2026-12-07T08:00:00Z"); // Monday, 09:00 Berlin

/** Deterministic random numbers (mulberry32). */
function rng(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function seed(n: number, o: { warmup?: string } = {}): Promise<Db> {
  const db = openDb(":memory:");
  const rows = Array.from({ length: n }, (_, i) => `P${i},https://www.linkedin.com/in/p${i},CFO,Co${i} GmbH,DE`).join("\n");
  importPeopleCsv(db, `Name,LinkedIn,Title,Company,Country\n${rows}`, { source: "t" });
  db.prepare("INSERT INTO signals (id, dedup_key, type, account_id, summary, evidence_url, strength, observed_at) SELECT 's'||id, 'k'||id, 'hiring', id, name || ' is hiring: CFO', 'https://jobs.example/'||id, 0.9, '2026-12-06T00:00:00Z' FROM accounts").run();
  await buildQueue(db, config, { llm: null, now: MON, limit: n, sequenceName: "linkedin", steps: DEFAULT_LINKEDIN_SEQUENCE });
  for (const q of listQueue(db, 10_000)) approveMessage(db, q.id);
  approveSequence(db, (db.prepare("SELECT id FROM sequences").get() as { id: string }).id);
  addLinkedInSender(db, { id: "li", label: "Sam", accountId: "acc", provider: "dry", timezone: "Europe/Berlin", dailyLimit: 15, warmupStartedOn: o.warmup ?? "2026-12-07" });
  return db;
}
const noSleep = async () => {};
const invites = (db: Db) => db.prepare("SELECT sent_at FROM messages WHERE kind = 'linkedin_invite' AND status = 'sent' ORDER BY sent_at").all() as { sent_at: string }[];

describe("caps", () => {
  it("ramps and never exceeds the hard max", () => {
    const s = { timezone: "Europe/Berlin", warmup_started_on: "2026-12-07", daily_limit: 40 };
    expect([0, 1, 2, 3, 4, 10].map((d) => linkedinInviteCap(s, new Date(MON.getTime() + d * 86_400_000)))).toEqual([5, 7, 10, 12, 15, 25]);
    expect(linkedinInviteCap({ ...s, warmup_started_on: null, daily_limit: 15 }, MON)).toBe(15);
  });
  it("refuses a daily limit above 25", () => {
    const db = openDb(":memory:");
    expect(() => addLinkedInSender(db, { id: "x", label: "x", accountId: "a", provider: "dry", timezone: "Europe/Berlin", dailyLimit: 30 })).toThrow(/1 to 25/);
  });
});

describe("14-day simulation, tick every 6 minutes", () => {
  it("keeps every pacing rule", async () => {
    const db = await seed(300);
    const client = new DryRunLinkedIn();
    const r = rng(42);
    let acted = 0;
    let ticks = 0;
    for (let t = Date.parse("2026-12-07T00:00:00Z"); t < Date.parse("2026-12-21T00:00:00Z"); t += 6 * 60_000) {
      ticks++;
      if ((await linkedinTick(db, { clients: { dry: client }, now: new Date(t), rng: r, sleep: noSleep })).acted) acted++;
    }
    const sent = invites(db);
    const byDay = new Map<string, number>();
    for (const s of sent) {
      const lt = localTime(new Date(s.sent_at), "Europe/Berlin");
      expect(lt.weekday).toBeLessThanOrEqual(5);
      expect(lt.hm >= "08:30" && lt.hm < "18:00").toBe(true);
      byDay.set(lt.date, (byDay.get(lt.date) ?? 0) + 1);
    }
    // Warm-up then 15 a day, weekdays only: week 1 = 5+7+10+12+15, week 2 = 5 x 15
    expect([...byDay.entries()]).toEqual([
      ["2026-12-07", 5], ["2026-12-08", 7], ["2026-12-09", 10], ["2026-12-10", 12], ["2026-12-11", 15],
      ["2026-12-14", 15], ["2026-12-15", 15], ["2026-12-16", 15], ["2026-12-17", 15], ["2026-12-18", 15],
    ]);
    for (let i = 0; i < sent.length; i++) {
      const weekStart = Date.parse(sent[i]!.sent_at) - 7 * 86_400_000;
      expect(sent.filter((s) => Date.parse(s.sent_at) > weekStart && s.sent_at <= sent[i]!.sent_at).length).toBeLessThanOrEqual(LINKEDIN_WEEKLY_MAX);
    }
    expect(client.log.every((l) => l.text === "")).toBe(true); // no notes
    expect(acted / ticks).toBeGreaterThan(0.15);
    expect(acted / ticks).toBeLessThan(0.35);
  });
});

describe("back-off after a LinkedIn limit", () => {
  it("pauses 24h, then 48h, then one test invite resumes", async () => {
    const db = await seed(30, { warmup: "2026-11-01" });
    const client = new DryRunLinkedIn();
    client.limitAfter = 3;
    const tick = (at: string) => linkedinTick(db, { clients: { dry: client }, now: new Date(at), rng: () => 0, sleep: noSleep, perTick: 10 });
    const sender = () => db.prepare("SELECT status, limited_until, backoff_step FROM senders").get();

    const first = await tick("2026-12-07T09:00:00Z");
    expect(first.outcomes.filter((o) => o.status === "sent")).toHaveLength(3);
    expect(first.outcomes.at(-1)).toMatchObject({ status: "held", reason: "LinkedIn limit: invites paused until 2026-12-08T09:00:00.000Z" });
    expect(sender()).toEqual({ status: "limited", limited_until: "2026-12-08T09:00:00.000Z", backoff_step: 1 });

    expect((await tick("2026-12-07T15:00:00Z")).outcomes).toEqual([]); // still paused
    await tick("2026-12-08T09:30:00Z"); // test invite hits the limit again
    expect(sender()).toEqual({ status: "limited", limited_until: "2026-12-10T09:30:00.000Z", backoff_step: 2 });

    client.limitAfter = Infinity;
    const resumed = await tick("2026-12-10T10:00:00Z");
    expect(resumed.outcomes.filter((o) => o.status === "sent")).toHaveLength(1); // exactly one test invite
    expect(sender()).toEqual({ status: "active", limited_until: null, backoff_step: 0 });
  });
});

describe("acceptance, then messages", () => {
  it("messages only people who accepted, a day after they did", async () => {
    const db = await seed(3, { warmup: "2026-11-01" });
    const client = new DryRunLinkedIn();
    await linkedinTick(db, { clients: { dry: client }, now: MON, rng: () => 0, sleep: noSleep, perTick: 10 });
    expect(db.prepare("SELECT count(*) AS n FROM leads WHERE stage = 'invited'").get()).toEqual({ n: 3 });

    client.acceptances = [{ providerId: "urn:li:p1", publicIdentifier: "p1", connectedAt: "2026-12-07T12:00:00.000Z" }];
    expect(await syncAcceptances(db, client, new Date("2026-12-07T13:00:00Z"))).toBe(1);
    expect(await draftDueFollowups(db, config, { llm: null, now: new Date("2026-12-07T13:00:00Z") })).toBe(0); // the 1-day wait
    expect(await draftDueFollowups(db, config, { llm: null, now: new Date("2026-12-08T13:00:00Z") })).toBe(1);
    const [draft] = listQueue(db);
    expect(draft!.person).toBe("P1");
    approveMessage(db, draft!.id);
    await linkedinTick(db, { clients: { dry: client }, now: new Date("2026-12-08T13:00:00Z"), rng: () => 0, sleep: noSleep });
    const messages = client.log.filter((l) => l.action === "message");
    expect(messages).toHaveLength(1);
    expect(messages[0]!.to).toBe("urn:li:p1");
    expect(db.prepare("SELECT stage FROM leads WHERE stage = 'messaged'").all()).toHaveLength(1);
  });
});

describe("LinkedIn replies", () => {
  it("freeze the lead, and your approved answer goes back over LinkedIn", async () => {
    const { ingestLinkedInReplies, listReplies, decideReply } = await import("./replies.ts");
    const db = await seed(1, { warmup: "2026-11-01" });
    const client = new DryRunLinkedIn();
    await linkedinTick(db, { clients: { dry: client }, now: MON, rng: () => 0, sleep: noSleep });
    const r = await ingestLinkedInReplies(db, [{ providerId: "unipile:m1", fromProviderId: "urn:li:p0", text: "Happy to talk, when works?", receivedAt: "2026-12-07T10:00:00Z" }], config, { now: MON });
    expect(r).toMatchObject({ stored: 1, byClass: { meeting_intent: 1 } });
    expect(db.prepare("SELECT stage, frozen FROM leads").get()).toEqual({ stage: "replied", frozen: 1 });
    decideReply(db, listReplies(db)[0]!.id, "send", { text: "Hi P0, Tuesday 10:00 works for me. Sam", now: MON });
    await linkedinTick(db, { clients: { dry: client }, now: new Date("2026-12-07T10:30:00Z"), rng: () => 0, sleep: noSleep });
    expect(client.log.at(-1)).toEqual({ action: "message", to: "urn:li:p0", text: "Hi P0, Tuesday 10:00 works for me. Sam" });
  });

  it("an opt-out on LinkedIn suppresses the LinkedIn profile", async () => {
    const { ingestLinkedInReplies } = await import("./replies.ts");
    const { suppressedReason } = await import("@huntgtm/core");
    const db = await seed(1, { warmup: "2026-11-01" });
    await linkedinTick(db, { clients: { dry: new DryRunLinkedIn() }, now: MON, rng: () => 0, sleep: noSleep });
    await ingestLinkedInReplies(db, [{ providerId: "u:2", fromProviderId: "urn:li:p0", text: "not interested", receivedAt: "2026-12-07T10:00:00Z" }], config, { now: MON });
    expect(suppressedReason(db, { linkedinUrl: "https://linkedin.com/in/p0" })).toMatch(/^replied/);
    expect((await ingestLinkedInReplies(db, [{ providerId: "u:3", fromProviderId: "stranger", text: "hi", receivedAt: "2026-12-07T10:00:00Z" }], config)).unmatched).toEqual(["stranger"]);
  });
});

describe("semi-manual mode", () => {
  it("lists today's tasks within caps, never acts, and records what you did", async () => {
    const { manualTasks, markManualDone } = await import("./linkedin.ts");
    const db = await seed(10);
    db.prepare("UPDATE senders SET provider = 'manual'").run();
    const client = new DryRunLinkedIn();
    expect((await linkedinTick(db, { clients: { dry: client, manual: client }, now: MON, rng: () => 0, sleep: noSleep })).outcomes).toEqual([]);
    expect(client.log).toEqual([]);
    const tasks = manualTasks(db, MON);
    expect(tasks).toHaveLength(5); // day 1 of warm-up
    expect(tasks[0]!.profileUrl).toMatch(/^linkedin\.com\/in\/p\d$/);
    for (const t of tasks) markManualDone(db, t.messageId, MON);
    expect(manualTasks(db, MON)).toEqual([]); // cap reached
    expect(() => markManualDone(db, tasks[0]!.messageId, MON)).toThrow(/not due/);
    expect(db.prepare("SELECT count(*) AS n FROM leads WHERE stage = 'invited'").get()).toEqual({ n: 5 });
    expect(manualTasks(db, new Date("2026-12-12T09:00:00Z"))).toEqual([]); // Saturday
  });
});
