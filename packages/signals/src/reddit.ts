import type { SignalDraft } from "./hiring.ts";

/**
 * Reddit "asks" and complaints. Reddit refuses unauthenticated API calls
 * (HTTP 403, checked 2026-12-02), so this uses a free Reddit "script" app with
 * application-only OAuth. Set HUNTGTM_REDDIT_CLIENT_ID and
 * HUNTGTM_REDDIT_CLIENT_SECRET; without them the source returns nothing.
 *
 * Reddit users are anonymous handles, so these are listening signals with no
 * company attached: read the thread, answer in it yourself.
 */

export type RedditPost = {
  id: string;
  title: string;
  selftext: string;
  author: string;
  subreddit: string;
  permalink: string;
  created_utc: number;
  num_comments: number;
  score: number;
};

export type RedditSignal = SignalDraft & {
  type: "ask" | "complaint";
  payload: { subreddit: string; author: string; phrase: string; competitor: string | null; comments: number; score: number };
};

type Fetch = typeof globalThis.fetch;
const UA = "huntgtm/0.1 (open-source signal research; +https://github.com/divisingh19988-gif/huntgtm)";

export async function redditToken(clientId: string, clientSecret: string, f: Fetch = fetch): Promise<string> {
  const res = await f("https://www.reddit.com/api/v1/access_token", {
    method: "POST",
    headers: {
      Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`,
      "Content-Type": "application/x-www-form-urlencoded",
      "User-Agent": UA,
    },
    body: "grant_type=client_credentials",
  });
  if (!res.ok) throw new Error(`reddit token HTTP ${res.status}`);
  const j = (await res.json()) as { access_token?: string };
  if (!j.access_token) throw new Error("reddit token missing in response");
  return j.access_token;
}

export function searchUrl(phrase: string, subreddits: string[] = [], limit = 25): string {
  const q = new URLSearchParams({ q: `"${phrase}"`, sort: "new", t: "month", limit: String(limit), type: "link" });
  if (subreddits.length) {
    q.set("restrict_sr", "1");
    return `https://oauth.reddit.com/r/${subreddits.map(encodeURIComponent).join("+")}/search?${q}`;
  }
  return `https://oauth.reddit.com/search?${q}`;
}

export function parseListing(body: unknown): RedditPost[] {
  const children = (body as { data?: { children?: { data?: Partial<RedditPost> }[] } })?.data?.children;
  if (!Array.isArray(children)) return [];
  return children
    .map((c) => c.data)
    .filter((d): d is RedditPost => !!d && typeof d.id === "string" && typeof d.title === "string" && typeof d.permalink === "string")
    .map((d) => ({ ...d, selftext: d.selftext ?? "", author: d.author ?? "[deleted]" }));
}

const ASK = /\b(looking for|recommend(?:ation)?s?|any (?:good )?(?:tool|app|software|alternative)s?|alternatives? (?:to|for)|what (?:do you|tool|software) use|best (?:tool|app|software|way)|suggestions?|switch(?:ing)? from|replace|which (?:tool|crm|platform))\b/i;
const NEGATIVE = /\b(hate|frustrat\w*|annoy\w*|terrible|awful|worst|expensive|overpriced|leaving|cancel\w*|switch(?:ing)? (?:away )?from|done with|fed up|broken|bugg?y|support is)\b/i;

/** Classify a post: an ask, a complaint about a named competitor, or nothing. */
export function classifyPost(post: Pick<RedditPost, "title" | "selftext">, competitors: string[]): { kind: "ask" | "complaint"; competitor: string | null } | null {
  const text = `${post.title}\n${post.selftext}`;
  const competitor = competitors.find((c) => new RegExp(`\\b${c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(text)) ?? null;
  if (competitor && NEGATIVE.test(text)) return { kind: "complaint", competitor };
  if (ASK.test(text) || /\?\s*$/.test(post.title)) return { kind: "ask", competitor };
  return null;
}

export type RedditOptions = { phrases: string[]; competitors?: string[]; subreddits?: string[]; maxAgeDays?: number; now?: Date };

export function redditSignals(results: { phrase: string; posts: RedditPost[] }[], opts: RedditOptions): RedditSignal[] {
  const now = (opts.now ?? new Date()).getTime();
  const maxAge = (opts.maxAgeDays ?? 30) * 86_400_000;
  const seen = new Set<string>();
  const out: RedditSignal[] = [];
  for (const { phrase, posts } of results) {
    for (const p of posts) {
      if (seen.has(p.id) || p.author === "[deleted]" || p.author === "AutoModerator") continue;
      const at = p.created_utc * 1000;
      if (now - at > maxAge) continue;
      const c = classifyPost(p, opts.competitors ?? []);
      if (!c) continue;
      seen.add(p.id);
      const strength = Math.min(1, (c.kind === "complaint" ? 0.8 : 0.65) + (p.num_comments >= 10 ? 0.1 : 0));
      out.push({
        dedupKey: `reddit:${p.id}`,
        type: c.kind,
        company: "",
        summary:
          c.kind === "complaint"
            ? `u/${p.author} is unhappy with ${c.competitor} on r/${p.subreddit}: "${p.title.slice(0, 120)}"`
            : `u/${p.author} asked on r/${p.subreddit}: "${p.title.slice(0, 120)}"`,
        evidenceUrl: `https://www.reddit.com${p.permalink}`,
        excerpt: p.selftext.slice(0, 280),
        strength,
        observedAt: new Date(at).toISOString(),
        payload: { subreddit: p.subreddit, author: p.author, phrase, competitor: c.competitor, comments: p.num_comments, score: p.score },
      });
    }
  }
  return out.sort((a, b) => b.strength - a.strength);
}

/** Search each phrase and return signals. Needs credentials; returns [] without them. */
export async function fetchRedditSignals(opts: RedditOptions, f: Fetch = fetch, env = process.env): Promise<RedditSignal[]> {
  const id = env.HUNTGTM_REDDIT_CLIENT_ID;
  const secret = env.HUNTGTM_REDDIT_CLIENT_SECRET;
  if (!id || !secret) {
    console.error("[reddit] HUNTGTM_REDDIT_CLIENT_ID / HUNTGTM_REDDIT_CLIENT_SECRET not set - skipping");
    return [];
  }
  const token = await redditToken(id, secret, f);
  const results: { phrase: string; posts: RedditPost[] }[] = [];
  for (const phrase of opts.phrases.slice(0, 10)) {
    const res = await f(searchUrl(phrase, opts.subreddits), { headers: { Authorization: `Bearer ${token}`, "User-Agent": UA } });
    if (!res.ok) {
      console.error(`[reddit] search "${phrase}" HTTP ${res.status}`);
      continue;
    }
    results.push({ phrase, posts: parseListing(await res.json()) });
  }
  return redditSignals(results, opts);
}
