import type { ReplySender } from "../ports/replySender";
import type { Observability } from "../ports/observability";
import { EVENTS } from "../ports/observabilityEvents";

export type TgUpdate = {
  update_id: number;
  message?: { chat: { id: number }; text?: string };
};

type Opts = {
  token: string;
  obs: Observability;
  fetchFn?: (input: string, init: RequestInit) => Promise<Response>;
  timeoutMs?: number;
};

const MAX_MESSAGE = 4096;

export class TelegramApiClient implements ReplySender {
  private readonly fetchFn: (input: string, init: RequestInit) => Promise<Response>;
  private readonly timeoutMs: number;

  constructor(private readonly opts: Opts) {
    this.fetchFn = opts.fetchFn ?? ((input, init) => fetch(input, init));
    this.timeoutMs = opts.timeoutMs ?? 30_000;
  }

  async send(chatId: string, text: string): Promise<void> {
    for (const chunk of splitMessage(text || "…", MAX_MESSAGE)) {
      await this.api("sendMessage", { chat_id: chatId, text: chunk });
    }
  }

  async notifyTyping(chatId: string): Promise<void> {
    try {
      await this.api("sendChatAction", { chat_id: chatId, action: "typing" });
    } catch {
      /* best-effort */
    }
  }

  async getUpdates(offset: number, timeoutSec: number, signal?: AbortSignal): Promise<TgUpdate[]> {
    const result = await this.api<TgUpdate[]>(
      "getUpdates",
      { offset, timeout: timeoutSec, allowed_updates: ["message"] },
      (timeoutSec + 5) * 1000,
      signal,
    );
    return result;
  }

  async setWebhook(url: string, secret: string): Promise<void> {
    await this.api("setWebhook", { url, secret_token: secret, allowed_updates: ["message"] });
  }

  async deleteWebhook(): Promise<void> {
    await this.api("deleteWebhook", {});
  }

  async getMe(): Promise<{ username: string }> {
    return this.api<{ username: string }>("getMe", {});
  }

  private async api<T = unknown>(
    method: string,
    payload: Record<string, unknown>,
    timeoutMs = this.timeoutMs,
    outerSignal?: AbortSignal,
  ): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const onOuterAbort = () => controller.abort();
    outerSignal?.addEventListener("abort", onOuterAbort, { once: true });
    try {
      const res = await this.fetchFn(`https://api.telegram.org/bot${this.opts.token}/${method}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      const json = (await res.json()) as { ok: boolean; result?: T; description?: string };
      if (!json.ok) {
        this.opts.obs.emit({
          level: "error",
          event: EVENTS.telegramApiError,
          requestId: "-",
          fields: { method, errorCode: res.status, description: json.description ?? null },
        });
        throw new Error(`telegram ${method} failed: ${res.status}`);
      }
      return json.result as T;
    } catch (e) {
      if ((e as Error).name === "AbortError") {
        this.opts.obs.emit({
          level: "error",
          event: EVENTS.telegramApiError,
          requestId: "-",
          fields: { method, errorCode: "timeout" },
        });
      }
      throw e;
    } finally {
      clearTimeout(timer);
      outerSignal?.removeEventListener("abort", onOuterAbort);
    }
  }
}

export function splitMessage(text: string, limit: number): string[] {
  const chunks: string[] = [];
  let rest = text;
  while (rest.length > limit) {
    let cut = rest.lastIndexOf("\n", limit);
    if (cut <= 0) cut = limit;
    chunks.push(rest.slice(0, cut));
    rest = rest.slice(cut).replace(/^\n/, "");
  }
  chunks.push(rest);
  return chunks;
}
