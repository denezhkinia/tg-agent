export type AppConfig = {
  token: string;
  mode: "webhook" | "polling";
  webhookUrl: string;
  webhookSecret: string;
  port: number;
  llmBaseUrl: string;
  llmModel: string;
  llmApiKey: string;
  llmTimeoutMs: number;
  logLevel: "debug" | "info" | "warn" | "error";
  logFormat: "json" | "pretty";
};

export function loadConfig(env: Record<string, string | undefined>): AppConfig {
  const required = (name: string): string => {
    const v = env[name]?.trim();
    if (!v) throw new Error(`config error: ${name} is required (see .env.example)`);
    return v;
  };
  const mode = (env.TELEGRAM_MODE ?? "webhook") as AppConfig["mode"];
  if (mode !== "webhook" && mode !== "polling") {
    throw new Error("config error: TELEGRAM_MODE must be webhook|polling");
  }
  const cfg: AppConfig = {
    token: required("TELEGRAM_BOT_TOKEN"),
    mode,
    webhookUrl: mode === "webhook" ? required("WEBHOOK_URL") : (env.WEBHOOK_URL ?? ""),
    webhookSecret: env.WEBHOOK_SECRET ?? "",
    port: Number(env.PORT ?? 8080),
    llmBaseUrl: required("LLM_BASE_URL"),
    llmModel: required("LLM_MODEL"),
    llmApiKey: env.LLM_API_KEY ?? "",
    llmTimeoutMs: Number(env.LLM_TIMEOUT_MS ?? 120_000),
    logLevel: (env.LOG_LEVEL ?? "info") as AppConfig["logLevel"],
    logFormat: (env.LOG_FORMAT ?? "json") as AppConfig["logFormat"],
  };
  if (cfg.mode === "webhook" && !cfg.webhookSecret) {
    throw new Error("config error: WEBHOOK_SECRET is required in webhook mode");
  }
  return cfg;
}
