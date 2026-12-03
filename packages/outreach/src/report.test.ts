import { describe, expect, it } from "vitest";
import { importPeopleCsv, openDb, WorkspaceConfigSchema } from "@huntgtm/core";
import type { Llm } from "@huntgtm/writer";
import { buildQueue, type Step } from "./queue.ts";
import { normalCdf, twoProportionP, variantReport } from "./report.ts";

describe("statistics", () => {
  it("normal CDF and two-proportion test match known values", () => {
    expect(normalCdf(0)).toBeCloseTo(0.5, 6);
    expect(normalCdf(1.96)).toBeCloseTo(0.975, 3);
    expect(twoProportionP(10, 100, 10, 100)).toBeCloseTo(1, 6);
    expect(twoProportionP(30, 100, 10, 100)).toBeCloseTo(0.000365, 4); // z = 3.56
    expect(twoProportionP(1, 0, 1, 10)).toBe(1);
  });
});

describe("A/B variants", () => {
  const config = WorkspaceConfigSchema.parse({ name: "S", offer: "We help finance teams.", personas: [{ name: "F", titles: ["CFO"] }], sender: { name: "Sam" } });
  const steps: Step[] = [{ id: "s1", kind: "email", step: "first", next: null, variants: ["lead with the hiring signal", "lead with a question about month end"] }];

  it("alternates leads between variants and tells the writer the angle", async () => {
    const db = openDb(":memory:");
    importPeopleCsv(db, "Name,Email,Title,Company\n" + Array.from({ length: 4 }, (_, i) => `P${i},p${i}@c${i}.example,CFO,C${i}`).join("\n"), { source: "t" });
    db.prepare("INSERT INTO signals (id, dedup_key, type, account_id, summary, evidence_url, strength, observed_at) SELECT 's'||id, 'k'||id, 'hiring', id, name||' is hiring', 'https://x.example', 0.9, '2026-12-01T00:00:00Z' FROM accounts").run();
    const angles: string[] = [];
    const llm: Llm = async (p) => {
      angles.push(/Angle for this version: (.+)/.exec(p)?.[1] ?? "");
      return "not json"; // falls back to the template; the angle was still sent
    };
    await buildQueue(db, config, { llm, now: new Date("2026-12-02T00:00:00Z"), sequenceName: "ab", steps, limit: 4 });
    expect((db.prepare("SELECT variant FROM leads ORDER BY rowid").all() as { variant: string }[]).map((r) => r.variant)).toEqual(["A", "B", "A", "B"]);
    expect(new Set(angles)).toEqual(new Set(steps[0]!.kind === "email" ? (steps[0] as { variants: string[] }).variants : []));
  });

  it("reports rates and a verdict, and says when it is too early", () => {
    const db = openDb(":memory:");
    db.prepare("INSERT INTO sequences (id, name, steps) VALUES ('q', 'ab', '[]')").run();
    let n = 0;
    const add = (variant: string, replied: boolean, meeting = false) => {
      const i = n++;
      db.prepare("INSERT INTO people (id, full_name, email) VALUES (?, ?, ?)").run(`p${i}`, `P${i}`, `p${i}@x.example`);
      db.prepare("INSERT INTO leads (id, person_id, sequence_id, variant, stage) VALUES (?, ?, 'q', ?, ?)").run(`l${i}`, `p${i}`, variant, meeting ? "meeting_booked" : replied ? "replied" : "messaged");
      db.prepare("INSERT INTO messages (id, lead_id, step_id, channel, kind, body, why_now, status) VALUES (?, ?, 's1', 'email', 'email', 'b', 'w', 'sent')").run(`m${i}`, `l${i}`);
      if (replied) db.prepare("INSERT INTO replies (id, person_id, channel, provider_id, body, received_at, class) VALUES (?, ?, 'email', ?, 'x', 'now', 'question')").run(`r${i}`, `p${i}`, `pr${i}`);
    };
    for (let i = 0; i < 5; i++) add("A", i < 2);
    for (let i = 0; i < 5; i++) add("B", false);
    expect(variantReport(db, "ab")!.comparison!.verdict).toBe("too early: fewer than 30 contacted in a variant");
    for (let i = 0; i < 95; i++) add("A", i < 28, i < 5);
    for (let i = 0; i < 95; i++) add("B", i < 10);
    const r = variantReport(db, "ab")!;
    expect(r.variants.map((v) => [v.variant, v.contacted, v.replied, v.meetings])).toEqual([["A", 100, 30, 5], ["B", 100, 10, 0]]);
    expect(r.comparison).toMatchObject({ leader: "A", runnerUp: "B", verdict: "A wins on replies (95% confidence)" });
    expect(variantReport(db, "nope")).toBeNull();
  });
});
