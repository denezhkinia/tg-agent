# Telegram LLM Agent — Design Spec

Дата: 2026-08-19. Статус: утверждён в brainstorming-сессии.
План реализации: `docs/superpowers/plans/2026-08-19-telegram-llm-agent.md`.

## 1. Цель

Telegram-бот на TypeScript/Node.js: текстовое сообщение пользователя → локальная LLM → ответ в чат. Без памяти диалога (каждое сообщение — независимый запрос). Telegram Bot API — на чистых HTTP-запросах (`fetch`), без сторонних библиотек (понимание Bot API изнутри + снижение supply-chain-рисков). Архитектура — максимально расширяемая: позже добавятся агенты (локальные и через API), RAG, сторонние сервисы, параллельные запросы к моделям.

## 2. Требования

### Функциональные

- FR-1: Бот принимает текстовое сообщение в Telegram и отвечает результатом LLM.
- FR-2: Схема `User Message → LLM → Bot Reply`; история диалога не сохраняется.
- FR-3: LLM — локальная, через OpenAI-compatible HTTP API: Jan (`http://127.0.0.1:1337/v1`, default), Ollama (`http://127.0.0.1:11434/v1`) или уже поднятый vLLM (свой URL). Выбор — через `LLM_BASE_URL` в `.env`, код один.
- FR-4: Рекомендуемые модели: `qwen3:1.7b`, `tinyllama`. Если модель не поддерживает tool-calling — деградация до обычного ответа (retry без tools).
- FR-5: Рабочий контур агента: цикл `LLM → tools → LLM` внутри одного сообщения; демо-инструменты `get_current_time` и `http_get` (безопасный: только http(s), таймаут 10 с, обрезка тела до 4000 символов, опциональный allowlist хостов).
- FR-6: Приём сообщений: webhook (default, `TELEGRAM_MODE=webhook`) и long polling (`TELEGRAM_MODE=polling`). Оба — адаптеры одного входящего порта.
- FR-7: `/start` — мгновенное приветствие без вызова LLM.
- FR-8: Во время обработки — статус «печатает…» (`sendChatAction`, повтор каждые ~5 с).
- FR-9: Step-by-step CLI развёртывания (`npm run setup`): проверка Node, установка зависимостей, вопрос про токен BotFather (скрытый ввод, валидация формата + `getMe`), выбор канала, выбор Local AI (Jan/Ollama/vLLM), установка Jan/Ollama при отсутствии (только после явного согласия), выбор модели, настройка логов, запись `.env`, опциональный запуск `npm start`.

### Нефункциональные

- NFR-1: Zero runtime dependencies. Dev-deps: `typescript`, `tsx`, `@types/node`. Тесты — `node:test`. Env — `node --env-file=.env`.
- NFR-2: `TELEGRAM_BOT_TOKEN` и прочие секреты только в `.env` (в `.gitignore`); не в коде, не в git, не в логах.
- NFR-3: Логирование не имеет права сорвать ответ пользователю (fail-open) и не содержит секретов/полного текста сообщений.
- NFR-4: Webhook отвечает Telegram HTTP 200 до завершения обработки (иначе ретраи и двойные ответы при медленной локальной модели); дедупликация по `update_id`.
- NFR-5: Таймауты: LLM `LLM_TIMEOUT_MS` (default 120000 — холодная загрузка модели), Telegram API 30 c (long poll — timeout+5 c), tool `http_get` 10 c. Всё через `AbortController` в адаптерах.
- NFR-6: Ответы длиннее 4096 символов режутся на несколько сообщений; `<think>…</think>` (qwen3) вычищается из ответа.
- NFR-7: Graceful shutdown: SIGINT/SIGTERM → закрыть приём, дождаться текущей обработки (потолок 30 с), дослать очередь логов, выход 0.

## 3. Архитектура: гексагон (ports & adapters)

Правило зависимостей: ядро (`src/agent/`, `src/ports/`) не импортирует адаптеры, `node:http`, Telegram/LLM URL и не вызывает `console`. Адаптеры реализуют порты. Все реализации соединяются только в composition root (`src/index.ts` + `src/config.ts`). CLI развёртывания (`src/setup/`) — вне гексагона.

### Порты (5)

| Порт | Направление | Контракт |
| --- | --- | --- |
| `MessageHandler` | driving | `handle({ chatId, text, requestId, spanId }): Promise<void>` |
| `LlmClient` | driven | `chat({ messages, tools? }) → { content?, toolCalls? }`; ошибки — `LlmError` с кодом `timeout \| http \| tools_unsupported \| bad_response` |
| `ToolRegistry` / `Tool` | driven | `specs(): ToolSpec[]`, `execute(name, args): Promise<string>` |
| `ReplySender` | driven | `send(chatId, text)`, `notifyTyping(chatId)` (best-effort) |
| `Observability` | driven | `emit(event): void` — никогда не бросает, не Promise |

`requestId` + root `spanId` создаёт driving-адаптер (UUID на update); ядро открывает дочерние spans с `parentSpanId`.

### Ядро

`AgentRuntime implements MessageHandler`: системный промпт, `[system, user]` на каждый вызов, tool loop с лимитом итераций (5), `/start` без LLM, typing-интервал, закрытие span в `finally` (`handle.finished` либо `handle.failed`, «висящих» started нет), дружелюбные тексты ошибок пользователю (`timeout`, `tool_loop_limit`, generic).

