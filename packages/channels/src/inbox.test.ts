import { describe, expect, it } from "vitest";
import { GmailInbox, parseGmailMessage, plainText, stripQuoted } from "./inbox.ts";

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64url");

describe("plainText and stripQuoted", () => {
  it("prefers text/plain, falls back to stripped html", () => {
    expect(plainText({ mimeType: "multipart/alternative", parts: [{ mimeType: "text/html", body: { data: b64("<p>hi</p>") } }, { mimeType: "text/plain", body: { data: b64("hi plain") } }] })).toBe("hi plain");
    expect(plainText({ mimeType: "text/html", body: { data: b64("<p>Hallo<br>Welt</p>") } })).toBe("Hallo\nWelt");
  });
  it("drops quoted history in English and German", () => {
    expect(stripQuoted("Sounds good, Tuesday?\n\nOn Mon, 1 Dec 2026, Sam wrote:\n> Hi Mara")).toBe("Sounds good, Tuesday?");
    expect(stripQuoted("Gerne.\nAm 01.12.2026 um 10:00 schrieb Sam <sam@x.example>:\n> Hallo")).toBe("Gerne.");
    expect(stripQuoted("Thanks\n> quoted")).toBe("Thanks");
  });
});

describe("parseGmailMessage", () => {
  it("extracts sender address, subject, body and time", () => {
    const m = parseGmailMessage({
      id: "abc", threadId: "t1", internalDate: String(Date.parse("2026-12-02T10:00:00Z")),
      payload: { mimeType: "text/plain", body: { data: b64("Let's talk next week.\n\nOn Tue Sam wrote:\n> x") }, headers: [
        { name: "From", value: "Mara Klein <Mara@Acme.example>" }, { name: "Subject", value: "Re: the role" }, { name: "In-Reply-To", value: "<m1@sender.example>" },
      ] },
    });
    expect(m).toEqual({
      providerId: "gmail:abc", threadId: "t1", from: "mara@acme.example", subject: "Re: the role",
      body: "Let's talk next week.", receivedAt: "2026-12-02T10:00:00.000Z", inReplyTo: "<m1@sender.example>",
    });
  });
});

describe("GmailInbox (mocked API)", () => {
  it("lists then fetches each message with the bearer token", async () => {
    const urls: string[] = [];
    const f = (async (url: string | URL | Request, init?: RequestInit) => {
      urls.push(String(url));
      expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer tok");
      if (String(url).includes("messages?")) return Response.json({ messages: [{ id: "1" }, { id: "2" }] });
      if (String(url).endsWith("/2?format=full")) return new Response("gone", { status: 404 });
      return Response.json({ id: "1", internalDate: "0", payload: { mimeType: "text/plain", body: { data: b64("ok") }, headers: [{ name: "From", value: "a@b.example" }] } });
    }) as typeof fetch;
    const got = await new GmailInbox(async () => "tok", f).fetchSince(new Date("2026-12-01T00:00:00Z"));
    expect(got).toHaveLength(1);
    expect(decodeURIComponent(urls[0]!)).toContain("in:inbox -from:me after:1796083200");
  });
});
