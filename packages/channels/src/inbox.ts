export type InboundEmail = {
  providerId: string;
  threadId?: string;
  from: string;
  subject: string;
  body: string;
  receivedAt: string;
  inReplyTo?: string;
};

type Fetch = typeof globalThis.fetch;
type GmailPart = { mimeType?: string; body?: { data?: string }; parts?: GmailPart[] };
type GmailMessage = {
  id: string;
  threadId?: string;
  internalDate?: string;
  payload?: GmailPart & { headers?: { name: string; value: string }[] };
};

/** Text of the first text/plain part, falling back to stripped text/html. */
export function plainText(part: GmailPart | undefined): string {
  if (!part) return "";
  const decode = (d?: string) => (d ? Buffer.from(d, "base64url").toString("utf8") : "");
  const walk = (p: GmailPart, type: string): string | null => {
    if (p.mimeType === type && p.body?.data) return decode(p.body.data);
    for (const c of p.parts ?? []) {
      const r = walk(c, type);
      if (r) return r;
    }
    return null;
  };
  const text = walk(part, "text/plain");
  if (text) return text;
  const html = walk(part, "text/html");
  return html ? html.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").trim() : decode(part.body?.data);
}

/** Drop the quoted earlier message so only the new reply is classified. */
export function stripQuoted(body: string): string {
  const lines = body.split(/\r?\n/);
  const cut = lines.findIndex((l) =>
    /^>/.test(l) || /^(On .+ wrote:|Am .+ schrieb .+:|-{2,}\s*Original Message|Von: |From: .+@)/i.test(l.trim()),
  );
  return (cut === -1 ? lines : lines.slice(0, cut)).join("\n").trim();
}

export function parseGmailMessage(m: GmailMessage): InboundEmail {
  const h = (n: string) => m.payload?.headers?.find((x) => x.name.toLowerCase() === n)?.value ?? "";
  const from = /<([^>]+)>/.exec(h("from"))?.[1] ?? h("from").trim();
  return {
    providerId: `gmail:${m.id}`,
    threadId: m.threadId,
    from: from.toLowerCase(),
    subject: h("subject"),
    body: stripQuoted(plainText(m.payload)),
    receivedAt: new Date(Number(m.internalDate ?? Date.now())).toISOString(),
    inReplyTo: h("in-reply-to") || undefined,
  };
}

/** Reads replies through the Gmail API. Needs the gmail.readonly scope. */
export class GmailInbox {
  private readonly token: () => Promise<string>;
  private readonly f: Fetch;
  constructor(token: () => Promise<string>, f: Fetch = fetch) {
    this.token = token;
    this.f = f;
  }

  async fetchSince(since: Date, max = 100): Promise<InboundEmail[]> {
    const auth = { Authorization: `Bearer ${await this.token()}` };
    const q = encodeURIComponent(`in:inbox -from:me after:${Math.floor(since.getTime() / 1000)}`);
    const list = await this.f(`https://gmail.googleapis.com/gmail/v1/users/me/messages?q=${q}&maxResults=${max}`, { headers: auth });
    if (!list.ok) throw new Error(`gmail list HTTP ${list.status}`);
    const ids = ((await list.json()) as { messages?: { id: string }[] }).messages ?? [];
    const out: InboundEmail[] = [];
    for (const { id } of ids) {
      const r = await this.f(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(id)}?format=full`, { headers: auth });
      if (!r.ok) continue;
      out.push(parseGmailMessage((await r.json()) as GmailMessage));
    }
    return out;
  }
}
