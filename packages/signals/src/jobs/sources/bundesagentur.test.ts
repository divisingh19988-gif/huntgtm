import { describe, it, expect } from "vitest";
import { mapStellenangebotToRawJob } from "./bundesagentur.ts";

// Inline fixture shaped exactly like the real Bundesagentur API response.
const fixture = {
  stellenangebote: [
    {
      titel: "Softwareentwickler Java",
      arbeitgeber: "Tech GmbH",
      arbeitsort: {
        ort: "Berlin",
        land: "Deutschland",
        plz: "10115",
      },
      refnr: "10000-1234567890-S",
      beruf: "Softwareentwickler/in",
      aktuelleVeroeffentlichungsdatum: "2024-03-01T08:00:00.000Z",
      eintrittsdatum: "2024-04-01",
    },
    {
      titel: "Data Scientist",
      arbeitgeber: "Analytics AG",
      arbeitsort: {
        ort: "Muenchen",
        land: "Bayern",
      },
      refnr: "10000-9876543210-S",
      beruf: "Datenwissenschaftler/in",
      aktuelleVeroeffentlichungsdatum: "",
      eintrittsdatum: "2024-05-01",
    },
    {
      titel: "Projektmanager",
      arbeitgeber: "Consulting KG",
      arbeitsort: {
        ort: "Hamburg",
        land: "",
        plz: "20095",
      },
      refnr: "10000-1111111111-S",
      beruf: "Projektmanager/in",
      aktuelleVeroeffentlichungsdatum: "2024-02-15T10:30:00.000Z",
      eintrittsdatum: "2024-03-15",
    },
  ],
};

describe("mapStellenangebotToRawJob", () => {
  it("maps title and company correctly", () => {
    const item = fixture.stellenangebote[0]!;
    const result = mapStellenangebotToRawJob(item);
    expect(result.title).toBe("Softwareentwickler Java");
    expect(result.company).toBe("Tech GmbH");
  });

  it("maps location from arbeitsort.ort", () => {
    const item = fixture.stellenangebote[0]!;
    const result = mapStellenangebotToRawJob(item);
    expect(result.location).toBe("Berlin");
  });

  it("maps country from arbeitsort.land", () => {
    const item = fixture.stellenangebote[0]!;
    const result = mapStellenangebotToRawJob(item);
    expect(result.country).toBe("Deutschland");
  });

  it("falls back to DE when arbeitsort.land is empty", () => {
    const item = fixture.stellenangebote[2]!;
    const result = mapStellenangebotToRawJob(item);
    expect(result.country).toBe("DE");
  });

  it("builds url and applyUrl from refnr", () => {
    const item = fixture.stellenangebote[0]!;
    const result = mapStellenangebotToRawJob(item);
    const expected =
      "https://www.arbeitsagentur.de/jobsuche/jobdetail/10000-1234567890-S";
    expect(result.url).toBe(expected);
    expect(result.applyUrl).toBe(expected);
  });

  it("maps postedAt from aktuelleVeroeffentlichungsdatum", () => {
    const item = fixture.stellenangebote[0]!;
    const result = mapStellenangebotToRawJob(item);
    expect(result.postedAt).toBe("2024-03-01T08:00:00.000Z");
  });

  it("sets postedAt to empty string when aktuelleVeroeffentlichungsdatum is empty", () => {
    const item = fixture.stellenangebote[1]!;
    const result = mapStellenangebotToRawJob(item);
    expect(result.postedAt).toBe("");
  });

  it("sets salary fields to null", () => {
    const item = fixture.stellenangebote[0]!;
    const result = mapStellenangebotToRawJob(item);
    expect(result.salaryMin).toBeNull();
    expect(result.salaryMax).toBeNull();
  });

  it("sets currency to empty string", () => {
    const item = fixture.stellenangebote[0]!;
    const result = mapStellenangebotToRawJob(item);
    expect(result.currency).toBe("");
  });

  it("sets employmentType to empty string", () => {
    const item = fixture.stellenangebote[0]!;
    const result = mapStellenangebotToRawJob(item);
    expect(result.employmentType).toBe("");
  });

  it("sets description to empty string", () => {
    const item = fixture.stellenangebote[0]!;
    const result = mapStellenangebotToRawJob(item);
    expect(result.description).toBe("");
  });

  it("sets source to bundesagentur", () => {
    const item = fixture.stellenangebote[0]!;
    const result = mapStellenangebotToRawJob(item);
    expect(result.source).toBe("bundesagentur");
  });

  it("sets lang to de", () => {
    const item = fixture.stellenangebote[0]!;
    const result = mapStellenangebotToRawJob(item);
    expect(result.lang).toBe("de");
  });

  it("maps second item (no plz, non-empty land)", () => {
    const item = fixture.stellenangebote[1]!;
    const result = mapStellenangebotToRawJob(item);
    expect(result.title).toBe("Data Scientist");
    expect(result.company).toBe("Analytics AG");
    expect(result.location).toBe("Muenchen");
    expect(result.country).toBe("Bayern");
    expect(result.url).toBe(
      "https://www.arbeitsagentur.de/jobsuche/jobdetail/10000-9876543210-S"
    );
  });
});
