import { describe, expect, it } from "vitest";
import { importPeopleCsv, openDb, suppressedReason, WorkspaceConfigSchema, type Db } from "@huntgtm/core";
import { DryRunTransport, type InboundEmail } from "@huntgtm/channels";
import { approveMessage, buildQueue, listQueue } from "./queue.ts";
import { addEmailSender, approveSequence, sendDue } from "./send.ts";
import { classifyReply, decideReply, draftDueFollowups, ingestReplies, listReplies } from "./replies.ts";

const WED_10 = new Date("2026-12-02T09:00:00Z");
const config = WorkspaceConfigSchema.parse({
  name: "S", offer: "We help finance teams close faster.", personas: [{ name: "Finance", titles: ["CFO"] }],
  markets: { countries: ["DE"] }, sender: { name: "Sam" }, bookingLink: "https://cal.example/sam",
});

/** One person, first email sent (dry run). */
async function sent(): Promise<{ db: Db; t: DryRunTransport }> {
  const db = openDb(":memory:");
  importPeopleCsv(db, "Name,Email,Title,Company,Country\nClara Berg,clara@beta.example,CFO,Beta GmbH,DE", { source: "t" });
  db.prepare("INSERT INTO signals (id, dedup_key, type, account_id, summary, evidence_url, strength, observed_at) SELECT 's', 'k', 'hiring', id, 'Beta GmbH is hiring: Head of Accounting', 'https://jobs.example/b', 0.9, '2026-12-01T00:00:00Z' FROM accounts").run();
  await buildQueue(db, config, { llm: null, now: WED_10 });
  approveMessage(db, listQueue(db)[0]!.id);
  approveSequence(db, (db.prepare("SELECT id FROM sequences").get() as { id: string }).id);
  addEmailSender(db, { id: "a", label: "Sam", address: "sam@sender.example", provider: "dry", timezone: "Europe/Berlin", dailyLimit: 20 });
  const t = new DryRunTransport();
  await sendDue(db, { transports: { dry: t }, now: WED_10 });
  return { db, t };
}
const mail = (body: string, o: Partial<InboundEmail> = {}): InboundEmail => ({
  providerId: `gmail:${Math.random()}`, from: "clara@beta.example", subject: "Re: Beta GmbH, a quick question", body, receivedAt: "2026-12-03T08:00:00Z", ...o,
});
const lead = (db: Db) => db.prepare("SELECT stage, frozen, next_action_at FROM leads").get() as { stage: string; frozen: number; next_action_at: string | null };

describe("classifyReply", () => {
  it.each([
    ["I am out of the office until Monday.", "out_of_office"],
    ["Ich bin im Urlaub bis 10.12.", "out_of_office"],
    ["Please unsubscribe me.", "rejection"],
    ["Kein Interesse, danke.", "rejection"],
    ["no", "rejection"],
    ["Happy to talk, send me your calendar link.", "meeting_intent"],
    ["Gerne, lassen Sie uns einen Termin finden.", "meeting_intent"],
    ["Please reach out to Tom, he is the right person.", "referral"],
    ["Not right now, maybe next quarter.", "relevant_later"],
    ["We already use another tool for that.", "objection"],
    ["How long does setup take?", "question"],
    ["Thanks for your application, can you send your CV?", "interview"],
    ["Noted.", "other"],
  ])("%s -> %s", (text, cls) => expect(classifyReply(text)).toBe(cls));
});

describe("ingestReplies", () => {
  it("freezes on a real reply, drafts an answer with the booking link, ignores strangers and duplicates", async () => {
    const { db } = await sent();
    const m = mail("Sounds interesting, let's talk next week.");
    const r = await ingestReplies(db, [m, m, mail("hi", { from: "stranger@x.example" })], config, { now: WED_10 });
    expect(r).toEqual({ stored: 1, duplicates: 1, unmatched: ["stranger@x.example"], byClass: { meeting_intent: 1 } });
    expect(lead(db)).toMatchObject({ stage: "replied", frozen: 1 });
    const [item] = listReplies(db);
    expect(item).toMatchObject({ person: "Clara Berg", class: "meeting_intent" });
    expect(item!.draft).toContain("https://cal.example/sam");
  });

  it("out of office only delays; opt-out suppresses for good and kills pending drafts", async () => {
    const { db } = await sent();
    const before = lead(db).next_action_at!;
    await ingestReplies(db, [mail("Out of office until 10 Dec.")], config, { now: WED_10 });
    expect(lead(db)).toMatchObject({ stage: "messaged", frozen: 0 });
    expect(lead(db).next_action_at! > before).toBe(true);
    expect(listReplies(db)).toEqual([]);

    await ingestReplies(db, [mail("Please remove me from your list.")], config, { now: WED_10 });
    expect(lead(db)).toMatchObject({ stage: "skipped", frozen: 1, next_action_at: null });
    expect(suppressedReason(db, { email: "clara@beta.example" })).toMatch(/^replied: /);
  });
});