### Адаптеры

- `telegram/client.ts` — `ReplySender` + низкоуровневый Bot API (`sendMessage` с резкой ≤4096 по границе `\n`, `sendChatAction`, `getUpdates`, `setWebhook`, `deleteWebhook`, `getMe`).
- `telegram/webhook.ts` — driving: `node:http`, проверка `X-Telegram-Bot-Api-Secret-Token`, 200 сразу + асинхронный `handle`, дедуп `update_id` (Set, лимит 1000), `GET /health` (жив), `GET /ready` (webhook зарегистрирован, иначе 503).
- `telegram/polling.ts` — driving: `deleteWebhook` при старте, цикл `getUpdates` с offset, последовательная обработка.
- `llm/openaiCompat.ts` — `LlmClient`: `POST {base}/chat/completions`, маппинг tools в OpenAI-формат, вычистка `<think>`, HTTP 400 при отправленных tools → `tools_unsupported`.
- `tools/time.ts`, `tools/httpGet.ts`, `tools/registry.ts`.
- Конвейер Observability (порядок обёрток): `Safe(Redact(Queue(Sink)))`.

### Observability

- Каталог событий — константы (`update.accepted/ignored`, `handle.started/finished/failed`, `llm.turn`, `tool.executed`, `reply.sent`, `telegram.api_error`, `llm.http_error`, `obs.dropped`, `polling.tick`).
- Каждое событие: `requestId`, `spanId`/`parentSpanId`, `durationMs`, `outcome`, поля-скаляры.
- `handle.finished/failed` содержит `timeline` — строку шагов вида `llm:1200ms(tools) > get_current_time:2ms > llm:400ms > reply:80ms`.
- Слои: **Safe** (глотает исключения), **Redact** (выкидывает ключи `text/prompt/messages/body/headers` и содержащие `token/authorization/secret/api_key/password`; token-like и слишком длинные значения → `[redacted]`), **Queue** (bounded 256, drop-oldest + `obs.dropped`, запись вне горячего пути, `flush()` для shutdown), **Sink** (`LOG_FORMAT=json` — JSON lines, `pretty` — человекочитаемое дерево; фильтр `LOG_LEVEL`).
- Позже: OTel/Prometheus — новый sink, каталог и ядро не меняются.

## 4. Конфигурация

`.env` (создаёт мастер или вручную по `.env.example`): `TELEGRAM_BOT_TOKEN`, `TELEGRAM_MODE=webhook|polling` (default webhook), `WEBHOOK_URL` (обязателен в webhook-режиме, HTTPS; иначе fail fast без тихого fallback), `WEBHOOK_SECRET` (обязателен в webhook-режиме), `PORT=8080`, `LLM_BASE_URL`, `LLM_MODEL`, `LLM_API_KEY` (опционален), `LLM_TIMEOUT_MS=120000`, `LOG_LEVEL=info`, `LOG_FORMAT=json`.

## 5. CLI развёртывания

`npm run setup` → мастер на `node:readline` (8 шагов, без inquirer): Node ≥ 22 → `npm install` → токен (скрытый ввод, `^\d+:[A-Za-z0-9_-]+$`, `getMe`) → канал (webhook: URL/порт/секрет; совет polling без публичного HTTPS) → Local AI (Jan default; probe `GET {base}/models`; при отсутствии — согласие на установку: Jan — страница скачивания + ожидание probe после «Settings → Local API Server → Start Server»; Ollama — `scripts/install-ollama.ps1|.sh`; vLLM — только URL) → модель → логи → `.env` (overwrite спросить) → опциональный `npm start`. Ничего не устанавливается без явного «да». Токен не печатается.

## 6. Расширение (не в v1)

| Позже | Как | Что не трогается |
| --- | --- | --- |
| RAG | порт `Retriever`, chunks в messages | Telegram-адаптеры |
| Память диалога | порт `SessionStore` по `chatId` | `LlmClient` |
| Параллельные модели | `FanoutLlm implements LlmClient` через `Promise.all` | webhook/polling, ядро |
| Другой канал (Slack…) | новый driving-адаптер на `MessageHandler` | ядро |
| Внешний агент/сервис | `Tool` или отдельный `LlmClient` | всё, кроме composition root |
| OTel/Prometheus | новый sink конвейера | каталог событий, ядро |

## 7. Тестирование

`node:test`, тесты по границам: ядро на фейках всех портов (tool loop, `/start`, ошибки, лимит, typing, timeline); конвейер логов (fail-open, redact, bounded queue); LLM-адаптер на фикстурах (parse, `<think>`, timeout, 400→tools_unsupported); Telegram-клиент (резка 4096, typing глотает ошибки); webhook (200 до завершения handle, дедуп, секрет, health/ready); polling (deleteWebhook, offset); config (fail fast); мастер CLI на скриптованном I/O (порты Jan/Ollama, отказ от установки, маскировка токена). Финал — ручная e2e-проверка по чек-листу плана.

## 8. Вне рамок v1

RAG, история чата, fan-out моделей, сторонние SaaS-агенты, OTel/Prometheus, автоустановка vLLM, rate limiting / allowlist чатов (решение пользователя: не включать), параллельная обработка апдейтов (v1 — последовательная).
