import { describe, expect, it } from "vitest";
import { inferCountry, inMarket } from "./geo.ts";

const j = (location: string, url = "https://jobs.example/1", country = "") => ({ location, url, country });

describe("inferCountry", () => {
  it("uses an explicit ISO code or country name first", () => {
    expect(inferCountry(j("anywhere", "", "de"))).toBe("DE");
    expect(inferCountry(j("anywhere", "", "UK"))).toBe("GB");
    expect(inferCountry(j("", "", "Deutschland"))).toBe("DE");
  });

  it("reads cities and countries in the location", () => {
    expect(inferCountry(j("Berlin, Germany"))).toBe("DE");
    expect(inferCountry(j("München (Hybrid)"))).toBe("DE");
    expect(inferCountry(j("London"))).toBe("GB");
    expect(inferCountry(j("Remote - Wien"))).toBe("AT");
    expect(inferCountry(j("New York, NY"))).toBe("US");
  });

  it("falls back to the URL's country domain", () => {
    expect(inferCountry(j("Hybrid", "https://www.arbeitnow.co.uk/jobs/x"))).toBe("GB");
    expect(inferCountry(j("", "https://acme.jobs.personio.de/job/1"))).toBe("DE");
  });

  it("returns empty when unknown, and does not match inside words", () => {
    expect(inferCountry(j("Remote"))).toBe("");
    expect(inferCountry(j("Essential Ops Hub", "https://jobs.example/1"))).toBe("");
    expect(inferCountry(j("", "not a url"))).toBe("");
  });
});

describe("inMarket", () => {
  it("keeps matches and unknowns, drops known mismatches", () => {
    expect(inMarket(j("Berlin"), ["DE", "AT"])).toBe(true);
    expect(inMarket(j("Remote"), ["DE"])).toBe(true);
    expect(inMarket(j("London"), ["DE"])).toBe(false);
    expect(inMarket(j("London"), [])).toBe(true);
    expect(inMarket(j("Zürich"), ["ch"])).toBe(true);
  });
});
