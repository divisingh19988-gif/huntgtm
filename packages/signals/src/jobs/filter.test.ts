import { describe, it, expect } from "vitest";
import { filterJobs, type FeedPrefs } from "./filter.ts";
import { type RawJob } from "./types.ts";

function job(over: Partial<RawJob>): RawJob {
  return {
    title: "Backend Engineer", company: "Acme", location: "Berlin",
    country: "DE", url: "", applyUrl: "", description: "", employmentType: "",
    source: "x", postedAt: "", salaryMin: null, salaryMax: null,
    currency: "", lang: "", ...over,
  };
}
const base: FeedPrefs = {
  roles: [], locations: [], remote: true,
  excludeInternships: true, requireNoGerman: false,
};

describe("filterJobs - internships", () => {
  it("drops a Werkstudent title", () => {
    expect(filterJobs([job({ title: "Werkstudent Marketing" })], base)).toHaveLength(0);
  });
  it("drops by structured employment type internship", () => {
    expect(filterJobs([job({ employmentType: "internship" })], base)).toHaveLength(0);
  });
  it("drops an English intern title", () => {
    expect(filterJobs([job({ title: "Marketing Intern" })], base)).toHaveLength(0);
  });
  it("does not false-positive on International or internal", () => {
    expect(filterJobs([job({ title: "International Sales Lead" })], base)).toHaveLength(1);
    expect(filterJobs([job({ title: "Internal Tools Engineer" })], base)).toHaveLength(1);
  });
  it("keeps interns when excludeInternships is false", () => {
    expect(filterJobs([job({ title: "Marketing Intern" })], { ...base, excludeInternships: false })).toHaveLength(1);
  });
});

describe("filterJobs - mandatory German", () => {
  const noGerman = { ...base, requireNoGerman: true };
  it("drops a role demanding verhandlungssicheres Deutsch", () => {
    expect(filterJobs([job({ description: "Wir erwarten verhandlungssicheres Deutsch." })], noGerman)).toHaveLength(0);
  });
  it("drops a role demanding fluent German", () => {
    expect(filterJobs([job({ description: "You must be fluent in German." })], noGerman)).toHaveLength(0);
  });
  it("drops German C1", () => {
    expect(filterJobs([job({ description: "German C1 required." })], noGerman)).toHaveLength(0);
  });
  it("keeps a role that only mentions the German market", () => {
    expect(filterJobs([job({ description: "You will own the German market expansion." })], noGerman)).toHaveLength(1);
  });
  it("keeps German-required roles when requireNoGerman is false", () => {
    expect(filterJobs([job({ description: "fluent in German" })], base)).toHaveLength(1);
  });
});

describe("filterJobs - role and location", () => {
  it("filters by role keyword", () => {
    const jobs = [job({ title: "Backend Engineer" }), job({ title: "Sales Manager" })];
    expect(filterJobs(jobs, { ...base, roles: ["engineer"] })).toHaveLength(1);
  });
  it("filters by location", () => {
    const jobs = [job({ location: "Berlin" }), job({ location: "Munich" })];
    expect(filterJobs(jobs, { ...base, locations: ["berlin"] })).toHaveLength(1);
  });
  it("keeps remote when remote preference is on", () => {
    expect(filterJobs([job({ location: "Remote (EU)" })], { ...base, locations: ["berlin"], remote: true })).toHaveLength(1);
  });
});

describe("filterJobs - variety cap", () => {
  it("caps identical titles at 3", () => {
    const many = Array.from({ length: 6 }, (_, i) => job({ title: "Founder Associate", company: `Co${i}` }));
    expect(filterJobs(many, base)).toHaveLength(3);
  });
  it("does not cap distinct titles", () => {
    const jobs = [job({ title: "A" }), job({ title: "B" }), job({ title: "C" }), job({ title: "D" })];
    expect(filterJobs(jobs, base)).toHaveLength(4);
  });
});
