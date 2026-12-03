import { randomUUID } from "node:crypto";

/** Why LinkedIn refused an action. `limit` triggers back-off; `already` is harmless. */
export class LinkedInError extends Error {
  readonly kind: "limit" | "already" | "not_found" | "auth" | "other";
  constructor(kind: LinkedInError["kind"], message: string) {
    super(message);
    this.name = "LinkedInError";
    this.kind = kind;
  }
}

export type Relation = { providerId: string; publicIdentifier: string; connectedAt: string };
export type InboundLinkedIn = { providerId: string; fromProviderId: string; text: string; receivedAt: string };
export type PostEngager = { name: string; headline: string; profileUrl: string; providerId?: string; kind: "reaction" | "comment"; at?: string };

/** The activity id in a LinkedIn post URL (/posts/...-activity-123-... or /feed/update/urn:li:activity:123). */
export function postActivityId(url: string): string {
  const m = /activity[-:](\d{10,25})/i.exec(url);
  if (!m?.[1]) throw new LinkedInError("not_found", `not a LinkedIn post URL: ${url}`);
  return m[1];
}

export interface LinkedInClient {
  readonly name: string;
  readonly live: boolean;
  /** LinkedIn's id for a profile, from its public URL slug. */
  resolve(publicIdentifier: string): Promise<string>;
  invite(providerId: string, note?: string): Promise<{ providerId: string }>;
  message(providerId: string, text: string): Promise<{ providerId: string }>;
  /** Connections made since a time (accepted invitations show up here, sometimes hours late). */
  relations(since: Date): Promise<Relation[]>;
  /** Messages received since a time. */
  inbox(since: Date): Promise<InboundLinkedIn[]>;
  /** People who reacted to or commented on a post. */
  postEngagers(postUrl: string): Promise<PostEngager[]>;
}

