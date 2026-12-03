import { describe, expect, it } from "vitest";
import { importPeopleCsv, openDb, WorkspaceConfigSchema, type Db } from "@huntgtm/core";
import type { CallbackTap } from "@huntgtm/channels";
import { buildQueue, editMessage, listQueue } from "./queue.ts";
import { buildDigest, formatDigest, processTaps, pushDrafts } from "./notify.ts";

const NOW = new Date("2026-12-02T09:00:00Z");
const config = WorkspaceConfigSchema.parse({ name: "S", offer: "We help finance teams close faster.", personas: [{ name: "F", titles: ["CFO"] }], sender: { name: "Sam" } });

async function seed(n = 2): Promise<Db> {
  const db = openDb(":memory:");
  importPeopleCsv(db, "Name,Email,Title,Company\n" + Array.from({ length: n }, (_, i) => `P${i},p${i}@c${i}.example,CFO,C${i}`).join("\n"), { source: "t" });
  db.prepare("INSERT INTO signals (id, dedup_key, type, account_id, summary, evidence_url, strength, observed_at) SELECT 's'||id, 'k'||id, 'hiring', id, name||' is hiring: CFO', 'https://x.example/'||id, 0.9, '2026-12-01T00:00:00Z' FROM accounts").run();
  await buildQueue(db, config, { llm: null, now: NOW, limit: n });
  return db;
}
function fakeBot(taps: CallbackTap[] = []) {
  const sent: { chat: string; text: string; buttons: { text: string; data: string }[] }[] = [];
  const answers: string[] = [];
  return {
    sent, answers,
    send: async (chat: string, text: string, buttons: { text: string; data: string }[] = []) => { sent.push({ chat, text, buttons }); },
    taps: async (offset: number) => taps.filter((t) => t.updateId >= offset),
    answer: async (_id: string, text: string) => { answers.push(text); },
  };
}

describe("pushDrafts", () => {
  it("pushes each draft once with Approve and Skip; drafts with rule problems only get Skip", async () => {
    const db = await seed(2);
    const bad = listQueue(db)[1]!.id;
    editMessage(db, bad, { body: "quick call? — Sam" });
    const bot = fakeBot();
    expect(await pushDrafts(db, bot, "42", { now: NOW })).toBe(2);
    expect(await pushDrafts(db, bot, "42", { now: NOW })).toBe(0);
    const good = bot.sent.find((s) => s.buttons.length === 2)!;
    expect(good.text).toContain("Why now: C");
    expect(good.buttons.map((b) => b.text)).toEqual(["Approve", "Skip"]);
    expect(bot.sent.find((s) => s.buttons.length === 1)!.text).toContain("Fix before approving");
  });
});

describe("processTaps", () => {
  it("applies taps from your chat only, keeps the offset, never sends", async () => {
    const db = await seed(2);
    const [a, b] = listQueue(db).map((q) => q.id.slice(0, 8));
    const taps: CallbackTap[] = [
      { updateId: 10, callbackId: "c1", chatId: "42", data: `a:${a}` },
      { updateId: 11, callbackId: "c2", chatId: "999", data: `a:${b}` }, // someone else's chat
      { updateId: 12, callbackId: "c3", chatId: "42", data: `s:${b}` },
      { updateId: 13, callbackId: "c4", chatId: "42", data: "rm -rf" },
    ];
    const bot = fakeBot(taps);
    expect(await processTaps(db, bot, "42", NOW)).toEqual({ approved: 1, skipped: 1, ignored: 2, errors: [] });
    expect(db.prepare("SELECT status FROM messages ORDER BY status").all()).toEqual([{ status: "approved" }, { status: "skipped" }]);
    expect(db.prepare("SELECT value FROM kv WHERE key = 'telegram.offset'").get()).toEqual({ value: "14" });
    expect(await processTaps(db, bot, "42", NOW)).toEqual({ approved: 0, skipped: 0, ignored: 0, errors: [] });
  });

  it("reports drafts that are gone or break rules", async () => {
    const db = await seed(1);
    const id = listQueue(db)[0]!.id;
    editMessage(db, id, { body: "quick call? — Sam" });
    const bot = fakeBot([{ updateId: 1, callbackId: "c", chatId: "42", data: `a:${id.slice(0, 8)}` }, { updateId: 2, callbackId: "d", chatId: "42", data: "a:deadbeef" }]);
    const r = await processTaps(db, bot, "42", NOW);
    expect(r.approved).toBe(0);
    expect(r.errors).toEqual([expect.stringContaining("still breaks writing rules"), "deadbeef: draft no longer waiting"]);
  });
});

describe("digest", () => {
  it("counts what needs you", async () => {
    const db = await seed(2);
    db.prepare("INSERT INTO senders (id, channel, label, address, provider, timezone, daily_limit, status, paused_reason) VALUES ('x','email','x','me@x.example','gmail','Europe/Berlin',10,'paused','DNS: no SPF record')").run();
    const d = buildDigest(db, new Date());
    expect(d).toMatchObject({ newSignals: { hiring: 2 }, draftsWaiting: 2, approvedUnsent: 0, repliesWaiting: 0 });
    const text = formatDigest(d, "me");
    expect(text).toContain("Needs you: 0 replies, 2 drafts to review");
    expect(text).toContain("Paused: me@x.example (DNS: no SPF record)");
  });
});
