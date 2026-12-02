import { describe, expect, it } from "vitest";
import { buildMime, DryRunTransport, GmailTransport, gmailFromEnv, type OutgoingEmail } from "./email.ts";

const msg: OutgoingEmail = {
  from: { name: "Sam Example", address: "sam@sender.example" },
  to: { name: "Jana Müller", address: "jana@acme.example" },
  subject: "Grüße zur Rolle",
  body: "Hallo Jana,\nzwei Zeilen.\n\nSam",
  unsubscribe: "optout@sender.example",
};

describe("buildMime", () => {
  it("builds a plain-text message with encoded non-ASCII headers and CRLF", () => {
    const m = buildMime(msg, { messageId: "abc", date: new Date("2026-12-02T10:00:00Z") });
    expect(m).toContain("From: Sam Example <sam@sender.example>\r\n");
    expect(m).toContain(`To: =?UTF-8?B?${Buffer.from("Jana Müller").toString("base64")}?= <jana@acme.example>`);
    expect(m).toContain(`Subject: =?UTF-8?B?${Buffer.from("Grüße zur Rolle").toString("base64")}?=`);
    expect(m).toContain("Content-Type: text/plain; charset=UTF-8");
    expect(m).toContain("List-Unsubscribe: <mailto:optout@sender.example?subject=unsubscribe>");
    expect(m).toContain("Message-ID: <abc@sender.example>");
    expect(m.endsWith("\r\n\r\nHallo Jana,\r\nzwei Zeilen.\r\n\r\nSam\r\n")).toBe(true);
    expect(m).not.toMatch(/text\/html|<img/i);
  });

  it("refuses header injection and bad addresses", () => {
    expect(() => buildMime({ ...msg, subject: "hi\r\nBcc: victim@x.example" })).toThrow(/line break/);
    expect(() => buildMime({ ...msg, to: { name: "x\nBcc: y", address: "a@b.example" } })).toThrow(/line break/);
    expect(() => buildMime({ ...msg, to: { name: "x", address: "a@b.example>, c@d.example" } })).toThrow(/invalid address/);
    expect(() => buildMime({ ...msg, unsubscribe: "nope" })).toThrow(/invalid address/);
  });
});

describe("DryRunTransport", () => {
  it("records instead of sending", async () => {
    const t = new DryRunTransport();
    const r = await t.send(msg);
    expect(t.live).toBe(false);
    expect(r.providerId).toMatch(/^dryrun:/);
    expect(t.outbox).toHaveLength(1);
  });
});

describe("GmailTransport (mocked API)", () => {
  it("refreshes a token once, then sends base64url raw MIME", async () => {
    const calls: { url: string; body: string; auth?: string }[] = [];
    const f = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), body: String(init?.body), auth: (init?.headers as Record<string, string>)?.Authorization });
      if (String(url).includes("oauth2")) return Response.json({ access_token: "at", expires_in: 3600 });
      return Response.json({ id: "g123" });
    }) as typeof fetch;
    const t = new GmailTransport({ clientId: "c", clientSecret: "s", refreshToken: "r" }, f);
    expect(await t.send(msg)).toEqual({ providerId: "gmail:g123" });
    await t.send(msg);
    expect(calls.filter((c) => c.url.includes("oauth2"))).toHaveLength(1);
    expect(calls[0]!.body).toContain("grant_type=refresh_token");
    const send = calls[1]!;
    expect(send.url).toBe("https://gmail.googleapis.com/gmail/v1/users/me/messages/send");
    expect(send.auth).toBe("Bearer at");
    const raw = JSON.parse(send.body).raw as string;
    expect(raw).not.toMatch(/[+/=]/);
    expect(Buffer.from(raw, "base64url").toString()).toContain("To: =?UTF-8?B?");
  });

  it("surfaces API errors", async () => {
    const f = (async (url: string | URL | Request) =>
      String(url).includes("oauth2") ? Response.json({ access_token: "at" }) : new Response("quota", { status: 429 })) as typeof fetch;
    await expect(new GmailTransport({ clientId: "c", clientSecret: "s", refreshToken: "r" }, f).send(msg)).rejects.toThrow(/429/);
  });

  it("is only built when all three variables are set", () => {
    expect(gmailFromEnv({})).toBeNull();
    expect(gmailFromEnv({ HUNTGTM_GMAIL_CLIENT_ID: "c", HUNTGTM_GMAIL_CLIENT_SECRET: "s" })).toBeNull();
    expect(gmailFromEnv({ HUNTGTM_GMAIL_CLIENT_ID: "c", HUNTGTM_GMAIL_CLIENT_SECRET: "s", HUNTGTM_GMAIL_REFRESH_TOKEN: "r" })).toBeInstanceOf(GmailTransport);
  });
});
