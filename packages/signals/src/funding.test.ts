import { describe, expect, it } from "vitest";
import { openDb } from "@huntgtm/core";
import { fundingSignals, fundingStrength, parseAmount, parseFundingTitle, parseRound, parseRss } from "./funding.ts";
import { storeSignals } from "./hiring.ts";

const NOW = new Date("2026-12-02T12:00:00Z");

describe("parseAmount", () => {
  it("reads common formats", () => {
    expect(parseAmount("Sones raises €920.6k")).toEqual({ amount: 920_600, currency: "EUR" });
    expect(parseAmount("emerges from stealth with $2M")).toEqual({ amount: 2_000_000, currency: "USD" });
    expect(parseAmount("With €4 million in funding")).toEqual({ amount: 4_000_000, currency: "EUR" });
    expect(parseAmount("bags EUR 12,5 million")).toEqual({ amount: 12_500_000, currency: "EUR" });
    expect(parseAmount("£1.2bn exit")).toEqual({ amount: 1_200_000_000, currency: "GBP" });
    expect(parseAmount("no money here")).toBeNull();
  });
  it("reads rounds", () => {
    expect(parseRound("Acme closes Series B")).toBe("series b");
    expect(parseRound("pre-seed round")).toBe("pre-seed");
    expect(parseRound("raises €5M")).toBeNull();
  });
});

describe("parseFundingTitle (real headlines from 2026-12-02 feeds)", () => {
  it("handles '<Company> raises'", () => {
    expect(parseFundingTitle("EXCLUSIVE: Sones raises €920.6k and launches multiplayer personal AI agent that acts on users’ behalf")).toMatchObject({
      company: "Sones", amount: 920_600, currency: "EUR",
    });
  });
  it("handles 'emerges from stealth with'", () => {
    expect(parseFundingTitle("Backwater emerges from stealth with $2M to bring CO₂ storage directly to industrial facilities")).toMatchObject({
      company: "Backwater", amount: 2_000_000, currency: "USD",
    });
  });
  it("handles 'With X in funding, Country’s Company ...' and takes the country", () => {
    expect(parseFundingTitle("With €4 million in funding, France’s Initiativ prepares to launch its next-generation commodities exchange")).toMatchObject({
      company: "Initiativ", country: "FR", amount: 4_000_000,
    });
  });
  it("strips location lead-ins", () => {
    expect(parseFundingTitle("Berlin-based Acme secures €12M Series A to expand")).toMatchObject({ company: "Acme", country: "DE", round: "series a" });
    expect(parseFundingTitle("German fintech Kontist raises €5M")).toMatchObject({ company: "Kontist", country: "DE" });
  });
  it("finds the name after a long description and countries from -based cities", () => {
    expect(parseFundingTitle("French EU carbon trading fintech Initiativ raises €4M")).toMatchObject({ company: "Initiativ", country: "FR" });
    expect(parseFundingTitle("Eindhoven-based LionVolt raises €31 million to reduce Europe\u2019s reliance on China")).toMatchObject({
      company: "LionVolt", country: "NL", amount: 31_000_000,
    });
  });

  it("skips VC fund launches, non-funding and unclear headlines", () => {
    expect(parseFundingTitle("From energy to space: Planet A launches €200 million second fund to back Europe’s foundational technologies")).toBeNull();
    expect(parseFundingTitle("OPINION: The answer to a successful exit goes beyond valuation")).toBeNull();
    expect(parseFundingTitle("OpenAI rolls out AI assistant dots in UK")).toBeNull();
    expect(parseFundingTitle("why this startup that raises money in a weird way raises $3M")).toBeNull();
  });
});

describe("strength", () => {
  it("grows with size and priced rounds", () => {
    expect(fundingStrength(500_000, null)).toBe(0.5);
    expect(fundingStrength(2_000_000, "seed")).toBe(0.7);
    expect(fundingStrength(20_000_000, "series b")).toBe(0.8);
  });
});

const RSS = `<?xml version="1.0"?><rss><channel>
<item><title><![CDATA[EXCLUSIVE: Sones raises €920.6k and launches AI agent]]></title><link>https://news.example/sones</link>
<pubDate>Mon, 01 Dec 2026 09:00:00 +0000</pubDate><description><![CDATA[<p>Sones, a Berlin startup&#8230;</p>]]></description></item>
<item><title>Berlin-based Acme secures &#8364;12M Series A</title><link>https://news.example/acme</link>
<pubDate>Sun, 30 Nov 2026 09:00:00 +0000</pubDate><description>Acme &amp; co</description></item>
<item><title>Old GmbH raises €3M</title><link>https://news.example/old</link><pubDate>Mon, 01 Sep 2026 09:00:00 +0000</pubDate></item>
<item><title>OPINION: exits</title><link>https://news.example/op</link><pubDate>Mon, 01 Dec 2026 09:00:00 +0000</pubDate></item>
</channel></rss>`;

describe("fundingSignals dedup", () => {
  it("merges the same company from several feeds into one signal with all sources", () => {
    const items = [
      { title: "LionVolt raises €31M to drive battery innovation", link: "https://a.example/1", pubDate: "Mon, 01 Dec 2026 09:00:00 +0000", description: "", feed: "a" },
      { title: "Eindhoven-based LionVolt raises €31 million", link: "https://b.example/2", pubDate: "Mon, 01 Dec 2026 10:00:00 +0000", description: "", feed: "b" },
    ];
    const out = fundingSignals(items, { now: NOW });
    expect(out).toHaveLength(1);
    expect(out[0]!.payload.sources).toEqual(["https://a.example/1", "https://b.example/2"]);
    expect(out[0]!.account?.country).toBe("NL");
    expect(out[0]!.dedupKey).toBe("funding:lionvolt:2026-12");
  });
});

describe("fundingSignals", () => {
  it("parses RSS into dated, sourced signals and skips old and unclear items", () => {
    const items = parseRss(RSS, "test");
    expect(items).toHaveLength(4);
    expect(items[0]!.description).toBe("Sones, a Berlin startup\u2026");
    expect(items[1]!.title).toBe("Berlin-based Acme secures €12M Series A");
    const out = fundingSignals(items, { now: NOW });
    expect(out.map((s) => s.company)).toEqual(["Acme", "Sones"]);
    const s = out.find((x) => x.company === "Sones")!;
    expect(s.summary).toBe("Sones raised EUR 920.6K");
    expect(s.evidenceUrl).toBe("https://news.example/sones");
    expect(s.observedAt).toBe("2026-12-01T09:00:00.000Z");
  });

  it("stores with the account country and dedups", () => {
    const db = openDb(":memory:");
    const items = parseRss(RSS, "test");
    const out = fundingSignals(items, { now: NOW });
    expect(out.map((s) => s.company).sort()).toEqual(["Acme", "Sones"]);
    expect(storeSignals(db, out)).toEqual({ inserted: 2, duplicate: 0, suppressed: [] });
    expect(storeSignals(db, out).duplicate).toBe(2);
    expect(db.prepare("SELECT country FROM accounts WHERE name='Acme'").get()).toEqual({ country: "DE" });
  });
});
