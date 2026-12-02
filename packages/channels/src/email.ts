import { randomUUID } from "node:crypto";

export type OutgoingEmail = {
  from: { name: string; address: string };
  to: { name: string; address: string };
  subject: string;
  body: string;
  /** Address for one-click opt-out (List-Unsubscribe). */
  unsubscribe?: string;
  inReplyTo?: string;
};

export type SendResult = { providerId: string };

export interface EmailTransport {
  readonly name: string;
  /** True only for transports that really deliver mail. */
  readonly live: boolean;
  send(msg: OutgoingEmail): Promise<SendResult>;
}

/** Header values may never contain CR or LF: that is how header injection works. */
function header(value: string, field: string): string {
  if (/[\r\n]/.test(value)) throw new Error(`${field} contains a line break`);
  return value;
}

const ADDRESS = /^[^\s@<>",]+@[^\s@<>",]+\.[^\s@<>",]+$/;
function mailbox(m: { name: string; address: string }, field: string): string {
  if (!ADDRESS.test(m.address)) throw new Error(`${field} has an invalid address`);
  const name = header(m.name, field).replace(/"/g, "'");
  return name ? `${encodeWord(name)} <${m.address}>` : m.address;
}

/** RFC 2047 encode non-ASCII header text (names and subjects with umlauts). */
function encodeWord(s: string): string {
  // eslint-disable-next-line no-control-regex
  return /^[\x20-\x7e]*$/.test(s) ? (/[(),:;<>@[\]\\]/.test(s) ? `"${s}"` : s) : `=?UTF-8?B?${Buffer.from(s, "utf8").toString("base64")}?=`;
}

/** A plain-text RFC 5322 message. No HTML, no tracking pixels. */
export function buildMime(msg: OutgoingEmail, opts: { messageId?: string; date?: Date } = {}): string {
  const domain = msg.from.address.split("@")[1];
  const lines = [
    `From: ${mailbox(msg.from, "From")}`,
    `To: ${mailbox(msg.to, "To")}`,
    `Subject: ${encodeWord(header(msg.subject, "Subject"))}`,
    `Date: ${(opts.date ?? new Date()).toUTCString()}`,
    `Message-ID: <${opts.messageId ?? randomUUID()}@${domain}>`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: 8bit",
  ];
  if (msg.inReplyTo) lines.push(`In-Reply-To: ${header(msg.inReplyTo, "In-Reply-To")}`, `References: ${msg.inReplyTo}`);
  if (msg.unsubscribe) {
    if (!ADDRESS.test(msg.unsubscribe)) throw new Error("unsubscribe has an invalid address");
    lines.push(`List-Unsubscribe: <mailto:${msg.unsubscribe}?subject=unsubscribe>`);
  }
  const body = msg.body.replace(/\r?\n/g, "\r\n");
  return `${lines.join("\r\n")}\r\n\r\n${body}\r\n`;
}

/** Records instead of sending. The default everywhere. */
export class DryRunTransport implements EmailTransport {
  readonly name = "dry-run";
  readonly live = false;
  readonly outbox: { mime: string; msg: OutgoingEmail; providerId: string }[] = [];
  async send(msg: OutgoingEmail): Promise<SendResult> {
    const providerId = `dryrun:${randomUUID()}`;
    this.outbox.push({ mime: buildMime(msg, { messageId: providerId.slice(7) }), msg, providerId });
    return { providerId };
  }
}

type Fetch = typeof globalThis.fetch;

export type GmailCredentials = { clientId: string; clientSecret: string; refreshToken: string };

/**
 * Sends through the Gmail API as the authorised user. Needs an OAuth client
 * and a refresh token with the gmail.send scope (see docs/CREDENTIALS.md).
 */
export class GmailTransport implements EmailTransport {
  readonly name = "gmail";
  readonly live = true;
  #token: { value: string; expires: number } | null = null;
  private readonly creds: GmailCredentials;
  private readonly f: Fetch;
  constructor(creds: GmailCredentials, f: Fetch = fetch) {
    this.creds = creds;
    this.f = f;
  }

  async accessToken(now = Date.now()): Promise<string> {
    if (this.#token && this.#token.expires - 60_000 > now) return this.#token.value;
    const res = await this.f("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: this.creds.clientId,
        client_secret: this.creds.clientSecret,
        refresh_token: this.creds.refreshToken,
        grant_type: "refresh_token",
      }).toString(),
    });
    if (!res.ok) throw new Error(`gmail token refresh HTTP ${res.status}`);
    const j = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!j.access_token) throw new Error("gmail token refresh returned no access_token");
    this.#token = { value: j.access_token, expires: now + (j.expires_in ?? 3600) * 1000 };
    return j.access_token;
  }

  async send(msg: OutgoingEmail): Promise<SendResult> {
    const raw = Buffer.from(buildMime(msg), "utf8").toString("base64url");
    const res = await this.f("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
      method: "POST",
      headers: { Authorization: `Bearer ${await this.accessToken()}`, "Content-Type": "application/json" },
      body: JSON.stringify({ raw }),
    });
    if (!res.ok) throw new Error(`gmail send HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const j = (await res.json()) as { id?: string };
    if (!j.id) throw new Error("gmail send returned no id");
    return { providerId: `gmail:${j.id}` };
  }
}

/** Build a Gmail transport from environment variables, or null when not configured. */
export function gmailFromEnv(env = process.env, f: Fetch = fetch): GmailTransport | null {
  const { HUNTGTM_GMAIL_CLIENT_ID: clientId, HUNTGTM_GMAIL_CLIENT_SECRET: clientSecret, HUNTGTM_GMAIL_REFRESH_TOKEN: refreshToken } = env;
  return clientId && clientSecret && refreshToken ? new GmailTransport({ clientId, clientSecret, refreshToken }, f) : null;
}
