import { randomUUID } from "node:crypto";
import type { MessageHandler } from "../ports/messageHandler";
import type { Observability } from "../ports/observability";
import { EVENTS } from "../ports/observabilityEvents";
import type { TgUpdate } from "./client";

type Opts = {
  handler: MessageHandler;
  obs: Observability;
  getUpdates: (offset: number, timeoutSec: number, signal?: AbortSignal) => Promise<TgUpdate[]>;
  deleteWebhook: () => Promise<void>;
  longPollSec?: number;
};

export class PollingLoop {
  private stopped = false;
  private controller = new AbortController();

  constructor(private readonly opts: Opts) {}

  async start(): Promise<void> {
    await this.opts.deleteWebhook();
    let offset = 0;
    const longPollSec = this.opts.longPollSec ?? 50;
    while (!this.stopped) {
      // отдать управление event loop: иначе мгновенно резолвящийся getUpdates
      // (фейк в тестах, ошибка сервера) зациклит процесс в микротасках
      await new Promise((r) => setImmediate(r));
      if (this.stopped) break;
      let updates: TgUpdate[];
      try {
        updates = await this.opts.getUpdates(offset, longPollSec, this.controller.signal);
      } catch {
        if (this.stopped) break;
        await new Promise((r) => setTimeout(r, 2000)); // сеть моргнула — подождать и повторить
        continue;
      }
      this.opts.obs.emit({
        level: "debug",
        event: EVENTS.pollingTick,
        requestId: "-",
        fields: { updates: updates.length },
      });
      for (const update of updates) {
        offset = Math.max(offset, update.update_id + 1);
        const requestId = randomUUID();
        const text = update.message?.text;
        if (!text) {
          this.opts.obs.emit({
            level: "debug",
            event: EVENTS.updateIgnored,
            requestId,
            fields: { reason: "no_text" },
          });
          continue;
        }
        const chatId = String(update.message!.chat.id);
        this.opts.obs.emit({ level: "info", event: EVENTS.updateAccepted, requestId, fields: { chatId } });
        await this.opts.handler.handle({ chatId, text, requestId, spanId: randomUUID() });
      }
    }
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.controller.abort();
  }
}