/** The slug in linkedin.com/in/<slug>. */
export function publicIdentifier(url: string): string {
  const m = /linkedin\.com\/in\/([^/?#]+)/i.exec(url);
  if (!m?.[1]) throw new LinkedInError("not_found", `not a LinkedIn profile URL: ${url}`);
  return decodeURIComponent(m[1]).toLowerCase();
}

/** Records instead of acting. The default. */
export class DryRunLinkedIn implements LinkedInClient {
  readonly name = "dry-run";
  readonly live = false;
  readonly log: { action: "invite" | "message"; to: string; text: string }[] = [];
  /** Tests can script acceptances and replies. */
  acceptances: Relation[] = [];
  replies: InboundLinkedIn[] = [];
  /** Tests can make invites fail with a limit after N successes. */
  limitAfter = Infinity;
  async resolve(id: string) {
    return `urn:li:${id}`;
  }
  async invite(providerId: string, note?: string) {
    if (this.log.filter((l) => l.action === "invite").length >= this.limitAfter) throw new LinkedInError("limit", "weekly invitation limit");
    this.log.push({ action: "invite", to: providerId, text: note ?? "" });
    return { providerId: `dryrun:${randomUUID()}` };
  }
  async message(providerId: string, text: string) {
    this.log.push({ action: "message", to: providerId, text });
    return { providerId: `dryrun:${randomUUID()}` };
  }
  async relations(since: Date) {
    return this.acceptances.filter((r) => r.connectedAt >= since.toISOString());
  }
  async inbox(since: Date) {
    return this.replies.filter((r) => r.receivedAt >= since.toISOString());
  }
  engagers: PostEngager[] = [];
  async postEngagers(postUrl: string) {
    postActivityId(postUrl);
    return this.engagers;
  }
}

type Fetch = typeof globalThis.fetch;

/**
 * Unipile API (developer.unipile.com, read 2026-12-02). Acts on the user's own
 * LinkedIn account. Needs HUNTGTM_UNIPILE_DSN, HUNTGTM_UNIPILE_API_KEY and the
 * connected account id. Tested against a mocked API only.
 */
export class UnipileLinkedIn implements LinkedInClient {
  readonly name = "unipile";
  readonly live = true;
  private readonly base: string;
  private readonly key: string;
  private readonly accountId: string;
  private readonly f: Fetch;
  constructor(opts: { dsn: string; apiKey: string; accountId: string }, f: Fetch = fetch) {
    this.base = `https://${opts.dsn.replace(/^https?:\/\//, "").replace(/\/+$/, "")}/api/v1`;
    this.key = opts.apiKey;
    this.accountId = opts.accountId;
    this.f = f;
  }

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await this.f(`${this.base}${path}`, {
      method,
      headers: { "X-API-KEY": this.key, Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.ok) return (await res.json()) as T;
    const text = await res.text();
    const type = (() => { try { return String((JSON.parse(text) as { type?: string }).type ?? ""); } catch { return ""; } })();
    if (res.status === 401 || res.status === 403) throw new LinkedInError("auth", `unipile ${res.status}: reconnect the account`);
    if (res.status === 404) throw new LinkedInError("not_found", `unipile 404 on ${path}`);
    if (res.status === 429 || /limit|cannot_resend_yet/i.test(type)) throw new LinkedInError("limit", `unipile ${res.status} ${type}`.trim());
    if (/already_invited|already_connected/i.test(type)) throw new LinkedInError("already", `unipile ${type}`);
    throw new LinkedInError("other", `unipile ${res.status}: ${text.slice(0, 200)}`);
  }

  async resolve(publicId: string) {
    const r = await this.call<{ provider_id?: string }>("GET", `/users/${encodeURIComponent(publicId)}?account_id=${encodeURIComponent(this.accountId)}`);
    if (!r.provider_id) throw new LinkedInError("not_found", `no LinkedIn id for ${publicId}`);
    return r.provider_id;
  }
  async invite(providerId: string, note?: string) {
    if (note && note.length > 300) throw new LinkedInError("other", "invitation note over 300 characters");
    const r = await this.call<{ invitation_id?: string }>("POST", "/users/invite", { account_id: this.accountId, provider_id: providerId, ...(note ? { message: note } : {}) });
    return { providerId: `unipile:invite:${r.invitation_id ?? randomUUID()}` };
  }
  async message(providerId: string, text: string) {
    const r = await this.call<{ chat_id?: string; message_id?: string }>("POST", "/chats", { account_id: this.accountId, attendees_ids: [providerId], text });
    return { providerId: `unipile:msg:${r.message_id ?? r.chat_id ?? randomUUID()}` };
  }
  async relations(since: Date) {
    const r = await this.call<{ items?: { member_id?: string; provider_id?: string; public_identifier?: string; created_at?: number | string }[] }>(
      "GET", `/users/relations?account_id=${encodeURIComponent(this.accountId)}&limit=100`,
    );
    return (r.items ?? [])
      .map((i) => ({
        providerId: String(i.provider_id ?? i.member_id ?? ""),
        publicIdentifier: String(i.public_identifier ?? "").toLowerCase(),
        connectedAt: new Date(typeof i.created_at === "number" ? i.created_at : Date.parse(String(i.created_at ?? 0))).toISOString(),
      }))
      .filter((x) => x.providerId && x.connectedAt >= since.toISOString());
  }
  async inbox(since: Date) {
    const r = await this.call<{ items?: { id?: string; sender_id?: string; text?: string; timestamp?: string; is_sender?: number | boolean }[] }>(
      "GET", `/messages?account_id=${encodeURIComponent(this.accountId)}&after=${encodeURIComponent(since.toISOString())}&limit=100`,
    );
    return (r.items ?? [])
      .filter((m) => !m.is_sender && m.id && m.sender_id)
      .map((m) => ({ providerId: `unipile:${m.id}`, fromProviderId: String(m.sender_id), text: String(m.text ?? ""), receivedAt: String(m.timestamp ?? new Date().toISOString()) }));
  }
  async postEngagers(postUrl: string) {
    const acc = `account_id=${encodeURIComponent(this.accountId)}`;
    const post = await this.call<{ social_id?: string }>("GET", `/posts/${encodeURIComponent(postActivityId(postUrl))}?${acc}`);
    if (!post.social_id) throw new LinkedInError("not_found", "post has no social_id");
    const sid = encodeURIComponent(post.social_id);
    const reactions = await this.call<{ items?: { author?: UnipileAuthor }[] }>("GET", `/posts/${sid}/reactions?${acc}&limit=100`);
    const comments = await this.call<{ items?: { author?: UnipileAuthor; date?: string }[] }>("GET", `/posts/${sid}/comments?${acc}&limit=100`);
    const out = new Map<string, PostEngager>();
    for (const r of reactions.items ?? []) { const e = engagerFrom(r.author, "reaction"); if (e) out.set(e.profileUrl, e); }
    for (const c of comments.items ?? []) { const e = engagerFrom(c.author, "comment", c.date); if (e) out.set(e.profileUrl, e); } // a comment beats a reaction
    return [...out.values()];
  }
}

export type UnipileAuthor = { id?: string; name?: string; headline?: string; profile_url?: string; public_identifier?: string };

function engagerFrom(a: UnipileAuthor | undefined, kind: "reaction" | "comment", at?: string): PostEngager | null {
  const url = a?.profile_url ?? (a?.public_identifier ? `https://www.linkedin.com/in/${a.public_identifier}` : "");
  if (!a?.name || !/linkedin\.com\/in\//i.test(url)) return null; // company pages and hidden profiles are skipped
  return { name: a.name, headline: a.headline ?? "", profileUrl: url, providerId: a.id, kind, at };
}

export function unipileFromEnv(env = process.env, f: Fetch = fetch): UnipileLinkedIn | null {
  const { HUNTGTM_UNIPILE_DSN: dsn, HUNTGTM_UNIPILE_API_KEY: apiKey, HUNTGTM_UNIPILE_ACCOUNT_ID: accountId } = env;
  return dsn && apiKey && accountId ? new UnipileLinkedIn({ dsn, apiKey, accountId }, f) : null;
}
