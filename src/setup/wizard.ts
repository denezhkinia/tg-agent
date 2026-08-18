import type { Io } from "./io";

export type WizardDeps = {
  io: Io;
  probe: (url: string, apiKey?: string) => Promise<boolean>;
  checkTelegramToken: (token: string) => Promise<boolean>;
  installOllama: () => Promise<void>;
  openJanDownload: () => Promise<void>;
  envExists: boolean;
};

export type WizardResult =
  | { env: Record<string, string>; startNow: boolean }
  | { aborted: true; reason: string };

const TOKEN_RE = /^\d+:[A-Za-z0-9_-]+$/;
const JAN_URL = "http://127.0.0.1:1337/v1";
const OLLAMA_URL = "http://127.0.0.1:11434/v1";
const TOKEN_RETRIES = 3;
const PROBE_RETRIES = 10;

export async function runWizard(deps: WizardDeps): Promise<WizardResult> {
  const { io } = deps;
  io.say("Шаг 1/8: проверка окружения выполнена (Node запущен).");

  // Шаг 2: токен Telegram
  io.say("Шаг 2/8: Telegram. Токен выдаёт @BotFather (/newbot).");
  let token = "";
  for (let i = 0; i < TOKEN_RETRIES; i++) {
    const candidate = await io.askHidden("Вставьте токен бота (ввод скрыт)");
    if (!TOKEN_RE.test(candidate)) {
      io.say("Неверный формат. Пример: 123456789:AA...  Попробуйте ещё раз.");
      continue;
    }
    if (await deps.checkTelegramToken(candidate)) {
      token = candidate;
      break;
    }
    io.say("Telegram не принял токен (getMe failed). Проверьте и повторите.");
  }
  if (!token) return { aborted: true, reason: "no_valid_token" };

  // Шаг 3: канал
  const mode = (await io.ask("Шаг 3/8: Канал (webhook/polling)", "webhook")).toLowerCase();
  const env: Record<string, string> = {
    TELEGRAM_BOT_TOKEN: token,
    TELEGRAM_MODE: mode === "polling" ? "polling" : "webhook",
  };
  if (env.TELEGRAM_MODE === "webhook") {
    env.WEBHOOK_URL = await io.ask(
      "Публичный HTTPS URL (например, https://xxx.trycloudflare.com/webhook)",
    );
    if (!env.WEBHOOK_URL.startsWith("https://")) {
      io.say("Webhook требует HTTPS. Нет публичного URL — выберите polling или поднимите туннель.");
      return { aborted: true, reason: "no_https_webhook" };
    }
    env.PORT = await io.ask("Локальный порт", "8080");
    env.WEBHOOK_SECRET =
      (await io.ask("Секрет webhook (Enter — сгенерировать)", "")) || cryptoRandom();
  }

  // Шаг 4: Local AI
  const ai = (await io.ask("Шаг 4/8: Local AI (jan/ollama/vllm)", "jan")).toLowerCase();

  if (ai === "vllm") {
    env.LLM_BASE_URL = await io.ask("Base URL vLLM (например, http://127.0.0.1:8000/v1)");
    env.LLM_API_KEY = await io.ask("API key (Enter — пусто)", "");
  } else if (ai === "ollama") {
    env.LLM_BASE_URL = OLLAMA_URL;
    if (!(await deps.probe(OLLAMA_URL))) {
      io.say("Ollama не отвечает на :11434.");
      if (!(await io.confirm("Установить Ollama сейчас (scripts/install-ollama)?", true))) {
        io.say("Установите Ollama вручную: https://ollama.com и повторите npm run setup.");
        return { aborted: true, reason: "ollama_declined" };
      }
      await deps.installOllama();
      if (!(await waitProbe(deps, OLLAMA_URL))) return { aborted: true, reason: "ollama_not_up" };
    }
  } else {
    env.LLM_BASE_URL = JAN_URL;
    env.LLM_API_KEY = await io.ask("API key Local API Server в Jan (Enter — пусто)", "");
    if (!(await deps.probe(JAN_URL, env.LLM_API_KEY || undefined))) {
      io.say("Jan API не отвечает на :1337.");
      if (await io.confirm("Открыть страницу скачивания Jan (jan.ai)?", true)) {
        await deps.openJanDownload();
      }
      io.say("В Jan: Settings → Local API Server → Start Server. Жду ответа на :1337…");
      if (!(await waitProbe(deps, JAN_URL, env.LLM_API_KEY || undefined))) {
        io.say("Jan так и не ответил. Запустите сервер в Jan и повторите npm run setup.");
        return { aborted: true, reason: "jan_not_up" };
      }
    }
  }

  // Шаг 5: модель
  env.LLM_MODEL = await io.ask("Шаг 5/8: Модель (qwen3:1.7b / tinyllama / своя)", "qwen3:1.7b");
  env.LLM_TIMEOUT_MS = "120000";

  // Шаг 6: логи
  env.LOG_LEVEL = await io.ask("Шаг 6/8: LOG_LEVEL (debug/info/warn/error)", "info");
  env.LOG_FORMAT = await io.ask("LOG_FORMAT (json/pretty)", "json");

  // Шаг 7: .env
  if (deps.envExists && !(await io.confirm("Шаг 7/8: .env уже существует. Перезаписать?", false))) {
    return { aborted: true, reason: "env_exists" };
  }

  // Шаг 8: старт
  const startNow = await io.confirm("Шаг 8/8: Запустить бота сейчас (npm start)?", true);
  return { env, startNow };
}

async function waitProbe(deps: WizardDeps, url: string, apiKey?: string): Promise<boolean> {
  for (let i = 0; i < PROBE_RETRIES; i++) {
    if (await deps.probe(url, apiKey)) return true;
    await new Promise((r) => setTimeout(r, 3000));
  }
  return false;
}

function cryptoRandom(): string {
  return [...crypto.getRandomValues(new Uint8Array(24))]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
