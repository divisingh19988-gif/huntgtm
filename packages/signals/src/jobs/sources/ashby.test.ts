import { describe, it, expect } from "vitest";
import { mapAshbyJobToRawJob } from "./ashby.ts";

// Inline fixture - shaped like a real Ashby posting-api response job entry.
const fixtureFullJob = {
  title: "Senior Software Engineer",
  location: "Berlin, Germany",
  employmentType: "FullTime",
  jobUrl: "https://jobs.ashbyhq.com/acme/123",
  applyUrl: "https://jobs.ashbyhq.com/acme/123/apply",
  descriptionPlain: "We are looking for a Senior Software Engineer to join our team.",
  descriptionHtml: "<p>We are looking for a Senior Software Engineer to join our team.</p>",
  publishedAt: "2024-03-01T10:00:00Z",
  compensation: {
    compensationTierSummary: "80,000 - 120,000 USD annually",
  },
};

const fixtureMinimalJob = {
  title: "Frontend Developer",
  jobUrl: "https://jobs.ashbyhq.com/beta/456",
};

const fixtureEuroJob = {
  title: "Product Manager",
  location: "Paris, France",
  employmentType: "Contract",
  jobUrl: "https://jobs.ashbyhq.com/euro-co/789",
  compensation: {
    compensationTierSummary: "65,000 - 85,000 EUR per year",
  },
};

const fixtureNoApplyUrl = {
  title: "Data Analyst",
  location: "Remote",
  employmentType: "PartTime",
  jobUrl: "https://jobs.ashbyhq.com/co/321",
  descriptionPlain: "Analyze data.",
  publishedAt: "2024-02-15T09:00:00Z",
};

const fixtureHtmlOnlyDesc = {
  title: "Designer",
  location: "London, UK",
  jobUrl: "https://jobs.ashbyhq.com/des/99",
  descriptionHtml: "<p>Design beautiful things.</p>",
};

describe("mapAshbyJobToRawJob", () => {
  it("maps all fields from a full job entry correctly", () => {
    const result = mapAshbyJobToRawJob(fixtureFullJob, "acme", "Acme Corp");

    expect(result.title).toBe("Senior Software Engineer");
    expect(result.company).toBe("Acme Corp");
    expect(result.location).toBe("Berlin, Germany");
    expect(result.employmentType).toBe("FullTime");
    expect(result.url).toBe("https://jobs.ashbyhq.com/acme/123");
    expect(result.applyUrl).toBe("https://jobs.ashbyhq.com/acme/123/apply");
    expect(result.description).toBe(
      "We are looking for a Senior Software Engineer to join our team."
    );
    expect(result.postedAt).toBe("2024-03-01T10:00:00Z");
    expect(result.source).toBe("ashby");
    expect(result.salaryMin).toBeNull();
    expect(result.salaryMax).toBeNull();
    expect(result.currency).toBe("");
    expect(result.country).toBe("");
    expect(result.lang).toBe("");
  });

  it("uses boardName as company when organizationName is empty", () => {
    const result = mapAshbyJobToRawJob(fixtureFullJob, "acme-board", "");
    expect(result.company).toBe("acme-board");
  });

  it("falls back applyUrl to jobUrl when applyUrl is absent", () => {
    const result = mapAshbyJobToRawJob(fixtureNoApplyUrl, "co", "Co Inc");
    expect(result.applyUrl).toBe("https://jobs.ashbyhq.com/co/321");
  });

  it("falls back to empty strings for missing optional fields on minimal job", () => {
    const result = mapAshbyJobToRawJob(fixtureMinimalJob, "beta", "Beta Inc");
    expect(result.title).toBe("Frontend Developer");
    expect(result.location).toBe("");
    expect(result.employmentType).toBe("");
    expect(result.description).toBe("");
    expect(result.postedAt).toBe("");
    expect(result.currency).toBe("");
  });

  it("sets currency to EUR when compensation summary mentions EUR", () => {
    const result = mapAshbyJobToRawJob(fixtureEuroJob, "euro-co", "EuroCo");
    expect(result.currency).toBe("EUR");
    expect(result.employmentType).toBe("Contract");
  });

  it("sets currency to EUR when compensation summary contains the euro sign", () => {
    const euroSignJob = {
      title: "Engineer",
      jobUrl: "https://jobs.ashbyhq.com/x/1",
      compensation: { compensationTierSummary: "70,000 € - 90,000 € per annum" },
    };
    const result = mapAshbyJobToRawJob(euroSignJob, "x", "X Corp");
    expect(result.currency).toBe("EUR");
  });

  it("does NOT set currency to EUR for non-euro compensation summary", () => {
    const result = mapAshbyJobToRawJob(fixtureFullJob, "acme", "Acme Corp");
    expect(result.currency).toBe("");
  });

  it("uses descriptionHtml as fallback when descriptionPlain is absent", () => {
    const result = mapAshbyJobToRawJob(fixtureHtmlOnlyDesc, "des", "Design Co");
    expect(result.description).toBe("<p>Design beautiful things.</p>");
  });

  it("prefers descriptionPlain over descriptionHtml", () => {
    const result = mapAshbyJobToRawJob(fixtureFullJob, "acme", "Acme Corp");
    expect(result.description).toBe(
      "We are looking for a Senior Software Engineer to join our team."
    );
  });

  it("always sets source to 'ashby'", () => {
    const result = mapAshbyJobToRawJob(fixtureMinimalJob, "board", "Org");
    expect(result.source).toBe("ashby");
  });

  it("sets salaryMin and salaryMax to null (no numeric parsing)", () => {
    const result = mapAshbyJobToRawJob(fixtureEuroJob, "euro-co", "EuroCo");
    expect(result.salaryMin).toBeNull();
    expect(result.salaryMax).toBeNull();
  });
});
