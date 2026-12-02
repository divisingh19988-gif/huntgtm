import { describe, it, expect } from "vitest";
import { jobHash, dedupe } from "./dedup.ts";
import { type RawJob } from "./types.ts";

function job(over: Partial<RawJob>): RawJob {
  return {
    title: "Backend Engineer", company: "Acme", location: "Berlin",
    country: "DE", url: "", applyUrl: "", description: "", employmentType: "",
    source: "x", postedAt: "", salaryMin: null, salaryMax: null,
    currency: "", lang: "", ...over,
  };
}

describe("jobHash", () => {
  it("is stable across whitespace and case differences", () => {
    expect(jobHash(job({ company: "Acme", title: "Backend Engineer", location: "Berlin" })))
      .toBe(jobHash(job({ company: "  acme ", title: "backend  engineer", location: "BERLIN" })));
  });
  it("differs when the identity triple differs", () => {
    expect(jobHash(job({ title: "Backend Engineer" })))
      .not.toBe(jobHash(job({ title: "Frontend Engineer" })));
  });
});

describe("dedupe", () => {
  it("collapses duplicates and keeps the richest record", () => {
    const thin = job({ source: "greenhouse", description: "short" });
    const rich = job({ source: "recruitee", description: "x".repeat(500), salaryMin: 60000, salaryMax: 80000, currency: "EUR" });
    const out = dedupe([thin, rich]);
    expect(out).toHaveLength(1);
    expect(out[0]?.source).toBe("recruitee");
  });
  it("keeps genuinely distinct jobs", () => {
    const a = job({ title: "Backend Engineer" });
    const b = job({ title: "Data Scientist" });
    expect(dedupe([a, b])).toHaveLength(2);
  });
});
