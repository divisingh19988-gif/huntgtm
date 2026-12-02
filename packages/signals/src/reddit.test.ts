import { describe, expect, it } from "vitest";
import { openDb } from "@huntgtm/core";
import { classifyPost, fetchRedditSignals, parseListing, redditSignals, searchUrl, type RedditPost } from "./reddit.ts";
import { storeSignals } from "./hiring.ts";

const NOW = new Date("2026-12-02T12:00:00Z");
const post = (o: Partial<RedditPost>): RedditPost => ({
  id: "abc",
  title: "Any good alternative to Apollo for EU contacts?",
  selftext: "We are a 10 person team in Berlin.",
  author: "growthperson",
  subreddit: "sales",
  permalink: "/r/sales/comments/abc/any_good_alternative/",
  created_utc: Date.parse("2026-11-30T10:00:00Z") / 1000,
  num_comments: 12,
  score: 30,
  ...o,
});

describe("classifyPost", () => {
  it("finds asks, complaints about competitors, and ignores the rest", () => {
    expect(classifyPost(post({}), ["Apollo"])).toEqual({ kind: "ask", competitor: "Apollo" });
    expect(classifyPost(post({ title: "Apollo is so expensive now, switching from it", selftext: "" }), ["Apollo"])).toEqual({ kind: "complaint", competitor: "Apollo" });
    expect(classifyPost(post({ title: "What CRM do you use?", selftext: "" }), [])).toEqual({ kind: "ask", competitor: null });
    expect(classifyPost(post({ title: "Closed our biggest deal today", selftext: "So happy." }), ["Apollo"])).toBeNull();
    expect(classifyPost(post({ title: "Apollonia is a great name", selftext: "hate it" }), ["Apollo"])).toBeNull();
  });
});

describe("redditSignals", () => {
  it("builds listening signals with no company, deduped, fresh only", () => {
    const out = redditSignals(
      [
        { phrase: "alternative to apollo", posts: [post({}), post({ id: "old", created_utc: Date.parse("2026-09-01T00:00:00Z") / 1000 })] },
        { phrase: "apollo", posts: [post({}), post({ id: "bot", author: "AutoModerator" })] },
      ],
      { phrases: [], competitors: ["Apollo"], now: NOW },
    );
    expect(out).toHaveLength(1);
    const s = out[0]!;
    expect(s.company).toBe("");
    expect(s.type).toBe("ask");
    expect(s.strength).toBe(0.75);
    expect(s.evidenceUrl).toBe("https://www.reddit.com/r/sales/comments/abc/any_good_alternative/");
    expect(s.summary).toBe('u/growthperson asked on r/sales: "Any good alternative to Apollo for EU contacts?"');
  });

  it("stores without creating an account", () => {
    const db = openDb(":memory:");
    const out = redditSignals([{ phrase: "x", posts: [post({})] }], { phrases: [], competitors: ["Apollo"], now: NOW });
    expect(storeSignals(db, out)).toEqual({ inserted: 1, duplicate: 0, suppressed: [] });
    expect(db.prepare("SELECT count(*) AS n FROM accounts").get()).toEqual({ n: 0 });
    expect(db.prepare("SELECT account_id FROM signals").get()).toEqual({ account_id: null });
  });
});

describe("parseListing and searchUrl", () => {
  it("parses a listing and drops malformed children", () => {
    expect(parseListing({ data: { children: [{ data: post({}) }, { data: { id: 1 } }, {}] } })).toHaveLength(1);
    expect(parseListing({})).toEqual([]);
  });
  it("quotes the phrase and restricts to subreddits", () => {
    const u = new URL(searchUrl("alternative to apollo", ["sales", "startups"]));
    expect(u.pathname).toBe("/r/sales+startups/search");
    expect(u.searchParams.get("q")).toBe('"alternative to apollo"');
    expect(u.searchParams.get("restrict_sr")).toBe("1");
  });
});

describe("fetchRedditSignals", () => {
  it("returns [] without credentials and never calls the network", async () => {
    let called = false;
    const f = (async () => { called = true; return new Response("{}"); }) as typeof fetch;
    expect(await fetchRedditSignals({ phrases: ["x"] }, f, {})).toEqual([]);
    expect(called).toBe(false);
  });

  it("gets an app-only token, then searches with it", async () => {
    const calls: { url: string; auth: string }[] = [];
    const f = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      calls.push({ url: u, auth: String((init?.headers as Record<string, string>)?.Authorization ?? "") });
      if (u.includes("access_token")) return Response.json({ access_token: "tok" });
      return Response.json({ data: { children: [{ data: post({ created_utc: Date.now() / 1000 }) }] } });
    }) as typeof fetch;
    const out = await fetchRedditSignals({ phrases: ["alternative to apollo"], competitors: ["Apollo"] }, f, {
      HUNTGTM_REDDIT_CLIENT_ID: "id",
      HUNTGTM_REDDIT_CLIENT_SECRET: "secret",
    });
    expect(out).toHaveLength(1);
    expect(calls[0]!.auth).toBe(`Basic ${Buffer.from("id:secret").toString("base64")}`);
    expect(calls[1]!.url.startsWith("https://oauth.reddit.com/search")).toBe(true);
    expect(calls[1]!.auth).toBe("Bearer tok");
  });
});
