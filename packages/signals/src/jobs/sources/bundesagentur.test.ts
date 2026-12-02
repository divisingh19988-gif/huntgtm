import { describe, expect, it } from "vitest";
import { buildUrl, mapV6Item, parseV6Response } from "./bundesagentur.ts";

// Shape copied from a live v6 response (2026-12-02), values invented.
const item = {
  stellenangebotsart: "ARBEIT",
  stellenangebotsTitel: "Growth Marketing Manager (m/w/d)",
  arbeitszeitVollzeit: true,
  stellenlokationen: [{ adresse: { ort: "Berlin", plz: "10247", region: "BERLIN", land: "DEUTSCHLAND" } }],
  veroeffentlichungszeitraum: { von: "2026-11-30" },
  aenderungsdatum: "2026-11-30T11:39:53.701",
  hauptberuf: "Marketingmanager/in",
  firma: "Example GmbH",
  referenznummer: "10000-1183594887-S",
};

describe("bundesagentur v6", () => {
  it("maps a v6 item", () => {
    expect(mapV6Item(item)).toEqual({
      title: "Growth Marketing Manager (m/w/d)",
      company: "Example GmbH",
      location: "Berlin",
      country: "DE",
      url: "https://www.arbeitsagentur.de/jobsuche/jobdetail/10000-1183594887-S",
      applyUrl: "https://www.arbeitsagentur.de/jobsuche/jobdetail/10000-1183594887-S",
      description: "Marketingmanager/in",
      employmentType: "full-time",
      source: "bundesagentur",
      postedAt: "2026-11-30",
      salaryMin: null,
      salaryMax: null,
      currency: "",
      lang: "de",
    });
  });

  it("drops self-employment and training offers", () => {
    expect(mapV6Item({ ...item, stellenangebotsart: "SELBSTAENDIGKEIT" })).toBeNull();
    expect(mapV6Item({ ...item, stellenangebotsart: "AUSBILDUNG" })).toBeNull();
  });

  it("drops items missing title, company or reference", () => {
    expect(mapV6Item({ ...item, firma: "" })).toBeNull();
    expect(mapV6Item({ ...item, stellenangebotsTitel: undefined })).toBeNull();
    expect(mapV6Item({ ...item, referenznummer: " " })).toBeNull();
  });

  it("maps other countries and missing locations", () => {
    expect(mapV6Item({ ...item, stellenlokationen: [{ adresse: { ort: "Wien", land: "OESTERREICH" } }] })?.country).toBe("AT");
    const noLoc = mapV6Item({ ...item, stellenlokationen: [] });
    expect(noLoc?.location).toBe("");
    expect(noLoc?.country).toBe("DE");
    expect(mapV6Item({ ...item, arbeitszeitVollzeit: false })?.employmentType).toBe("part-time");
  });

  it("parses a response and ignores bad shapes", () => {
    expect(parseV6Response({ ergebnisliste: [item, null, 3, { ...item, firma: "" }] })).toHaveLength(1);
    expect(parseV6Response({ stellenangebote: [item] })).toEqual([]);
    expect(parseV6Response(null)).toEqual([]);
  });

  it("builds a v6 URL restricted to employment offers", () => {
    const u = new URL(buildUrl({ roles: ["growth marketing"], locations: ["Berlin"], remote: false }));
    expect(u.pathname).toBe("/jobboerse/jobsuche-service/pc/v6/jobs");
    expect(u.searchParams.get("was")).toBe("growth marketing");
    expect(u.searchParams.get("wo")).toBe("Berlin");
    expect(u.searchParams.get("angebotsart")).toBe("1");
  });
});
