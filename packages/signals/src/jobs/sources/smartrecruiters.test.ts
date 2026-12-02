import { describe, it, expect } from "vitest";
import { mapSrPostingToRawJob } from "./smartrecruiters.ts";

// ---------------------------------------------------------------------------
// Inline fixture - shaped like the real SmartRecruiters API response
// POST /v1/companies/{id}/postings returns { content: [...] }
// ---------------------------------------------------------------------------

// We test the mapping helper directly - no network involved.

const FIXTURE_POSTING_FULL = {
  name: "Senior Software Engineer",
  company: { name: "Acme Corp" },
  location: { city: "Berlin", country: "DE", region: "Brandenburg" },
  typeOfEmployment: { id: "FULL_TIME", label: "Full-time" },
  experienceLevel: { id: "MID_SENIOR_LEVEL" },
  ref: "https://jobs.smartrecruiters.com/AcmeCorp/123456",
  releasedDate: "2024-03-15T10:00:00.000Z",
  language: { code: "en" },
};

const FIXTURE_POSTING_MINIMAL = {
  name: "Junior Designer",
  company: { name: "Designio GmbH" },
  location: { city: null, country: null },
  typeOfEmployment: { id: "PART_TIME", label: "Part-time" },
  ref: "https://jobs.smartrecruiters.com/DesignioGmbH/789",
  releasedDate: "2024-04-01T00:00:00.000Z",
};

describe("mapSrPostingToRawJob", () => {
  it("maps all fields from a fully-populated posting", () => {
    const result = mapSrPostingToRawJob(FIXTURE_POSTING_FULL as Parameters<typeof mapSrPostingToRawJob>[0]);

    expect(result.title).toBe("Senior Software Engineer");
    expect(result.company).toBe("Acme Corp");
    expect(result.location).toBe("Berlin");
    expect(result.country).toBe("DE");
    expect(result.url).toBe("https://jobs.smartrecruiters.com/AcmeCorp/123456");
    expect(result.applyUrl).toBe("https://jobs.smartrecruiters.com/AcmeCorp/123456");
    expect(result.employmentType).toBe("Full-time");
    expect(result.source).toBe("smartrecruiters");
    expect(result.postedAt).toBe("2024-03-15T10:00:00.000Z");
    expect(result.lang).toBe("en");
  });

  it("sets salary fields to null and currency to empty string (salary not provided)", () => {
    const result = mapSrPostingToRawJob(FIXTURE_POSTING_FULL as Parameters<typeof mapSrPostingToRawJob>[0]);

    expect(result.salaryMin).toBeNull();
    expect(result.salaryMax).toBeNull();
    expect(result.currency).toBe("");
  });

  it("sets description to empty string", () => {
    const result = mapSrPostingToRawJob(FIXTURE_POSTING_FULL as Parameters<typeof mapSrPostingToRawJob>[0]);
    expect(result.description).toBe("");
  });

  it("uses empty strings for nullable location fields when null", () => {
    const result = mapSrPostingToRawJob(FIXTURE_POSTING_MINIMAL as Parameters<typeof mapSrPostingToRawJob>[0]);

    expect(result.location).toBe("");
    expect(result.country).toBe("");
  });

  it("uses empty string for lang when language is absent", () => {
    const result = mapSrPostingToRawJob(FIXTURE_POSTING_MINIMAL as Parameters<typeof mapSrPostingToRawJob>[0]);
    expect(result.lang).toBe("");
  });

  it("maps employmentType from typeOfEmployment.label", () => {
    const result = mapSrPostingToRawJob(FIXTURE_POSTING_MINIMAL as Parameters<typeof mapSrPostingToRawJob>[0]);
    expect(result.employmentType).toBe("Part-time");
  });

  it("maps url and applyUrl both to ref", () => {
    const result = mapSrPostingToRawJob(FIXTURE_POSTING_MINIMAL as Parameters<typeof mapSrPostingToRawJob>[0]);
    expect(result.url).toBe(result.applyUrl);
    expect(result.url).toBe("https://jobs.smartrecruiters.com/DesignioGmbH/789");
  });
});
