import { describe, expect, it } from "vitest";
import { importPeopleCsv, openDb, suppressedReason, WorkspaceConfigSchema, type Db } from "@huntgtm/core";
import { DryRunTransport, type InboundEmail, type Resolver } from "@huntgtm/channels";
import { approveMessage, buildQueue, listQueue } from "./queue.ts";
import { addEmailSender, approveSequence, sendDue } from "./send.ts";
import { checkSender, ingestBounces, parseBounce, senderHealth } from "./deliverability.ts";

const WED_10 = new Date("2026-12-02T09:00:00Z");
const config = WorkspaceConfigSchema.parse({ name: "S", offer: "We help finance teams close faster.", personas: [{ name: "F", titles: ["CFO"] }], sender: { name: "Sam" } });

async function sentTo(n: number): Promise<Db> {
  const db = openDb(":memory:");
  importPeopleCsv(db, "Name,Email,Title,Company\n" + Array.from({ length: n }, (_, i) => `P${i},p${i}@c${i}.example,CFO,C${i}`).join("\n"), { source: "t" });
  db.prepare("INSERT INTO signals (id, dedup_key, type, account_id, summary, evidence_url, strength, observed_at) SELECT 's'||id, 'k'||id, 'hiring', id, name||' is hiring: CFO', 'https://x.example/'||id, 0.9, '2026-12-01T00:00:00Z' FROM accounts").run();
  await buildQueue(db, config, { llm: null, now: WED_10, limit: n });
  for (const q of listQueue(db, 1000)) approveMessage(db, q.id);
  approveSequence(db, (db.prepare("SELECT id FROM sequences").get() as { id: string }).id);
  addEmailSender(db, { id: "a", label: "Sam", address: "sam@sender.example", provider: "dry", timezone: "Europe/Berlin", dailyLimit: 200 });
  await sendDue(db, { transports: { dry: new DryRunTransport() }, now: WED_10, limit: 1000 });
  return db;
}
const bounce = (to: string, o: Partial<InboundEmail> = {}): InboundEmail => ({
  providerId: `gmail:${to}`, from: "mailer-daemon@googlemail.com", subject: "Delivery Status Notification (Failure)",
  body: `Address not found\nYour message wasn't delivered to ${to} because the address couldn't be found.\n550 5.1.1 The email account that you tried to reach does not exist.`,
  receivedAt: "2026-12-02T10:00:00Z", ...o,
});

describe("parseBounce", () => {
  it("reads Gmail, German and DSN bounces, soft bounces and complaints, ignores normal mail", () => {
    expect(parseBounce(bounce("Mara@Acme.example"))).toEqual({ kind: "hard_bounce", recipient: "mara@acme.example", detail: "status 5.1.1" });
    expect(parseBounce({ from: "postmaster@web.example", subject: "Unzustellbar: Ihre Nachricht", body: "Die Nachricht konnte nicht an folgende Adresse zugestellt werden: jana@x.example\n550 5.1.1 Unbekannter Empfänger" })).toMatchObject({ kind: "hard_bounce", recipient: "jana@x.example" });
    expect(parseBounce({ from: "mailer-daemon@x.example", subject: "Returned mail", body: "Final-Recipient: rfc822; <tom@y.example>\nStatus: 4.2.2 mailbox full" })).toMatchObject({ kind: "soft_bounce", recipient: "tom@y.example" });
    expect(parseBounce({ from: "abuse@isp.example", subject: "Abuse report", body: "Feedback-Type: abuse\nOriginal-Rcpt-To: <bo@z.example>" })).toMatchObject({ kind: "complaint", recipient: "bo@z.example" });
    expect(parseBounce({ from: "mara@acme.example", subject: "Re: hello", body: "Happy to talk" })).toBeNull();
  });
});

