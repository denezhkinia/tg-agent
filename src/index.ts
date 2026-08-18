import { loadConfig } from "./config";
import { StdoutSink } from "./observability/sink";
import { QueueObservability } from "./observability/queue";
import { redactingObservability } from "./observability/redact";
import { safeObservability } from "./observability/safe";
import { TelegramApiClient } from "./telegram/client";
import { OpenAiCompatLlm } from "./llm/openaiCompat";
import { timeTool } from "./tools/time";
import { httpGetTool } from "./tools/httpGet";
import { SimpleToolRegistry } from "./tools/registry";
import { AgentRuntime } from "./agent/runtime";
import { WebhookServer } from "./telegram/webhook";
import { PollingLoop } from "./telegram/polling";

async function main(): Promise<void> {
  const cfg = loadConfig(process.env);

  const queue = new QueueObservability(
    new StdoutSink({ format: cfg.logFormat, level: cfg.logLevel }),
  );
  const obs = safeObservability(redactingObservability(queue));

  const telegram = new TelegramApiClient({ token: cfg.token, obs });
  const llm = new OpenAiCompatLlm({
    baseUrl: cfg.llmBaseUrl,
    model: cfg.llmModel,
    apiKey: cfg.llmApiKey || undefined,
    timeoutMs: cfg.llmTimeoutMs,
    obs,
  });
  const tools = new SimpleToolRegistry([timeTool(), httpGetTool()]);
  const runtime = new AgentRuntime({ llm, tools, replies: telegram, obs });

  const me = await telegram.getMe();
  process.stdout.write(`bot @${me.username} starting in ${cfg.mode} mode\n`);

  let stop: () => Promise<void>;
  if (cfg.mode === "polling") {
    const loop = new PollingLoop({
      handler: runtime,
      obs,
      getUpdates: (o, t, s) => telegram.getUpdates(o, t, s),
      deleteWebhook: () => telegram.deleteWebhook(),
    });
    const running = loop.start();
    stop = async () => {
      await loop.stop();
      await running.catch(() => {});
    };
  } else {
    const server = new WebhookServer({
      handler: runtime,
      obs,
      port: cfg.port,
      url: cfg.webhookUrl,
      secret: cfg.webhookSecret,
      registerWebhook: (u, s) => telegram.setWebhook(u, s),
    });
    await server.start();
    stop = () => server.stop();
  }

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) process.exit(1);
    shuttingDown = true;
    process.stdout.write(`received ${signal}, shutting down\n`);
    void stop()
      .catch(() => {})
      .finally(() => {
        queue.flush();
        process.exit(0);
      });
  };
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

main().catch((err: unknown) => {
  process.stderr.write(`fatal: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
