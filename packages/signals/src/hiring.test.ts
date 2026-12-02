import { describe, expect, it } from "vitest";
import { openDb, suppress } from "@huntgtm/core";
import { hiringSignals, matchRole, normCompany, storeSignals } from "./hiring.ts";
import type { RawJob } from "./jobs/types.ts";

const NOW = new Date("2026-12-02T12:00:00Z");
const job = (o: Partial<RawJob>): RawJob => ({
  title: "GTM Engineer",
  company: "Acme GmbH",
  location: "Berlin",
  country: "DE",
  url: "https://jobs.example/acme/1",
  applyUrl: "",
  description: "Build outbound systems.",
  employmentType: "",
  source: "test",
  postedAt: "2026-11-30T00:00:00Z",
  salaryMin: null,
  salaryMax: null,
  currency: "",
  lang: "",
  ...o,
});

describe("matchRole", () => {
  it("needs every word of the phrase as a whole word", () => {
    expect(matchRole("Senior GTM Engineer (m/w/d)", ["gtm engineer"])).toBe("gtm engineer");
    expect(matchRole("Engineer, GTM Systems", ["gtm engineer"])).toBe("gtm engineer");
    expect(matchRole("GTM Lead", ["gtm engineer"])).toBeNull();
    expect(matchRole("Programmatic Engineer", ["gtm engineer"])).toBeNull();
    expect(matchRole("Head of Growth", ["", "growth"])).toBe("growth");
  });
});

describe("hiringSignals", () => {
  const opts = { rolePhrases: ["gtm engineer", "head of growth"], now: NOW, maxAgeDays: 30 };

  it("groups postings per company with evidence and a why-now summary", () => {
    const out = hiringSignals(
      [
        job({}),
        job({ title: "Founding GTM Engineer", url: "https://jobs.example/acme/2", postedAt: "2026-12-01T00:00:00Z" }),
        job({ company: "ACME gmbh", url: "https://jobs.example/acme/1" }),
        job({ company: "Beta AG", title: "Head of Growth", url: "https://jobs.example/beta/1" }),
      ],
      opts,
    );
    expect(out).toHaveLength(2);
    const acme = out.find((s) => s.company === "Acme GmbH")!;
    expect(acme.payload.postings).toHaveLength(2);
    expect(acme.evidenceUrl).toBe("https://jobs.example/acme/2");
    expect(acme.summary).toBe("Acme GmbH is hiring: Founding GTM Engineer (+1 more matching role)");
    expect(acme.strength).toBeGreaterThan(out.find((s) => s.company === "Beta AG")!.strength);
  });

  it("drops stale, non-matching, url-less and company-less postings", () => {
    const out = hiringSignals(
      [
        job({ postedAt: "2026-09-01T00:00:00Z" }),
        job({ title: "Office Manager", url: "u2" }),
        job({ url: "" }),
        job({ company: "  ", url: "u3" }),
      ],
      opts,
    );
    expect(out).toEqual([]);
  });

  it("keeps undated postings at lower strength", () => {
    const [undated] = hiringSignals([job({ postedAt: "" })], opts);
    const [dated] = hiringSignals([job({})], opts);
    expect(undated!.strength).toBeLessThan(dated!.strength);
  });

  it("caps evidence at maxEvidence", () => {
    const many = Array.from({ length: 8 }, (_, i) => job({ url: `https://jobs.example/acme/${i}` }));
    const [s] = hiringSignals(many, { ...opts, maxEvidence: 5 });
    expect(s!.payload.postings).toHaveLength(5);
    expect(s!.strength).toBeLessThanOrEqual(1);
  });

  it("gives a stable dedup key for the same postings", () => {
    const a = hiringSignals([job({})], opts)[0]!.dedupKey;
    const b = hiringSignals([job({ description: "changed" })], opts)[0]!.dedupKey;
    const c = hiringSignals([job({ url: "https://jobs.example/acme/new" })], opts)[0]!.dedupKey;
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });
});

describe("hiringSignals market filter", () => {
  it("drops postings in other known countries, keeps unknown ones", () => {
    const out = hiringSignals(
      [
        job({ company: "Berlin Co", country: "", location: "Berlin", url: "https://jobs.example/b" }),
        job({ company: "London Co", country: "", location: "London", url: "https://jobs.example/l" }),
        job({ company: "Remote Co", country: "", location: "Remote", url: "https://jobs.example/r" }),
      ],
      { rolePhrases: ["gtm engineer"], now: NOW, countries: ["DE"] },
    );
    expect(out.map((s) => s.company).sort()).toEqual(["Berlin Co", "Remote Co"]);
    expect(out.find((s) => s.company === "Berlin Co")!.payload.country).toBe("DE");
    expect(out.find((s) => s.company === "Remote Co")!.payload.country).toBe("");
  });
});

describe("hiringSignals keyword exclusions", () => {
  it("drops titles containing an excluded keyword", () => {
    const out = hiringSignals(
      [
        job({ title: "Praktikum Marketing & Growth (m/w/d)", company: "Kluuu", url: "https://jobs.example/k" }),
        job({ title: "Werkstudent:in - Growth Marketing", company: "Nu", url: "https://jobs.example/n" }),
        job({ title: "Head of Growth", company: "Real Co", url: "https://jobs.example/r" }),
      ],
      { rolePhrases: ["growth"], now: NOW, excludeKeywords: ["Werkstudent", "praktikum", " "] },
    );
    expect(out.map((s) => s.company)).toEqual(["Real Co"]);
  });
});

describe("storeSignals", () => {
  it("creates one account per company, dedups re-runs, skips suppressed companies", () => {
    const db = openDb(":memory:");
    suppress(db, "company", "Blocked Ltd", "former employer");
    const drafts = hiringSignals(
      [job({}), job({ company: "Blocked Ltd", url: "https://jobs.example/blocked/1" })],
      { rolePhrases: ["gtm engineer"], now: NOW },
    );
    expect(storeSignals(db, drafts)).toEqual({ inserted: 1, duplicate: 0, suppressed: ["Blocked Ltd"] });
    expect(storeSignals(db, drafts)).toEqual({ inserted: 0, duplicate: 1, suppressed: ["Blocked Ltd"] });

    const more = hiringSignals([job({ company: "acme gmbh", url: "https://jobs.example/acme/9" })], {
      rolePhrases: ["gtm engineer"], now: NOW,
    });
    storeSignals(db, more);
    expect(db.prepare("SELECT count(*) AS n FROM accounts").get()).toEqual({ n: 1 });
    expect(db.prepare("SELECT count(*) AS n FROM signals").get()).toEqual({ n: 2 });
    expect(normCompany("Acme GmbH")).toBe("acme gmbh");
  });
});
