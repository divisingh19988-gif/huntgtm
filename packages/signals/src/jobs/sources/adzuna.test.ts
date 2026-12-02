import { describe, it, expect } from "vitest";
import { mapAdzunaResultToRawJob } from "./adzuna.ts";

// Inline fixture shaped exactly like the real Adzuna API response.
const fixture = {
  results: [
    {
      title: "Senior Software Engineer",
      company: { display_name: "TechCorp GmbH" },
      location: { display_name: "Berlin, Germany", area: ["DE", "Berlin"] },
      redirect_url:
        "https://www.adzuna.de/details/1234567",
      description: "We are looking for a Senior Software Engineer to join our team.",
      contract_time: "full_time",
      contract_type: "permanent",
      salary_min: 70000,
      salary_max: 90000,
      created: "2024-01-15T10:30:00Z",
    },
    {
      title: "Junior Data Analyst",
      company: { display_name: "DataWorks AG" },
      location: { display_name: "Munich, Bavaria", area: ["DE", "Bavaria", "Munich"] },
      redirect_url:
        "https://www.adzuna.de/details/7654321",
      description: "Entry-level data analyst position.",
      contract_time: "part_time",
      created: "2024-01-10T08:00:00Z",
    },
    {
      title: "Product Manager",
      company: { display_name: "StartupXYZ" },
      location: { display_name: "Hamburg", area: ["DE", "Hamburg"] },
      redirect_url:
        "https://www.adzuna.de/details/9999999",
      description: "Lead product vision and roadmap.",
      created: "2024-01-20T14:00:00Z",
    },
  ],
};

describe("mapAdzunaResultToRawJob", () => {
  it("maps title correctly", () => {
    const item = fixture.results[0]!;
    const result = mapAdzunaResultToRawJob(item);
    expect(result.title).toBe("Senior Software Engineer");
  });

  it("maps company from display_name", () => {
    const item = fixture.results[0]!;
    const result = mapAdzunaResultToRawJob(item);
    expect(result.company).toBe("TechCorp GmbH");
  });

  it("maps location from location.display_name", () => {
    const item = fixture.results[0]!;
    const result = mapAdzunaResultToRawJob(item);
    expect(result.location).toBe("Berlin, Germany");
  });

  it("sets country to DE", () => {
    const item = fixture.results[0]!;
    const result = mapAdzunaResultToRawJob(item);
    expect(result.country).toBe("DE");
  });

  it("maps url and applyUrl to redirect_url", () => {
    const item = fixture.results[0]!;
    const result = mapAdzunaResultToRawJob(item);
    expect(result.url).toBe(item.redirect_url);
    expect(result.applyUrl).toBe(item.redirect_url);
  });

  it("maps employmentType from contract_time", () => {
    const item = fixture.results[0]!;
    const result = mapAdzunaResultToRawJob(item);
    expect(result.employmentType).toBe("full_time");
  });

  it("maps employmentType to empty string when contract_time is absent", () => {
    const item = fixture.results[2]!;
    const result = mapAdzunaResultToRawJob(item);
    expect(result.employmentType).toBe("");
  });

  it("maps part_time contract_time correctly", () => {
    const item = fixture.results[1]!;
    const result = mapAdzunaResultToRawJob(item);
    expect(result.employmentType).toBe("part_time");
  });

  it("maps salaryMin and salaryMax when present", () => {
    const item = fixture.results[0]!;
    const result = mapAdzunaResultToRawJob(item);
    expect(result.salaryMin).toBe(70000);
    expect(result.salaryMax).toBe(90000);
  });

  it("sets salaryMin and salaryMax to null when absent", () => {
    const item = fixture.results[1]!;
    const result = mapAdzunaResultToRawJob(item);
    expect(result.salaryMin).toBeNull();
    expect(result.salaryMax).toBeNull();
  });

  it("sets currency to EUR", () => {
    const item = fixture.results[0]!;
    const result = mapAdzunaResultToRawJob(item);
    expect(result.currency).toBe("EUR");
  });

  it("maps postedAt from created", () => {
    const item = fixture.results[0]!;
    const result = mapAdzunaResultToRawJob(item);
    expect(result.postedAt).toBe("2024-01-15T10:30:00Z");
  });

  it("sets source to adzuna", () => {
    const item = fixture.results[0]!;
    const result = mapAdzunaResultToRawJob(item);
    expect(result.source).toBe("adzuna");
  });

  it("sets lang to empty string", () => {
    const item = fixture.results[0]!;
    const result = mapAdzunaResultToRawJob(item);
    expect(result.lang).toBe("");
  });

  it("maps description correctly", () => {
    const item = fixture.results[0]!;
    const result = mapAdzunaResultToRawJob(item);
    expect(result.description).toBe(
      "We are looking for a Senior Software Engineer to join our team."
    );
  });
});
