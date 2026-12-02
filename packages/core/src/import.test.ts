import { describe, expect, it } from "vitest";
import { csvRecords, importPeopleCsv, mapHeaders, openDb, parseCsv, suppress } from "./index.ts";

describe("parseCsv", () => {
  it("handles quotes, embedded commas and newlines, CRLF and BOM", () => {
    const text = '﻿name,note\r\n"Doe, Jane","said ""hi""\nthen left"\r\nBob,ok\r\n\r\n';
    expect(parseCsv(text)).toEqual([["name", "note"], ["Doe, Jane", 'said "hi"\nthen left'], ["Bob", "ok"]]);
  });
  it("detects semicolon CSVs (German Excel)", () => {
    expect(csvRecords("Name;E-Mail\nJana;jana@acme.example")).toEqual([{ Name: "Jana", "E-Mail": "jana@acme.example" }]);
  });
});

describe("mapHeaders", () => {
  it("maps Sales Navigator, Clay and Apollo style headers", () => {
    expect(mapHeaders(["First Name", "Last Name", "Person Linkedin Url", "Job Title", "Company Name", "Website", "Email"])).toEqual({
      firstName: "First Name", lastName: "Last Name", linkedin: "Person Linkedin Url", title: "Job Title",
      company: "Company Name", domain: "Website", email: "Email",
    });
    expect(mapHeaders(["full_name", "work_email", "company"])).toEqual({ fullName: "full_name", email: "work_email", company: "company" });
  });
});

const CSV = `First Name,Last Name,Email,LinkedIn URL,Title,Company,Website,Country
Jana,Berg,jana@acme.example,https://www.linkedin.com/in/janaberg/,Head of Growth,Acme GmbH,www.acme.example,DE
Tom,Lee,,linkedin.com/in/tomlee,CFO,Acme GmbH,https://acme.example,DE
No,Contact,,,CEO,Beta,,
,,x@beta.example,,CEO,Beta,,
Eve,Bad,not-an-email,,CEO,Beta,,
Old,Boss,old@former.example,,CEO,Former Employer GmbH,,DE`;

describe("importPeopleCsv", () => {
  it("creates people and accounts, skips with reasons, respects do-not-contact", () => {
    const db = openDb(":memory:");
    suppress(db, "company", "Former Employer GmbH", "former employer");
    const r = importPeopleCsv(db, CSV, { source: "Berlin growth leads", signalStrength: 0.4, now: new Date("2026-12-02T00:00:00Z") });
    expect(r).toMatchObject({ rows: 6, createdPeople: 2, updatedPeople: 0, createdAccounts: 1, signals: 2 });
    expect(r.skipped).toEqual([
      { row: 4, reason: "no email or LinkedIn URL" },
      { row: 5, reason: "no name" },
      { row: 6, reason: "bad email not-an-email" },
      { row: 7, reason: "do-not-contact: former employer" },
    ]);
    const acc = db.prepare("SELECT name, domain, country FROM accounts").get();
    expect(acc).toEqual({ name: "Acme GmbH", domain: "acme.example", country: "DE" });
    const tom = db.prepare("SELECT full_name, linkedin_url, email FROM people WHERE full_name = 'Tom Lee'").get();
    expect(tom).toEqual({ full_name: "Tom Lee", linkedin_url: "linkedin.com/in/tomlee", email: null });
    const sig = db.prepare("SELECT type, summary, strength FROM signals WHERE summary LIKE 'Jana%'").get();
    expect(sig).toEqual({ type: "list", summary: 'Jana Berg is on the list "Berlin growth leads"', strength: 0.4 });
  });

  it("updates instead of duplicating on re-import, and fills gaps only", () => {
    const db = openDb(":memory:");
    importPeopleCsv(db, CSV, { source: "a" });
    const again = importPeopleCsv(db, "Name,LinkedIn,Email,Title\nJana Berg,https://de.linkedin.com/in/JanaBerg,,VP Growth", { source: "b" });
    expect(again).toMatchObject({ createdPeople: 0, updatedPeople: 1 });
    const jana = db.prepare("SELECT title, email, revision FROM people WHERE full_name = 'Jana Berg'").get();
    expect(jana).toEqual({ title: "VP Growth", email: "jana@acme.example", revision: 2 });
    expect(db.prepare("SELECT count(*) AS n FROM observations").get()).toEqual({ n: 4 }); // 3 people from list a, Jana again from b
  });
});
