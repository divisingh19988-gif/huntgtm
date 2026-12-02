import { describe, it, expect } from "vitest";
import {
  mapPersonioPositionToRawJob,
  personioSource,
} from "./personio.ts";

// ---------------------------------------------------------------------------
// Inline fixture - shaped like a real Personio XML <position> block
// (the content of one <position>...</position> element, without the outer tag)
// ---------------------------------------------------------------------------

const PLAIN_POSITION_BLOCK = `
  <id>12345</id>
  <subcompany>Engineering</subcompany>
  <office>Berlin, Germany</office>
  <department>Product</department>
  <recruitingCategory>Software</recruitingCategory>
  <name>Senior Frontend Engineer</name>
  <employmentType>permanent</employmentType>
  <seniority>Senior</seniority>
  <schedule>full-time</schedule>
  <yearsOfExperience>3</yearsOfExperience>
  <jobDescriptions>
    <jobDescription>
      <name>About the role</name>
      <value><![CDATA[<p>Join our product team and build great UIs.</p>]]></value>
    </jobDescription>
    <jobDescription>
      <name>Requirements</name>
      <value>5+ years React experience</value>
    </jobDescription>
  </jobDescriptions>
`;

// A position that uses plain text (no CDATA) for the name field
const PLAIN_TEXT_POSITION_BLOCK = `
  <id>99999</id>
  <office>Remote</office>
  <name>Data Engineer</name>
  <employmentType>freelance</employmentType>
  <jobDescriptions>
    <jobDescription>
      <value>Build data pipelines at scale.</value>
    </jobDescription>
  </jobDescriptions>
`;

// A position with CDATA-wrapped name and no job descriptions
const CDATA_NAME_NO_DESC_BLOCK = `
  <id>77777</id>
  <office></office>
  <name><![CDATA[Internship - Marketing]]></name>
  <employmentType>intern</employmentType>
  <jobDescriptions></jobDescriptions>
`;

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("mapPersonioPositionToRawJob", () => {
  it("maps title, company, location and employmentType from a CDATA description block", () => {
    const job = mapPersonioPositionToRawJob(PLAIN_POSITION_BLOCK, "acme-corp");

    expect(job.title).toBe("Senior Frontend Engineer");
    expect(job.company).toBe("acme-corp");
    expect(job.location).toBe("Berlin, Germany");
    expect(job.employmentType).toBe("permanent");
  });

  it("builds the correct url and applyUrl", () => {
    const job = mapPersonioPositionToRawJob(PLAIN_POSITION_BLOCK, "acme-corp");

    expect(job.url).toBe("https://acme-corp.jobs.personio.de/job/12345");
    expect(job.applyUrl).toBe("https://acme-corp.jobs.personio.de/job/12345");
  });

  it("extracts the FIRST jobDescription value (even when there are multiple)", () => {
    const job = mapPersonioPositionToRawJob(PLAIN_POSITION_BLOCK, "acme-corp");

    expect(job.description).toContain("Join our product team");
  });

  it("sets salary fields to null and source to 'personio'", () => {
    const job = mapPersonioPositionToRawJob(PLAIN_POSITION_BLOCK, "acme-corp");

    expect(job.salaryMin).toBeNull();
    expect(job.salaryMax).toBeNull();
    expect(job.currency).toBe("");
    expect(job.source).toBe("personio");
    expect(job.postedAt).toBe("");
    expect(job.lang).toBe("");
    expect(job.country).toBe("");
  });

  it("handles plain text name (no CDATA wrapper)", () => {
    const job = mapPersonioPositionToRawJob(PLAIN_TEXT_POSITION_BLOCK, "startup-io");

    expect(job.title).toBe("Data Engineer");
    expect(job.employmentType).toBe("freelance");
    expect(job.description).toBe("Build data pipelines at scale.");
  });

  it("handles CDATA-wrapped name and missing description gracefully", () => {
    const job = mapPersonioPositionToRawJob(CDATA_NAME_NO_DESC_BLOCK, "big-co");

    expect(job.title).toBe("Internship - Marketing");
    expect(job.description).toBe("");
    expect(job.location).toBe("");
    expect(job.employmentType).toBe("intern");
  });
});

describe("personioSource metadata", () => {
  it("has id 'personio' and a non-empty label", () => {
    expect(personioSource.id).toBe("personio");
    expect(personioSource.label.length).toBeGreaterThan(0);
  });

  it("returns [] without throwing when HUNTGTM_PERSONIO_COMPANIES is unset", async () => {
    const original = process.env.HUNTGTM_PERSONIO_COMPANIES;
    delete process.env.HUNTGTM_PERSONIO_COMPANIES;

    const result = await personioSource.fetch({ roles: [], locations: [], remote: true });

    expect(result).toEqual([]);

    if (original !== undefined) {
      process.env.HUNTGTM_PERSONIO_COMPANIES = original;
    }
  });
});
