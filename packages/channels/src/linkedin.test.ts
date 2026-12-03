import { describe, expect, it } from "vitest";
import { LinkedInError, publicIdentifier, UnipileLinkedIn, unipileFromEnv } from "./linkedin.ts";

function mock(handler: (url: string, init: RequestInit) => Response) {
  const calls: { url: string; method: string; body: unknown; key: string }[] = [];
  const f = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null, key: (init?.headers as Record<string, string>)["X-API-KEY"]! });
    return handler(String(url), init ?? {});
  }) as typeof fetch;
  return { calls, client: new UnipileLinkedIn({ dsn: "api9.unipile.example:13111/", apiKey: "k", accountId: "acc 1" }, f) };
}

describe("publicIdentifier", () => {
  it("reads the slug from profile URL variants", () => {
    expect(publicIdentifier("https://de.linkedin.com/in/Jana-Berg/?utm=x")).toBe("jana-berg");
    expect(() => publicIdentifier("https://linkedin.com/company/acme")).toThrow(LinkedInError);
  });
});

describe("UnipileLinkedIn (mocked API)", () => {
  it("resolves, invites without a note and messages, with the API key", async () => {
    const { calls, client } = mock((url) =>
      url.includes("/users/jana") ? Response.json({ provider_id: "ACoAA1" })
      : url.endsWith("/users/invite") ? Response.json({ invitation_id: "inv1" })
      : Response.json({ chat_id: "c1", message_id: "m1" }),
    );
    expect(await client.resolve("jana")).toBe("ACoAA1");
    expect(await client.invite("ACoAA1")).toEqual({ providerId: "unipile:invite:inv1" });
    expect(await client.message("ACoAA1", "Hi Jana")).toEqual({ providerId: "unipile:msg:m1" });
    expect(calls[0]!.url).toBe("https://api9.unipile.example:13111/api/v1/users/jana?account_id=acc%201");
    expect(calls[1]!.body).toEqual({ account_id: "acc 1", provider_id: "ACoAA1" });
    expect(calls[2]!.body).toEqual({ account_id: "acc 1", attendees_ids: ["ACoAA1"], text: "Hi Jana" });
    expect(calls.every((c) => c.key === "k")).toBe(true);
  });

  it("maps errors to kinds the sequencer acts on", async () => {
    const err = (status: number, type = "") => mock(() => new Response(JSON.stringify({ type }), { status })).client;
    const kind = async (c: UnipileLinkedIn) => (await c.invite("x").catch((e: LinkedInError) => e)) as LinkedInError;
    expect((await kind(err(422, "errors/cannot_resend_yet"))).kind).toBe("limit");
    expect((await kind(err(429))).kind).toBe("limit");
    expect((await kind(err(422, "errors/already_invited_recently"))).kind).toBe("already");
    expect((await kind(err(401))).kind).toBe("auth");
    expect((await kind(err(500))).kind).toBe("other");
    await expect(mock(() => Response.json({})).client.invite("x", "n".repeat(301))).rejects.toThrow(/300/);
  });

  it("reads relations and incoming messages since a time", async () => {
    const { client } = mock((url) =>
      url.includes("/relations")
        ? Response.json({ items: [
            { provider_id: "A", public_identifier: "Jana-Berg", created_at: Date.parse("2026-12-02T10:00:00Z") },
            { provider_id: "B", public_identifier: "old", created_at: "2026-10-01T00:00:00Z" },
          ] })
        : Response.json({ items: [{ id: "m1", sender_id: "A", text: "Hi!", timestamp: "2026-12-02T11:00:00Z", is_sender: 0 }, { id: "m2", sender_id: "me", text: "mine", is_sender: 1 }] }),
    );
    expect(await client.relations(new Date("2026-12-01T00:00:00Z"))).toEqual([{ providerId: "A", publicIdentifier: "jana-berg", connectedAt: "2026-12-02T10:00:00.000Z" }]);
    expect(await client.inbox(new Date("2026-12-01T00:00:00Z"))).toEqual([{ providerId: "unipile:m1", fromProviderId: "A", text: "Hi!", receivedAt: "2026-12-02T11:00:00Z" }]);
  });

  it("is only built when DSN, key and account are set", () => {
    expect(unipileFromEnv({ HUNTGTM_UNIPILE_DSN: "d", HUNTGTM_UNIPILE_API_KEY: "k" })).toBeNull();
    expect(unipileFromEnv({ HUNTGTM_UNIPILE_DSN: "d", HUNTGTM_UNIPILE_API_KEY: "k", HUNTGTM_UNIPILE_ACCOUNT_ID: "a" })).toBeInstanceOf(UnipileLinkedIn);
  });
});
