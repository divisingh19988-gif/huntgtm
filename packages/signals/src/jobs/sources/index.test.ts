import { describe, it, expect } from "vitest";
import { fetchAllSources } from "./index.ts";
import { type JobSource, type RawJob } from "../types.ts";

function mkJob(source: string, title: string): RawJob {
  return {
    title, company: "Acme", location: "Berlin", country: "DE", url: "",
    applyUrl: "", description: "", employmentType: "", source,
    postedAt: "", salaryMin: null, salaryMax: null, currency: "", lang: "",
  };
}

const good: JobSource = {
  id: "good", label: "Good", fetch: async () => [mkJob("good", "Engineer")],
};
const throws: JobSource = {
  id: "throws", label: "Throws",
  fetch: async () => { throw new Error("boom"); },
};

describe("fetchAllSources", () => {
  it("returns results from healthy sources when another throws", async () => {
    const q = { roles: [], locations: [], remote: true };
    const jobs = await fetchAllSources(q, [good, throws]);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.source).toBe("good");
  });

  it("returns [] when there are no sources", async () => {
    const jobs = await fetchAllSources({ roles: [], locations: [], remote: true }, []);
    expect(jobs).toEqual([]);
  });
});
