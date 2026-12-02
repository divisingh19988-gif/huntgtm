import { describe, expect, it } from "vitest";
import { importPeopleCsv, openDb, suppress, WorkspaceConfigSchema, type Db } from "@huntgtm/core";
import { DryRunTransport, type EmailTransport } from "@huntgtm/channels";
import { approveMessage, buildQueue, listQueue } from "./queue.ts";
import { addEmailSender, approveSequence, capFor, inHours, localTime, sendDue } from "./send.ts";

// Wednesday 2 Dec 2026, 10:00 in Berlin (09:00 UTC)
const WED_10 = new Date("2026-12-02T09:00:00Z");
const config = WorkspaceConfigSchema.parse({
  name: "S", offer: "We help finance teams close faster.", personas: [{ name: "Finance", titles: ["CFO"] }], markets: { countries: ["DE"] }, sender: { name: "Sam" },
});

async function seed(people = 3): Promise<Db> {
  const db = openDb(":memory:");
  const rows = Array.from({ length: people }, (_, i) => `P${i} Person,p${i}@co${i}.example,CFO,Co${i} GmbH,DE`).join("\n");
  importPeopleCsv(db, `Name,Email,Title,Company,Country\n${rows}`, { source: "t" });
  db.prepare(
    "INSERT INTO signals (id, dedup_key, type, account_id, summary, evidence_url, strength, observed_at) SELECT 'sig-' || id, 'k-' || id, 'hiring', id, name || ' is hiring: CFO', 'https://jobs.example/' || id, 0.9, '2026-12-01T00:00:00Z' FROM accounts",
  ).run();
  await buildQueue(db, config, { llm: null, now: WED_10, limit: 50 });
  for (const q of listQueue(db)) approveMessage(db, q.id);
  return db;
}
const seqId = (db: Db) => (db.prepare("SELECT id FROM sequences").get() as { id: string }).id;
const sender = (db: Db, id: string, o: Partial<Parameters<typeof addEmailSender>[1]> = {}) =>
  addEmailSender(db, { id, label: "Sam", address: `${id}@sender.example`, provider: "dry", timezone: "Europe/Berlin", dailyLimit: 20, ...o });

describe("time and caps", () => {
  it("reads local time and business hours", () => {
    expect(localTime(WED_10, "Europe/Berlin")).toEqual({ weekday: 3, hm: "10:00", date: "2026-12-02" });
    const s = { timezone: "Europe/Berlin", active_hours: "08:30-18:00" };
    expect(inHours(s, WED_10)).toBe(true);
    expect(inHours(s, new Date("2026-12-02T17:30:00Z"))).toBe(false); // 18:30 Berlin
    expect(inHours(s, new Date("2026-12-05T09:00:00Z"))).toBe(false); // Saturday
  });
  it("ramps during warm-up", () => {
    const s = { daily_limit: 15, warmup_started_on: "2026-12-01", timezone: "Europe/Berlin" };
    expect(capFor(s, WED_10)).toBe(8); // day 2
    expect(capFor({ ...s, warmup_started_on: "2026-11-01" }, WED_10)).toBe(15);
    expect(capFor({ ...s, warmup_started_on: "2026-12-05" }, WED_10)).toBe(0);
    expect(capFor({ ...s, warmup_started_on: null }, WED_10)).toBe(15);
  });
});

describe("sendDue", () => {
  it("holds everything until the sequence is approved", async () => {
    const db = await seed(1);
    sender(db, "a");
    const r = await sendDue(db, { transports: { dry: new DryRunTransport() }, now: WED_10 });
    expect(r).toEqual([expect.objectContaining({ status: "held", reason: "sequence not approved at its current revision" })]);
  });

  it("sends approved mail in dry run, adds the opt-out line, advances the lead", async () => {
    const db = await seed(1);
    sender(db, "a");
    approveSequence(db, seqId(db));
    const t = new DryRunTransport();
    const [o] = await sendDue(db, { transports: { dry: t }, now: WED_10 });
    expect(o).toMatchObject({ status: "sent", sender: "a@sender.example" });
    expect(t.outbox[0]!.msg.body).toContain('reply "no" and I will not write again');
    expect(t.outbox[0]!.mime).toContain("List-Unsubscribe: <mailto:a@sender.example");
    const lead = db.prepare("SELECT stage, current_step, next_action_at, sender_id FROM leads").get();
    expect(lead).toEqual({ stage: "messaged", current_step: "s3", next_action_at: "2026-12-06T09:00:00.000Z", sender_id: "a" });
    expect((await sendDue(db, { transports: { dry: t }, now: WED_10 }))).toEqual([]); // nothing approved left
  });

  it("respects hours, caps, pool balance and transport presence", async () => {
    const db = await seed(5);
    sender(db, "a", { dailyLimit: 2 });
    sender(db, "b", { dailyLimit: 2 });
    sender(db, "c", { dailyLimit: 5, provider: "nowhere" });
    db.prepare("UPDATE senders SET status = 'paused' WHERE id = 'c'").run();
    approveSequence(db, seqId(db));
    const t = new DryRunTransport();
    expect((await sendDue(db, { transports: { dry: t }, now: new Date("2026-12-05T09:00:00Z") })).every((o) => o.status === "held")).toBe(true);
    const r = await sendDue(db, { transports: { dry: t }, now: WED_10 });
    expect(r.filter((o) => o.status === "sent")).toHaveLength(4);
    const bySender = r.filter((o) => o.status === "sent").map((o) => (o as { sender: string }).sender).sort();
    expect(bySender).toEqual(["a@sender.example", "a@sender.example", "b@sender.example", "b@sender.example"]);
    expect(r.filter((o) => o.status === "held")).toEqual([expect.objectContaining({ reason: "no inbox inside its hours with room today" })]);
  });

  it("re-checks do-not-contact at send time and skips", async () => {
    const db = await seed(1);
    sender(db, "a");
    approveSequence(db, seqId(db));
    suppress(db, "email", "p0@co0.example", "replied no");
    const [o] = await sendDue(db, { transports: { dry: new DryRunTransport() }, now: WED_10 });
    expect(o).toMatchObject({ status: "skipped", reason: "do-not-contact: replied no" });
    expect(db.prepare("SELECT status FROM messages").get()).toEqual({ status: "skipped" });
  });

  it("holds frozen leads and records failures without stopping the run", async () => {
    const db = await seed(2);
    sender(db, "a");
    approveSequence(db, seqId(db));
    db.prepare("UPDATE leads SET frozen = 1 WHERE rowid = (SELECT min(rowid) FROM leads)").run();
    const boom: EmailTransport = { name: "boom", live: false, send: async () => { throw new Error("smtp 550"); } };
    const r = await sendDue(db, { transports: { dry: boom }, now: WED_10 });
    expect(r.map((o) => o.status).sort()).toEqual(["failed", "held"]);
    expect(db.prepare("SELECT error FROM messages WHERE status = 'failed'").get()).toEqual({ error: "smtp 550" });
  });

  it("needs a new approval after the sequence changes", async () => {
    const db = await seed(1);
    sender(db, "a");
    const id = seqId(db);
    const rev = approveSequence(db, id);
    db.prepare("UPDATE sequences SET steps = '[]', revision = revision + 1 WHERE id = ?").run(id);
    expect((await sendDue(db, { transports: { dry: new DryRunTransport() }, now: WED_10 }))[0]).toMatchObject({ status: "held" });
    expect(() => approveSequence(db, id, rev)).toThrow(/revision/);
  });
});