describe("decideReply", () => {
  it("send creates an approved answer that goes out in the same thread despite the freeze", async () => {
    const { db, t } = await sent();
    await ingestReplies(db, [mail("Happy to talk.")], config, { now: WED_10 });
    const id = listReplies(db)[0]!.id;
    decideReply(db, id, "booking_link", { bookingLink: config.bookingLink, now: WED_10 });
    expect(listReplies(db)).toEqual([]);
    const out = await sendDue(db, { transports: { dry: t }, now: WED_10 });
    expect(out).toEqual([expect.objectContaining({ status: "sent", sender: "sam@sender.example" })]);
    const sentReply = t.outbox.at(-1)!.msg;
    expect(sentReply.subject).toBe("Re: Beta GmbH, a quick question");
    expect(sentReply.body).toContain("https://cal.example/sam");
    expect(sentReply.body).not.toContain('reply "no"');
    expect(lead(db)).toMatchObject({ stage: "replied", frozen: 1 });
    expect(() => decideReply(db, id, "dismiss")).toThrow(/already decided/);
  });

  it("refuses to send a draft that still has its placeholder", async () => {
    const { db } = await sent();
    await ingestReplies(db, [mail("How long does setup take?")], config, { now: WED_10 });
    expect(() => decideReply(db, listReplies(db)[0]!.id, "send")).toThrow(/placeholder/);
    decideReply(db, listReplies(db)[0]!.id, "send", { text: "Hi Clara,\n\nAbout a week.\n\nSam" });
  });

  it("snooze unfreezes later, meeting_booked logs an event, opt_out suppresses", async () => {
    const a = await sent();
    await ingestReplies(a.db, [mail("Maybe next quarter.")], config, { now: WED_10 });
    decideReply(a.db, listReplies(a.db)[0]!.id, "snooze", { days: 60, now: WED_10 });
    expect(lead(a.db)).toEqual({ stage: "followed_up", frozen: 0, next_action_at: "2027-01-31T09:00:00.000Z" });

    const b = await sent();
    await ingestReplies(b.db, [mail("Happy to talk.")], config, { now: WED_10 });
    decideReply(b.db, listReplies(b.db)[0]!.id, "meeting_booked", { now: WED_10 });
    expect(lead(b.db).stage).toBe("meeting_booked");
    expect(b.db.prepare("SELECT kind FROM events").get()).toEqual({ kind: "meeting" });

    const c = await sent();
    await ingestReplies(c.db, [mail("What does it cost?")], config, { now: WED_10 });
    decideReply(c.db, listReplies(c.db)[0]!.id, "opt_out");
    expect(suppressedReason(c.db, { email: "clara@beta.example" })).toBe("opt-out decided on a reply");
  });
});

describe("draftDueFollowups", () => {
  it("drafts the next step once the wait is over, once, and never for frozen leads", async () => {
    const { db } = await sent();
    expect(await draftDueFollowups(db, config, { llm: null, now: WED_10 })).toBe(0); // wait not over
    const later = new Date("2026-12-07T09:00:00Z");
    expect(await draftDueFollowups(db, config, { llm: null, now: later })).toBe(1);
    expect(await draftDueFollowups(db, config, { llm: null, now: later })).toBe(0);
    const q = listQueue(db);
    expect(q).toHaveLength(1);
    expect(q[0]!.whyNow).toMatch(/^follow-up 1 after no reply/);
    expect(q[0]!.issues).toEqual([]);
  });
});
