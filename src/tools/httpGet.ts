import type { Tool } from "../ports/tools";

type Opts = { timeoutMs?: number; allowedHosts?: string[]; fetchFn?: typeof fetch };
const MAX_BODY = 4_000;

export function httpGetTool(opts: Opts = {}): Tool {
  const timeoutMs = opts.timeoutMs ?? 10_000;
  const fetchFn = opts.fetchFn ?? fetch;
  return {
    spec: {
      name: "http_get",
      description: "Скачивает текст по http(s) URL. Возвращает первые 4000 символов.",
      parameters: {
        type: "object",
        properties: { url: { type: "string", description: "Полный http(s) URL" } },
        required: ["url"],
        additionalProperties: false,
      },
    },
    async execute(args: unknown): Promise<string> {
      const url = new URL(String((args as { url?: unknown })?.url ?? ""));
      if (url.protocol !== "http:" && url.protocol !== "https:") {
        throw new Error("only http(s) allowed");
      }
      if (opts.allowedHosts && !opts.allowedHosts.includes(url.hostname)) {
        throw new Error(`host not allowed: ${url.hostname}`);
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await fetchFn(url, { signal: controller.signal });
        const text = await res.text();
        return text.slice(0, MAX_BODY);
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
