import { describe, it, expect } from "vitest";
import { mapJoobleJobToRawJob } from "./jooble.ts";

// Inline fixture shaped exactly like the real Jooble API response.
const fixture = {
  totalCount: 3,
  jobs: [
    {
      title: "Senior TypeScript Engineer",
      location: "New York, NY",
      snippet: "<p>Join a fast-growing startup building developer tools.</p>",
      salary: "$120,000 - $150,000 per year",
      source: "linkedin.com",
      type: "Full-time",
      link: "https://jooble.org/desc/12345",
      company: "DevCo",
      updated: "2026-06-15T10:00:00Z",
      id: "12345",
    },
    {
      title: "Product Designer",
      location: "Remote",
      snippet: "<p>Design beautiful user interfaces.</p>",
      salary: "",
      source: "indeed.com",
      type: "",
      link: "https://jooble.org/desc/67890",
      company: "",
      updated: "",
      id: "67890",
    },
    {
      title: "Data Scientist",
      location: "San Francisco, CA",
      snippet: "Analyze large datasets and build ML models.",
      salary: "Competitive",
      source: "glassdoor.com",
      type: "Contract",
      link: "https://jooble.org/desc/99999",
      company: "DataCorp",
      updated: "2026-05-01T08:30:00Z",
      id: "99999",
    },
  ],
};

describe("mapJoobleJobToRawJob", () => {
  it("maps title correctly", () => {
    const job = fixture.jobs[0]!;
    const result = mapJoobleJobToRawJob(job);
    expect(result.title).toBe("Senior TypeScript Engineer");
  });

  it("maps company correctly", () => {
    const job = fixture.jobs[0]!;
    const result = mapJoobleJobToRawJob(job);
    expect(result.company).toBe("DevCo");
  });

  it("maps company to empty string when company is empty", () => {
    const job = fixture.jobs[1]!;
    const result = mapJoobleJobToRawJob(job);
    expect(result.company).toBe("");
  });

  it("maps location correctly", () => {
    const job = fixture.jobs[0]!;
    const result = mapJoobleJobToRawJob(job);
    expect(result.location).toBe("New York, NY");
  });

  it("maps url and applyUrl to link field", () => {
    const job = fixture.jobs[0]!;
    const result = mapJoobleJobToRawJob(job);
    expect(result.url).toBe("https://jooble.org/desc/12345");
    expect(result.applyUrl).toBe("https://jooble.org/desc/12345");
  });

  it("maps description to snippet field", () => {
    const job = fixture.jobs[0]!;
    const result = mapJoobleJobToRawJob(job);
    expect(result.description).toBe(
      "<p>Join a fast-growing startup building developer tools.</p>"
    );
  });

  it("maps employmentType to type field", () => {
    const job = fixture.jobs[0]!;
    const result = mapJoobleJobToRawJob(job);
    expect(result.employmentType).toBe("Full-time");
  });

  it("maps employmentType to empty string when type is empty", () => {
    const job = fixture.jobs[1]!;
    const result = mapJoobleJobToRawJob(job);
    expect(result.employmentType).toBe("");
  });

  it("maps postedAt to updated field", () => {
    const job = fixture.jobs[0]!;
    const result = mapJoobleJobToRawJob(job);
    expect(result.postedAt).toBe("2026-06-15T10:00:00Z");
  });

  it("maps postedAt to empty string when updated is empty", () => {
    const job = fixture.jobs[1]!;
    const result = mapJoobleJobToRawJob(job);
    expect(result.postedAt).toBe("");
  });

  it("sets source to jooble regardless of item source field", () => {
    const job = fixture.jobs[0]!;
    const result = mapJoobleJobToRawJob(job);
    expect(result.source).toBe("jooble");
  });

  it("sets salaryMin and salaryMax to null (free-text salary not parsed)", () => {
    const job = fixture.jobs[0]!;
    const result = mapJoobleJobToRawJob(job);
    expect(result.salaryMin).toBeNull();
    expect(result.salaryMax).toBeNull();
  });

  it("sets currency to empty string", () => {
    const job = fixture.jobs[0]!;
    const result = mapJoobleJobToRawJob(job);
    expect(result.currency).toBe("");
  });

  it("sets country to empty string", () => {
    const job = fixture.jobs[0]!;
    const result = mapJoobleJobToRawJob(job);
    expect(result.country).toBe("");
  });

  it("sets lang to empty string", () => {
    const job = fixture.jobs[0]!;
    const result = mapJoobleJobToRawJob(job);
    expect(result.lang).toBe("");
  });

  it("maps third fixture item correctly", () => {
    const job = fixture.jobs[2]!;
    const result = mapJoobleJobToRawJob(job);
    expect(result.title).toBe("Data Scientist");
    expect(result.company).toBe("DataCorp");
    expect(result.employmentType).toBe("Contract");
    expect(result.postedAt).toBe("2026-05-01T08:30:00Z");
  });
});
