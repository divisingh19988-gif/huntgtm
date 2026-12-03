import { describe, expect, it } from "vitest";
import { openDb, suppress } from "@huntgtm/core";
import { parseHeadline, storeEngagers } from "./engagers.ts";

describe("parseHeadline", () => {
  it("reads title and company in English and German", () => {
    expect(parseHeadline("Head of Growth at Acme GmbH")).toEqual({ title: "Head of Growth", company: "Acme GmbH" });
    expect(parseHeadline("CFO @ Beta | Ex-Gamma")).toEqual({ title: "CFO", company: "Beta" });
    expect(parseHeadline("Leiterin Finanzen bei Delta AG")).toEqual({ title: "Leiterin Finanzen", company: "Delta AG" });
    expect(parseHeadline("Helping founders grow")).toEqual({ title: "Helping founders grow", company: null });
  });
});

describe("storeEngagers", () => {
  it("creates people and person signals, comments stronger, competitor posts stronger, dedup, do-not-contact", () => {
    const db = openDb(":memory:");
    suppress(db, "company", "Blocked GmbH", "former employer");
    const post = "https://www.linkedin.com/posts/rival_pricing-activity-7270000000000000000-abcd";
    const engagers = [
      { name: "Mara Klein", headline: "Head of Growth at Acme GmbH", profileUrl: "https://www.linkedin.com/in/mara/", kind: "comment" as const },
      { name: "Tom Lee", headline: "Founder", profileUrl: "https://linkedin.com/in/tom", kind: "reaction" as const },
      { name: "Bo", headline: "CFO at Blocked GmbH", profileUrl: "https://linkedin.com/in/bo", kind: "reaction" as const },
    ];
    expect(storeEngagers(db, engagers, { postUrl: post, competitor: "Rival" })).toEqual({ people: 2, signals: 2, noCompany: 1, suppressed: 1 });
    expect(storeEngagers(db, engagers, { postUrl: post, competitor: "Rival" }).signals).toBe(0);
    const sig = db.prepare("SELECT summary, strength, evidence_url, account_id IS NOT NULL AS hasAccount FROM signals ORDER BY strength DESC").all();
    expect(sig).toEqual([
      { summary: "Mara Klein (Acme GmbH) commented on Rival's LinkedIn post", strength: 0.8, evidence_url: post, hasAccount: 1 },
      { summary: "Tom Lee reacted to Rival's LinkedIn post", strength: 0.7, evidence_url: post, hasAccount: 0 },
    ]);
    expect(db.prepare("SELECT title, linkedin_url FROM people WHERE full_name = 'Mara Klein'").get()).toEqual({ title: "Head of Growth", linkedin_url: "linkedin.com/in/mara" });
  });
});
