type Fetch = typeof globalThis.fetch;

export type Button = { text: string; data: string };
export type CallbackTap = { updateId: number; callbackId: string; chatId: string; data: string };

/** Telegram Bot API, polling only (no public URL needed). */
export class TelegramBot {
  private readonly base: string;
  private readonly f: Fetch;
  constructor(token: string, f: Fetch = fetch) {
    if (!/^\d+:[A-Za-z0-9_-]{20,}$/.test(token)) throw new Error("that does not look like a Telegram bot token");
    this.base = `https://api.telegram.org/bot${token}`;
    this.f = f;
  }
  private async call<T>(method: string, body: unknown): Promise<T> {
    const res = await this.f(`${this.base}/${method}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = (await res.json()) as { ok: boolean; result?: T; description?: string };
    if (!res.ok || !j.ok) throw new Error(`telegram ${method}: ${j.description ?? res.status}`);
    return j.result as T;
  }
  async send(chatId: string, text: string, buttons: Button[] = []): Promise<void> {
    await this.call("sendMessage", {
      chat_id: chatId,
      text: text.slice(0, 4000),
      disable_web_page_preview: true,
      ...(buttons.length ? { reply_markup: { inline_keyboard: [buttons.map((b) => ({ text: b.text, callback_data: b.data }))] } } : {}),
    });
  }
  async taps(offset: number): Promise<CallbackTap[]> {
    const updates = await this.call<{ update_id: number; callback_query?: { id: string; data?: string; message?: { chat?: { id: number | string } } } }[]>(
      "getUpdates", { offset, timeout: 0, allowed_updates: ["callback_query"] },
    );
    return updates.map((u) => ({
      updateId: u.update_id,
      callbackId: u.callback_query?.id ?? "",
      chatId: String(u.callback_query?.message?.chat?.id ?? ""),
      data: u.callback_query?.data ?? "",
    }));
  }
  async answer(callbackId: string, text: string): Promise<void> {
    if (callbackId) await this.call("answerCallbackQuery", { callback_query_id: callbackId, text: text.slice(0, 190) });
  }
}

/** Post plain text to a Slack incoming webhook. */
export async function postSlack(webhookUrl: string, text: string, f: Fetch = fetch): Promise<void> {
  if (!/^https:\/\/hooks\.slack\.com\/services\//.test(webhookUrl)) throw new Error("not a Slack incoming webhook URL");
  const res = await f(webhookUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) });
  if (!res.ok) throw new Error(`slack webhook HTTP ${res.status}`);
}
