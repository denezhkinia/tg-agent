# tg-agent

Telegram-бот на TypeScript, отвечающий через локальную LLM (Jan / Ollama / vLLM, OpenAI-compatible API). Telegram Bot API — на чистых HTTP-запросах, без сторонних библиотек. Zero runtime dependencies.

## Быстрый старт

```bash
npm install
npm run setup   # step-by-step мастер: токен BotFather, канал, Local AI, модель, .env
npm start
```

Мастер сам предложит установить [Jan](https://www.jan.ai/) (default, API на `http://127.0.0.1:1337/v1`) или Ollama (`http://127.0.0.1:11434/v1`), проверит токен через `getMe` и запишет `.env`. Ничего не устанавливается без явного подтверждения.

## Режимы приёма сообщений

- **webhook** (default) — нужен публичный HTTPS URL (`WEBHOOK_URL`). Локально: туннель, например `cloudflared tunnel --url http://localhost:8080` или ngrok. Ответ Telegram отдаётся сразу (HTTP 200), обработка асинхронная, дубликаты `update_id` отбрасываются. `GET /health` — жив, `GET /ready` — webhook зарегистрирован.
- **polling** — `TELEGRAM_MODE=polling`, публичный URL не нужен. Удобно для локальной разработки.

## Конфигурация (`.env`)

См. `.env.example`. Ключевые переменные: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_MODE`, `WEBHOOK_URL`/`WEBHOOK_SECRET`/`PORT` (webhook), `LLM_BASE_URL`, `LLM_MODEL` (`qwen3:1.7b` / `tinyllama`), `LLM_TIMEOUT_MS`, `LOG_LEVEL`, `LOG_FORMAT`.

Смена LLM-провайдера — только `LLM_BASE_URL`, код один: Jan `:1337/v1`, Ollama `:11434/v1`, vLLM — свой URL.

## Архитектура

Гексагон (ports & adapters): ядро `src/agent/runtime.ts` зависит только от портов `src/ports/`. Telegram (webhook/polling), LLM, tools и конвейер логов — адаптеры; сборка в `src/index.ts`. Агент внутри одного сообщения умеет tool-calling (`get_current_time`, `http_get`); истории диалога нет — каждое сообщение независимо.

## Логи

Структурированные события с `requestId`/`spanId` и итоговым `timeline` в `handle.finished`:

```bash
# найти всю цепочку одного запроса
npm start | jq 'select(.requestId=="<id>")'
```

`LOG_FORMAT=pretty` — человекочитаемый вывод для отладки. Секреты и текст сообщений в логи не попадают (redact-слой). Логирование fail-open: его сбой не ломает ответ пользователю.

## Тесты

```bash
npm test        # node:test, 36 тестов по границам портов
npm run typecheck
```
