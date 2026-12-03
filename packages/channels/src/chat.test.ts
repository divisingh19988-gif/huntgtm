import { describe, expect, it } from "vitest";
import { postSlack, TelegramBot } from "./chat.ts";

const TOKEN = "123456:ABCdefGHIjklMNOpqrSTUvwxYZ_0123";

describe("TelegramBot (mocked API)", () => {
  it("sends with inline buttons, reads taps, answers them", async () => {
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    const f = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
      if (String(url).endsWith("/getUpdates")) return Response.json({ ok: true, result: [{ update_id: 7, callback_query: { id: "cb", data: "a:1234abcd", message: { chat: { id: 42 } } } }] });
      return Response.json({ ok: true, result: true });
    }) as typeof fetch;
    const bot = new TelegramBot(TOKEN, f);
    await bot.send("42", "hello", [{ text: "Approve", data: "a:1234abcd" }]);
    expect(calls[0]!.url).toBe(`https://api.telegram.org/bot${TOKEN}/sendMessage`);
    expect(calls[0]!.body).toMatchObject({ chat_id: "42", reply_markup: { inline_keyboard: [[{ text: "Approve", callback_data: "a:1234abcd" }]] } });
    expect(await bot.taps(5)).toEqual([{ updateId: 7, callbackId: "cb", chatId: "42", data: "a:1234abcd" }]);
    expect(calls[1]!.body).toMatchObject({ offset: 5, allowed_updates: ["callback_query"] });
    await bot.answer("cb", "ok");
    expect(calls[2]!.body).toEqual({ callback_query_id: "cb", text: "ok" });
  });
  it("rejects malformed tokens and surfaces API errors", async () => {
    expect(() => new TelegramBot("nope")).toThrow(/token/);
    const f = (async () => Response.json({ ok: false, description: "chat not found" }, { status: 400 })) as typeof fetch;
    await expect(new TelegramBot(TOKEN, f).send("1", "x")).rejects.toThrow("chat not found");
  });
});

describe("postSlack", () => {
  it("only posts to Slack webhook URLs", async () => {
    let body = "";
    const f = (async (_u: string | URL | Request, init?: RequestInit) => { body = String(init?.body); return new Response("ok"); }) as typeof fetch;
    await postSlack("https://hooks.slack.com/services/T0/B0/xyz", "digest", f);
    expect(JSON.parse(body)).toEqual({ text: "digest" });
    await expect(postSlack("https://evil.example/hook", "x", f)).rejects.toThrow(/Slack/);
  });
});
