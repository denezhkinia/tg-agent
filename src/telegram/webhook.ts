import { createServer, type Server } from "node:http";
import { randomUUID } from "node:crypto";
import type { MessageHandler } from "../ports/messageHandler";
import type { Observability } from "../ports/observability";
import { EVENTS } from "../ports/observabilityEvents";
import type { TgUpdate } from "./client";

type Opts = {
  handler: MessageHandler;
  obs: Observability;
  port: number;
  url: string;
  secret: string;
  registerWebhook: (url: string, secret: string) => Promise<void>;
};

const DEDUP_LIMIT = 1000;

export class WebhookServer {
  private server: Server | null = null;
  private seen = new Set<number>();
  private seenOrder: number[] = [];
  private inflight = new Set<Promise<void>>();
  ready = false;
  port = 0;

  constructor(private readonly opts: Opts) {}

  async start(): Promise<void> {
    this.server = createServer((req, res) => {
      if (req.method === "GET" && req.url === "/health") {
        res.writeHead(200, { "content-type": "application/json" }).end('{"ok":true}');
        return;
      }
      if (req.method === "GET" && req.url === "/ready") {
        res.writeHead(this.ready ? 200 : 503).end();
        return;
      }
      if (req.method !== "POST" || req.url !== "/webhook") {
        res.writeHead(404).end();
        return;
      }
      if (req.headers["x-telegram-bot-api-secret-token"] !== this.opts.secret) {
        this.opts.obs.emit({
          level: "warn",
          event: EVENTS.updateIgnored,
          requestId: randomUUID(),
          fields: { reason: "bad_secret" },
        });
        res.writeHead(403).end();
        return;
      }
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        res.writeHead(200).end(); // 200 сразу; обработка асинхронно
        try {
          this.accept(JSON.parse(raw) as TgUpdate);
        } catch {
          /* мусорное тело — уже ответили 200, Telegram не ретраит */
        }
      });
    });
    await new Promise<void>((resolve) => {
      this.server!.listen(this.opts.port, "127.0.0.1", () => {
        const addr = this.server!.address();
        this.port = typeof addr === "object" && addr ? addr.port : this.opts.port;
        resolve();
      });
    });
    await this.opts.registerWebhook(this.opts.url, this.opts.secret);
    this.ready = true;
  }

  private accept(update: TgUpdate): void {
    const requestId = randomUUID();
    if (this.seen.has(update.update_id)) return;
    this.seen.add(update.update_id);
    this.seenOrder.push(update.update_id);
    if (this.seenOrder.length > DEDUP_LIMIT) this.seen.delete(this.seenOrder.shift()!);

    const text = update.message?.text;
    if (!text) {
      this.opts.obs.emit({
        level: "debug",
        event: EVENTS.updateIgnored,
        requestId,
        fields: { reason: "no_text" },
      });
      return;
    }
    const chatId = String(update.message!.chat.id);
    this.opts.obs.emit({
      level: "info",
      event: EVENTS.updateAccepted,
      requestId,
      fields: { chatId },
    });
    const p: Promise<void> = this.opts.handler
      .handle({ chatId, text, requestId, spanId: randomUUID() })
      .catch(() => {})
      .finally(() => this.inflight.delete(p));
    this.inflight.add(p);
  }

  async stop(): Promise<void> {
    await new Promise<void>((resolve) => {
      if (!this.server) return resolve();
      this.server.close(() => resolve());
      // undici держит keep-alive соединения — без этого close() зависает
      this.server.closeAllConnections();
    });
    await Promise.race([
      Promise.allSettled([...this.inflight]),
      new Promise((r) => setTimeout(r, 30_000)),
    ]);
  }
}
