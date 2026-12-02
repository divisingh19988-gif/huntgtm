import { describe, it, expect } from "vitest";
import { mapGreenhouseJobToRawJob } from "./greenhouse.ts";

// Inline fixture shaped exactly like a real Greenhouse Boards API response.
// Tests call mapGreenhouseJobToRawJob directly - no network required.
const FIXTURE_RESPONSE = {
  jobs: [
    {
      title: "Senior Software Engineer",
      location: { name: "San Francisco, CA" },
      absolute_url:
        "https://boards.greenhouse.io/acmecorp/jobs/1234567",
      content:
        "<p>We are hiring a Senior Software Engineer to join our platform team.</p>",
      updated_at: "2026-06-15T10:30:00.000Z",
      metadata: [],
    },
    {
      title: "Product Manager",
      location: { name: "Remote" },
      absolute_url:
        "https://boards.greenhouse.io/acmecorp/jobs/9876543",
      content: "<p>Lead product strategy for our core product.</p>",
      updated_at: "2026-06-20T08:00:00.000Z",
      metadata: [],
    },
  ],
};

const TOKEN = "acmecorp";

describe("mapGreenhouseJobToRawJob", () => {
  it("maps title correctly", () => {
    const job = FIXTURE_RESPONSE.jobs[0]!;
    const result = mapGreenhouseJobToRawJob(job, TOKEN);
    expect(result.title).toBe("Senior Software Engineer");
  });

  it("maps company to the board token", () => {
    const job = FIXTURE_RESPONSE.jobs[0]!;
    const result = mapGreenhouseJobToRawJob(job, TOKEN);
    expect(result.company).toBe(TOKEN);
  });

  it("maps location from location.name", () => {
    const job = FIXTURE_RESPONSE.jobs[0]!;
    const result = mapGreenhouseJobToRawJob(job, TOKEN);
    expect(result.location).toBe("San Francisco, CA");
  });

  it("maps url and applyUrl from absolute_url", () => {
    const job = FIXTURE_RESPONSE.jobs[0]!;
    const result = mapGreenhouseJobToRawJob(job, TOKEN);
    expect(result.url).toBe(
      "https://boards.greenhouse.io/acmecorp/jobs/1234567"
    );
    expect(result.applyUrl).toBe(result.url);
  });

  it("maps postedAt from updated_at as ISO string", () => {
    const job = FIXTURE_RESPONSE.jobs[0]!;
    const result = mapGreenhouseJobToRawJob(job, TOKEN);
    expect(result.postedAt).toBe("2026-06-15T10:30:00.000Z");
  });

  it("sets source to 'greenhouse'", () => {
    const job = FIXTURE_RESPONSE.jobs[0]!;
    const result = mapGreenhouseJobToRawJob(job, TOKEN);
    expect(result.source).toBe("greenhouse");
  });

  it("sets employmentType to empty string (Greenhouse has no type field)", () => {
    const job = FIXTURE_RESPONSE.jobs[0]!;
    const result = mapGreenhouseJobToRawJob(job, TOKEN);
    expect(result.employmentType).toBe("");
  });

  it("sets salaryMin and salaryMax to null", () => {
    const job = FIXTURE_RESPONSE.jobs[0]!;
    const result = mapGreenhouseJobToRawJob(job, TOKEN);
    expect(result.salaryMin).toBeNull();
    expect(result.salaryMax).toBeNull();
  });

  it("sets currency, country, and lang to empty string", () => {
    const job = FIXTURE_RESPONSE.jobs[0]!;
    const result = mapGreenhouseJobToRawJob(job, TOKEN);
    expect(result.currency).toBe("");
    expect(result.country).toBe("");
    expect(result.lang).toBe("");
  });

  it("maps a second job (remote location) correctly", () => {
    const job = FIXTURE_RESPONSE.jobs[1]!;
    const result = mapGreenhouseJobToRawJob(job, TOKEN);
    expect(result.title).toBe("Product Manager");
    expect(result.location).toBe("Remote");
    expect(result.postedAt).toBe("2026-06-20T08:00:00.000Z");
  });

  it("handles missing location gracefully by returning empty string", () => {
    const jobNoLocation = {
      title: "Designer",
      location: null,
      absolute_url: "https://boards.greenhouse.io/acmecorp/jobs/111",
      content: "<p>Design role</p>",
      updated_at: "2026-06-01T00:00:00.000Z",
    };
    const result = mapGreenhouseJobToRawJob(jobNoLocation, TOKEN);
    expect(result.location).toBe("");
    expect(result.title).toBe("Designer");
  });

  it("handles missing fields gracefully by returning empty strings", () => {
    const minimal = {
      title: undefined,
      location: undefined,
      absolute_url: undefined,
      content: undefined,
      updated_at: undefined,
    };
    const result = mapGreenhouseJobToRawJob(minimal, TOKEN);
    expect(result.title).toBe("");
    expect(result.location).toBe("");
    expect(result.url).toBe("");
    expect(result.description).toBe("");
    expect(result.postedAt).toBe("");
  });
});
