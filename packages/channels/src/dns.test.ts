import { describe, expect, it } from "vitest";
import { checkDomain, type Resolver } from "./dns.ts";

const fake = (txt: Record<string, string[]>, mx: string[] = ["aspmx.l.google.com"]): Resolver => ({
  resolveTxt: async (n) => {
    if (!txt[n]) throw Object.assign(new Error("ENODATA"), { code: "ENODATA" });
    return txt[n]!.map((t) => [t]);
  },
  resolveMx: async () => mx.map((exchange, priority) => ({ exchange, priority })),
});

describe("checkDomain", () => {
  it("passes a domain with SPF, DMARC and a DKIM key", async () => {
    const r = await checkDomain("acme.example", { resolver: fake({
      "acme.example": ["google-site-verification=x", "v=spf1 include:_spf.google.com ~all"],
      "_dmarc.acme.example": ["v=DMARC1; p=quarantine; rua=mailto:d@acme.example"],
      "google._domainkey.acme.example": ["v=DKIM1; k=rsa; p=MIIBIjANBg"],
    }) });
    expect(r).toMatchObject({ ok: true, spf: { ok: true }, dmarc: { ok: true, detail: "policy quarantine" }, dkim: { ok: true, detail: "selector google" }, mx: { ok: true } });
  });

  it("names every problem", async () => {
    const r = await checkDomain("bad.example", { resolver: fake({ "bad.example": ["v=spf1 +all", "v=spf1 -all"] }, []) });
    expect(r.ok).toBe(false);
    expect(r.spf.detail).toMatch(/more than one SPF/);
    expect(r.dmarc.detail).toBe("no DMARC record");
    expect(r.dkim.ok).toBe(false);
    expect(r.mx).toEqual({ ok: false, detail: "no MX records" });
    expect((await checkDomain("open.example", { resolver: fake({ "open.example": ["v=spf1 +all"] }) })).spf.detail).toMatch(/\+all/);
  });

  it("skips consumer mailboxes", async () => {
    expect(await checkDomain("gmail.com")).toMatchObject({ ok: true, skipped: expect.stringContaining("consumer") });
  });
});
