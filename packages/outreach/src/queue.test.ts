import { describe, expect, it } from "vitest";
import { importPeopleCsv, openDb, suppress, WorkspaceConfigSchema, type Db } from "@huntgtm/core";
import type { Llm } from "@huntgtm/writer";
import { approveMessage, buildQueue, editMessage, listQueue, resolveMessageId, skipMessage } from "./queue.ts";

const NOW = new Date("2026-12-02T12:00:00Z");
const config = WorkspaceConfigSchema.parse({
  name: "Sales",
  offer: "Acme Close helps finance teams close the books in three days.",
  personas: [{ name: "Finance", titles: ["CFO", "Head of Finance"] }],
  markets: { countries: ["DE"] },
  sender: { name: "Sam" },
});

function seed(): Db {
  const db = openDb(":memory:");
  importPeopleCsv(
    db,
    `Name,Email,Title,Company,Country
Clara CFO,clara@beta.example,CFO,Beta GmbH,DE
Otto Ops,otto@beta.example,Office Manager,Beta GmbH,DE
Nina NoEmail,,Head of Finance,Beta GmbH,DE
Bob Blocked,bob@gamma.example,CFO,Gamma AG,DE
Quiet Quinn,quinn@delta.example,CFO,Delta AG,DE`.replace("Nina NoEmail,,", "Nina NoEmail,,"),
    { source: "test" },
  );
  // Nina needs an identity to import: give her a LinkedIn URL directly
  db.prepare("INSERT INTO people (id, account_id, full_name, title, linkedin_url) SELECT 'nina', id, 'Nina NoEmail', 'Head of Finance', 'linkedin.com/in/nina' FROM accounts WHERE name = 'Beta GmbH'").run();
  const sig = db.prepare(
    "INSERT INTO signals (id, dedup_key, type, account_id, summary, evidence_url, strength, observed_at) SELECT ?, ?, 'hiring', id, ?, ?, 0.9, '2026-12-01T00:00:00Z' FROM accounts WHERE name = ?",
  );
  sig.run("s1", "k1", "Beta GmbH is hiring: Head of Accounting", "https://jobs.example/beta", "Beta GmbH");
  sig.run("s2", "k2", "Gamma AG raised EUR 5M (seed)", "https://news.example/gamma", "Gamma AG");
  suppress(db, "company", "Gamma AG", "asked not to be contacted");
  return db;
}

const llm: Llm = async (prompt) => {
  const company = /at ([^\n]+)\n/.exec(prompt)?.[1] ?? "";
  return JSON.stringify({
    subject: "month end at beta",
    body: `Hi Clara,\n\nSaw ${company} is hiring a Head of Accounting. Teams usually hire for that when month end starts taking two weeks. Acme Close gets finance teams to a three day close without adding headcount, and we work with German GmbHs like yours.\n\nIs closing faster on your list for next quarter?\n\nSam`,
  });
};

describe("buildQueue", () => {
  it("queues the best fits with a draft each and explains every skip", async () => {
    const db = seed();
    const r = await buildQueue(db, config, { llm, limit: 10, now: NOW });
    expect(r.queued.map((q) => q.person)).toEqual(["Clara CFO"]);
    expect(r.queued[0]).toMatchObject({ company: "Beta GmbH", tier: "hot", writer: "llm" });
    const reasons = Object.fromEntries(r.skipped.map((s) => [s.person, s.reason]));
    expect(reasons["Bob Blocked"]).toBe("do-not-contact: asked not to be contacted");
    expect(reasons["Nina NoEmail"]).toBe("no email");
    expect(reasons["Otto Ops"]).toBe("watching (34)");
    expect(reasons["Quiet Quinn"]).toBeUndefined(); // no signal at Delta, never considered
    expect(r.considered).toBe(4);
  });

  it("does not queue the same person twice", async () => {
    const db = seed();
    await buildQueue(db, config, { llm, now: NOW });
    expect((await buildQueue(db, config, { llm, now: NOW })).queued).toEqual([]);
  });

  it("falls back to the template without a model", async () => {
    const db = seed();
    const r = await buildQueue(db, config, { llm: null, now: NOW });
    expect(r.queued[0]?.writer).toBe("template");
  });
});

describe("review", () => {
  it("lists drafts with why-now, score and reasons", async () => {
    const db = seed();
    await buildQueue(db, config, { llm, now: NOW });
    const [item] = listQueue(db);
    expect(item).toMatchObject({ person: "Clara CFO", company: "Beta GmbH", tier: "hot", writer: "llm", issues: [] });
    expect(item!.whyNow).toBe("Beta GmbH is hiring: Head of Accounting (https://jobs.example/beta)");
    expect(item!.reasons[0]).toBe('Title matches persona "Finance"');
  });

  it("approves, edits and skips with revision checks", async () => {
    const db = seed();
    await buildQueue(db, config, { llm, now: NOW });
    const id = listQueue(db)[0]!.id;
    expect(resolveMessageId(db, id.slice(0, 8))).toBe(id);

    // edit that breaks a rule blocks approval
    const bad = editMessage(db, id, { body: "Hi Clara, quick call? — Sam" });
    expect(bad.issues.map((i) => i.rule)).toEqual(expect.arrayContaining(["no-dashes", "cliche"]));
    expect(() => approveMessage(db, id)).toThrow(/still breaks writing rules/);

    // stale revision is refused
    expect(() => approveMessage(db, id, 1)).toThrow(/revision/);

    const good = editMessage(db, id, {
      body: "Hi Clara,\n\nSaw Beta GmbH is hiring a Head of Accounting. That hire usually means month end has become slow. Acme Close gets finance teams to a three day close without extra headcount, and setup takes a week.\n\nIs a faster close a priority for next quarter?\n\nSam",
    });
    expect(good.issues).toEqual([]);
    approveMessage(db, id, good.revision, NOW);
    expect(db.prepare("SELECT status, approved_at, writer FROM messages WHERE id = ?").get(id)).toEqual({
      status: "approved", approved_at: NOW.toISOString(), writer: "you",
    });
    expect(listQueue(db)).toEqual([]);
    expect(() => skipMessage(db, id, "late")).toThrow(/not a draft/);
  });

  it("skipping marks the lead skipped", async () => {
    const db = seed();
    await buildQueue(db, config, { llm, now: NOW });
    const id = listQueue(db)[0]!.id;
    skipMessage(db, id, "not a fit right now");
    expect(db.prepare("SELECT m.status, m.skip_reason, l.stage FROM messages m JOIN leads l ON l.id = m.lead_id WHERE m.id = ?").get(id)).toEqual({
      status: "skipped", skip_reason: "not a fit right now", stage: "skipped",
    });
  });

  it("rejects bad and unknown ids", () => {
    const db = seed();
    expect(() => resolveMessageId(db, "zz; drop")).toThrow(/not a message id/);
    expect(() => resolveMessageId(db, "abcd1234")).toThrow(/not found/);
  });
});
