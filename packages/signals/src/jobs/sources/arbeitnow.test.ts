import { describe, it, expect } from "vitest";
import { mapArbeitnowItemToRawJob } from "./arbeitnow.ts";

// Inline fixture shaped exactly like the real Arbeitnow API response.
const fixture = {
  data: [
    {
      slug: "software-engineer-at-acme-corp-123456",
      company_name: "Acme Corp",
      title: "Software Engineer",
      description: "<p>Join our team and build great things.</p>",
      remote: true,
      url: "https://www.arbeitnow.com/jobs/acme-corp/software-engineer-123456",
      tags: ["typescript", "react"],
      job_types: ["full-time"],
      location: "Berlin, Germany",
      created_at: 1700000000,
    },
    {
      slug: "designer-at-beta-inc-789012",
      company_name: "Beta Inc",
      title: "UX Designer",
      description: "<p>Design user experiences.</p>",
      remote: false,
      url: "https://www.arbeitnow.com/jobs/beta-inc/designer-789012",
      tags: ["figma"],
      job_types: [],
      location: "Munich, Germany",
      created_at: 1710000000,
    },
    {
      slug: "no-salary-job",
      company_name: "Gamma Ltd",
      title: "Data Analyst",
      description: "Analyse data.",
      remote: false,
      url: "https://www.arbeitnow.com/jobs/gamma-ltd/data-analyst",
      tags: [],
      job_types: ["part-time", "contract"],
      location: "Hamburg",
      created_at: 0,
    },
  ],
};

describe("mapArbeitnowItemToRawJob", () => {
  it("maps title and company correctly", () => {
    const item = fixture.data[0]!;
    const result = mapArbeitnowItemToRawJob(item);
    expect(result.title).toBe("Software Engineer");
    expect(result.company).toBe("Acme Corp");
  });

  it("maps url and applyUrl to the item url", () => {
    const item = fixture.data[0]!;
    const result = mapArbeitnowItemToRawJob(item);
    expect(result.url).toBe(item.url);
    expect(result.applyUrl).toBe(item.url);
  });

  it("maps employmentType from job_types[0]", () => {
    const item = fixture.data[0]!;
    const result = mapArbeitnowItemToRawJob(item);
    expect(result.employmentType).toBe("full-time");
  });

  it("maps employmentType to empty string when job_types is empty", () => {
    const item = fixture.data[1]!;
    const result = mapArbeitnowItemToRawJob(item);
    expect(result.employmentType).toBe("");
  });

  it("uses only job_types[0] even when multiple types present", () => {
    const item = fixture.data[2]!;
    const result = mapArbeitnowItemToRawJob(item);
    expect(result.employmentType).toBe("part-time");
  });

  it("converts created_at unix seconds to ISO string", () => {
    const item = fixture.data[0]!;
    const result = mapArbeitnowItemToRawJob(item);
    expect(result.postedAt).toBe(new Date(1700000000 * 1000).toISOString());
  });

  it("sets postedAt to empty string when created_at is 0", () => {
    const item = fixture.data[2]!;
    const result = mapArbeitnowItemToRawJob(item);
    expect(result.postedAt).toBe("");
  });

  it("sets salary fields to null and currency to empty", () => {
    const item = fixture.data[0]!;
    const result = mapArbeitnowItemToRawJob(item);
    expect(result.salaryMin).toBeNull();
    expect(result.salaryMax).toBeNull();
    expect(result.currency).toBe("");
  });

  it("sets source to arbeitnow", () => {
    const item = fixture.data[0]!;
    const result = mapArbeitnowItemToRawJob(item);
    expect(result.source).toBe("arbeitnow");
  });

  it("sets country and lang to empty string", () => {
    const item = fixture.data[0]!;
    const result = mapArbeitnowItemToRawJob(item);
    expect(result.country).toBe("");
    expect(result.lang).toBe("");
  });

  it("maps location correctly", () => {
    const item = fixture.data[0]!;
    const result = mapArbeitnowItemToRawJob(item);
    expect(result.location).toBe("Berlin, Germany");
  });

  it("maps description correctly", () => {
    const item = fixture.data[0]!;
    const result = mapArbeitnowItemToRawJob(item);
    expect(result.description).toBe("<p>Join our team and build great things.</p>");
  });
});
