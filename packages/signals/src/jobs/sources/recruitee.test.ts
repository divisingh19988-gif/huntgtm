import { describe, it, expect } from "vitest";
import { mapRecruiteeOfferToRawJob } from "./recruitee.ts";

// Inline fixture shaped like the real Recruitee API response
const fixtureFullOffer = {
  title: "Senior Frontend Engineer",
  company_name: "Acme Corp",
  location: "Berlin, Germany",
  city: "Berlin",
  country_code: "DE",
  careers_url: "https://acme.recruitee.com/o/senior-frontend-engineer",
  description: "<p>Join our engineering team.</p>",
  employment_type_code: "fulltime",
  min_hours: null,
  salary: {
    min: 80000,
    max: 110000,
    currency: "EUR",
  },
  published_at: "2026-06-15T09:00:00Z",
};

const fixtureNoSalaryOffer = {
  title: "Marketing Intern",
  company_name: "Globex",
  location: "",
  city: "Amsterdam",
  country_code: "NL",
  careers_url: "https://globex.recruitee.com/o/marketing-intern",
  description: "Learn marketing the hard way.",
  employment_type_code: "internship",
  published_at: "2026-06-20T00:00:00Z",
  // salary intentionally omitted
};

const fixturePartialOffer = {
  title: "Product Manager",
  company_name: "",
  // location omitted - should fall back to city
  city: "Warsaw",
  country_code: "PL",
  careers_url: "https://partial.recruitee.com/o/pm",
  description: "",
  employment_type_code: "parttime",
  salary: { min: null, max: null, currency: "PLN" },
  published_at: "",
};

describe("mapRecruiteeOfferToRawJob", () => {
  it("maps title correctly", () => {
    const job = mapRecruiteeOfferToRawJob(fixtureFullOffer, "acme");
    expect(job.title).toBe("Senior Frontend Engineer");
  });

  it("maps company to company_name", () => {
    const job = mapRecruiteeOfferToRawJob(fixtureFullOffer, "acme");
    expect(job.company).toBe("Acme Corp");
  });

  it("maps location from location field when present", () => {
    const job = mapRecruiteeOfferToRawJob(fixtureFullOffer, "acme");
    expect(job.location).toBe("Berlin, Germany");
  });

  it("falls back to city when location is empty", () => {
    const job = mapRecruiteeOfferToRawJob(fixtureNoSalaryOffer, "globex");
    expect(job.location).toBe("Amsterdam");
  });

  it("maps country to country_code", () => {
    const job = mapRecruiteeOfferToRawJob(fixtureFullOffer, "acme");
    expect(job.country).toBe("DE");
  });

  it("maps url and applyUrl to careers_url", () => {
    const job = mapRecruiteeOfferToRawJob(fixtureFullOffer, "acme");
    expect(job.url).toBe("https://acme.recruitee.com/o/senior-frontend-engineer");
    expect(job.applyUrl).toBe(job.url);
  });

  it("maps employmentType to employment_type_code", () => {
    const job = mapRecruiteeOfferToRawJob(fixtureFullOffer, "acme");
    expect(job.employmentType).toBe("fulltime");
  });

  it("maps salary min/max/currency when present", () => {
    const job = mapRecruiteeOfferToRawJob(fixtureFullOffer, "acme");
    expect(job.salaryMin).toBe(80000);
    expect(job.salaryMax).toBe(110000);
    expect(job.currency).toBe("EUR");
  });

  it("maps salary to null when salary field is absent", () => {
    const job = mapRecruiteeOfferToRawJob(fixtureNoSalaryOffer, "globex");
    expect(job.salaryMin).toBeNull();
    expect(job.salaryMax).toBeNull();
    expect(job.currency).toBe("");
  });

  it("maps salary to null when salary.min/max are null", () => {
    const job = mapRecruiteeOfferToRawJob(fixturePartialOffer, "partial");
    expect(job.salaryMin).toBeNull();
    expect(job.salaryMax).toBeNull();
    expect(job.currency).toBe("PLN");
  });

  it("sets source to 'recruitee'", () => {
    const job = mapRecruiteeOfferToRawJob(fixtureFullOffer, "acme");
    expect(job.source).toBe("recruitee");
  });

  it("maps postedAt to published_at", () => {
    const job = mapRecruiteeOfferToRawJob(fixtureFullOffer, "acme");
    expect(job.postedAt).toBe("2026-06-15T09:00:00Z");
  });

  it("maps postedAt to empty string when missing", () => {
    const job = mapRecruiteeOfferToRawJob(fixturePartialOffer, "partial");
    expect(job.postedAt).toBe("");
  });

  it("maps location from city when location key missing entirely", () => {
    const job = mapRecruiteeOfferToRawJob(fixturePartialOffer, "partial");
    expect(job.location).toBe("Warsaw");
  });

  it("maps internship employment type", () => {
    const job = mapRecruiteeOfferToRawJob(fixtureNoSalaryOffer, "globex");
    expect(job.employmentType).toBe("internship");
  });
});
