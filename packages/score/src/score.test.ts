import { describe, expect, it } from "vitest";
import { WorkspaceConfigSchema } from "@huntgtm/core";
import { isRecruitmentAgency, personaFit, scoreCandidate, tierOf } from "./score.ts";

const NOW = new Date("2026-12-02T12:00:00Z");
const sales = WorkspaceConfigSchema.parse({
  name: "Sales",
  offer: "x",
  personas: [{ name: "Finance leaders", titles: ["CFO", "Head of Finance"] }],
  markets: { countries: ["DE", "AT"], headcount: [50, 1000] },
});
const jobHunt = WorkspaceConfigSchema.parse({
  name: "Job hunt",
  offer: "x",
  personas: [
    { name: "Growth", titles: ["Head of Growth"] },
    { name: "Talent", titles: ["Recruiter"] },
  ],
  markets: { countries: ["DE"] },
});
const hiring = (strength: number, daysAgo: number, type = "hiring") => ({
  type,
  strength,
  observedAt: new Date(NOW.getTime() - daysAgo * 86_400_000).toISOString(),
  summary: `Acme is hiring (${type})`,
});

describe("personaFit", () => {
  it("scores exact, senior and no match", () => {
    expect(personaFit("Head of Finance DACH", sales)).toEqual({ fit: 1, persona: "Finance leaders" });
    expect(personaFit("Head of Operations", sales)).toEqual({ fit: 0.5, persona: "Finance leaders" });
    expect(personaFit("Accountant", sales)).toEqual({ fit: 0, persona: null });
  });
});

describe("scoreCandidate", () => {
  it("is hot for a matching persona with a fresh strong signal in market", () => {
    const r = scoreCandidate(
      { person: { title: "CFO" }, account: { name: "Acme GmbH", country: "DE", headcount: 120 }, signals: [hiring(0.9, 1)], now: NOW },
      sales,
    );
    expect(r.tier).toBe("hot");
    expect(r.score).toBeGreaterThanOrEqual(90);
    expect(r.breakdown).toEqual({ persona: 1, signal: 0.9, recency: 0.97, market: 1 });
    expect(r.reasons[0]).toBe('Title matches persona "Finance leaders"');
    expect(r.reasons).toContain("Acme is hiring (hiring)");
  });

  it("drops with age, wrong country and headcount", () => {
    const fresh = scoreCandidate({ person: { title: "CFO" }, account: { name: "A", country: "DE" }, signals: [hiring(0.9, 1)], now: NOW }, sales);
    const old = scoreCandidate({ person: { title: "CFO" }, account: { name: "A", country: "DE" }, signals: [hiring(0.9, 40)], now: NOW }, sales);
    const abroad = scoreCandidate({ person: { title: "CFO" }, account: { name: "A", country: "US" }, signals: [hiring(0.9, 1)], now: NOW }, sales);
    const tiny = scoreCandidate({ person: { title: "CFO" }, account: { name: "A", country: "DE", headcount: 8 }, signals: [hiring(0.9, 1)], now: NOW }, sales);
    expect(old.score).toBeLessThan(fresh.score);
    expect(abroad.breakdown.market).toBe(0);
    expect(abroad.reasons).toContain("Outside target countries (US)");
    expect(tiny.breakdown.market).toBe(0.5);
  });

  it("treats unknown country as half a match", () => {
    const r = scoreCandidate({ person: { title: "CFO" }, account: { name: "A" }, signals: [hiring(0.9, 1)], now: NOW }, sales);
    expect(r.breakdown.market).toBe(0.5);
  });

  it("adds for several kinds of signal, capped at 1", () => {
    const r = scoreCandidate(
      { person: { title: "CFO" }, account: { name: "A", country: "DE" }, signals: [hiring(0.95, 1), hiring(0.5, 2, "funding"), hiring(0.4, 3, "engaged")], now: NOW },
      sales,
    );
    expect(r.breakdown.signal).toBe(1);
    expect(r.reasons).toContain("3 kinds of signal: hiring, funding, engaged");
  });

  it("never rates someone hot without a signal", () => {
    const r = scoreCandidate({ person: { title: "CFO" }, account: { name: "A", country: "DE" }, signals: [], now: NOW }, sales);
    expect(r.tier).not.toBe("hot");
    expect(r.breakdown.signal).toBe(0);
    expect(r.reasons).toContain("No signal yet");
  });

  it("never rates someone above watching without a persona match", () => {
    const r = scoreCandidate({ person: { title: "Office Manager" }, account: { name: "A", country: "DE" }, signals: [hiring(1, 0)], now: NOW }, sales);
    expect(r.tier).toBe("watching");
    expect(r.score).toBe(34);
  });

  it("zeroes market for recruitment agencies unless the workspace targets recruiters", () => {
    const agency = { name: "Hays Professional Solutions GmbH", country: "DE" };
    const s = scoreCandidate({ person: { title: "CFO" }, account: agency, signals: [hiring(0.9, 1)], now: NOW }, sales);
    expect(s.breakdown.market).toBe(0);
    expect(s.reasons).toContain("Looks like a recruitment agency posting for a client");
    const j = scoreCandidate({ person: { title: "Recruiter" }, account: agency, signals: [hiring(0.9, 1)], now: NOW }, jobHunt);
    expect(j.breakdown.market).toBe(1);
  });
});

describe("helpers", () => {
  it("tiers at 65 and 35", () => {
    expect([tierOf(65), tierOf(64), tierOf(35), tierOf(34)]).toEqual(["hot", "warm", "warm", "watching"]);
  });
  it("spots agencies without false positives", () => {
    for (const n of ["RADAS Jobbörse & Personalvermittlung GmbH", "Hays AG", "Randstad Deutschland", "Kienbaum Executive Search"]) {
      expect(isRecruitmentAgency(n)).toBe(true);
    }
    for (const n of ["Haystack GmbH", "Mondu GmbH", "Acme Recruiting Software"]) expect(isRecruitmentAgency(n)).toBe(false);
  });
});