describe("ingestBounces", () => {
  it("suppresses hard bounces, keeps soft ones, passes normal mail through", async () => {
    const db = await sentTo(3);
    const reply: InboundEmail = { providerId: "gmail:r", from: "p2@c2.example", subject: "Re", body: "Sounds good", receivedAt: "2026-12-02T10:00:00Z" };
    const r = ingestBounces(db, [bounce("p0@c0.example"), bounce("p1@c1.example", { body: "Final-Recipient: rfc822; p1@c1.example\nStatus: 4.2.2 quota exceeded" }), reply], WED_10);
    expect(r).toMatchObject({ bounces: 2, complaints: 0, paused: [], rest: [reply] });
    expect(suppressedReason(db, { email: "p0@c0.example" })).toBe("bounced (status 5.1.1)");
    expect(suppressedReason(db, { email: "p1@c1.example" })).toBeNull();
    expect(db.prepare("SELECT email_status FROM people WHERE email = 'p0@c0.example'").get()).toEqual({ email_status: "invalid" });
  });

  it("pauses an inbox above 5% hard bounces over 20 sends, and on any complaint", async () => {
    const db = await sentTo(20);
    ingestBounces(db, [bounce("p0@c0.example")], WED_10); // 1/20 = 5%: not above
    expect(db.prepare("SELECT status FROM senders").get()).toEqual({ status: "active" });
    const r = ingestBounces(db, [bounce("p1@c1.example")], WED_10); // 10%
    expect(r.paused).toEqual(["a"]);
    expect(db.prepare("SELECT status, paused_reason FROM senders").get()).toEqual({ status: "paused", paused_reason: "hard-bounce rate 10.0% over 20 sends" });

    const db2 = await sentTo(2);
    ingestBounces(db2, [{ providerId: "x", from: "abuse@isp.example", subject: "Abuse report", body: "Feedback-Type: abuse\nOriginal-Rcpt-To: p0@c0.example", receivedAt: "2026-12-02T10:00:00Z" }], WED_10);
    expect(db2.prepare("SELECT status, paused_reason FROM senders").get()).toEqual({ status: "paused", paused_reason: "1 spam complaint in 14 days" });
    expect(senderHealth(db2, "a", WED_10)).toMatchObject({ complaints: 1, pause: true });
  });
});

describe("checkSender", () => {
  const good: Resolver = {
    resolveTxt: async (n) => ({ "sender.example": [["v=spf1 include:_spf.google.com -all"]], "_dmarc.sender.example": [["v=DMARC1; p=reject"]], "google._domainkey.sender.example": [["v=DKIM1; p=MIIB"]] } as Record<string, string[][]>)[n] ?? Promise.reject(new Error("ENODATA")),
    resolveMx: async () => [{ exchange: "mx.sender.example", priority: 1 }],
  };
  const bad: Resolver = { resolveTxt: async () => { throw new Error("ENODATA"); }, resolveMx: async () => [] };

  it("a failed check pauses the inbox and a passing one un-pauses it", async () => {
    const db = await sentTo(1);
    const r = await checkSender(db, "a", { resolver: bad, now: WED_10 });
    expect(r.ok).toBe(false);
    expect(db.prepare("SELECT status, dns_ok, paused_reason FROM senders").get()).toEqual({ status: "paused", dns_ok: 0, paused_reason: "DNS: no SPF record; no DMARC record; no DKIM key found for selectors google, selector1, selector2, default, k1, s1, dkim, mail" });
    await checkSender(db, "a", { resolver: good, now: WED_10 });
    expect(db.prepare("SELECT status, dns_ok, paused_reason FROM senders").get()).toEqual({ status: "active", dns_ok: 1, paused_reason: null });
  });

  it("does not un-pause an inbox paused for bounces", async () => {
    const db = await sentTo(1);
    db.prepare("UPDATE senders SET status = 'paused', paused_reason = '1 spam complaint in 14 days'").run();
    await checkSender(db, "a", { resolver: good, now: WED_10 });
    expect(db.prepare("SELECT status FROM senders").get()).toEqual({ status: "paused" });
  });
});
