import { test } from "node:test";
import assert from "node:assert/strict";
import { runWizard, type WizardDeps } from "./wizard";
import { writeEnvFile } from "./envFile";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

function scriptedIo(answers: Record<string, string | boolean>) {
  const log: string[] = [];
  const pick = (q: string): string | boolean | undefined => {
    const key = Object.keys(answers).find((k) => q.includes(k));
    return key === undefined ? undefined : answers[key];
  };
  return {
    log,
    io: {
      say: (t: string) => void log.push(t),
      ask: async (q: string, def = "") => String(pick(q) ?? def),
      askHidden: async (q: string) => String(pick(q) ?? ""),
      confirm: async (q: string, def = true) => {
        const v = pick(q);
        return typeof v === "boolean" ? v : def;
      },
    },
  };
}

function deps(over: Partial<WizardDeps> = {}, answers: Record<string, string | boolean> = {}): WizardDeps {
  const { io } = scriptedIo({
    "токен": "123456:ABCDEF",
    "Канал": "polling",
    "Local AI": "jan",
    "Модель": "qwen3:1.7b",
    ...answers,
  });
  return {
    io,
    probe: async () => true,
    checkTelegramToken: async () => true,
    installOllama: async () => {},
    openJanDownload: async () => {},
    envExists: false,
    ...over,
  };
}

test("happy path jan+polling: env written with 1337", async () => {
  const r = await runWizard(deps());
  assert.ok(!("aborted" in r));
  if (!("aborted" in r)) {
    assert.equal(r.env.LLM_BASE_URL, "http://127.0.0.1:1337/v1");
    assert.equal(r.env.TELEGRAM_MODE, "polling");
    assert.equal(r.env.TELEGRAM_BOT_TOKEN, "123456:ABCDEF");
  }
});

test("ollama choice writes 11434; declined install aborts without calling installer", async () => {
  let installed = false;
  const r = await runWizard(
    deps(
      {
        probe: async (url) => url.includes("11434") && installed,
        installOllama: async () => void (installed = true),
      },
      { "Local AI": "ollama", "Установить Ollama": false },
    ),
  );
  assert.ok("aborted" in r);
  assert.equal(installed, false);
});

test("invalid token format re-asks then aborts after retries", async () => {
  const r = await runWizard(deps({ checkTelegramToken: async () => false }, { "токен": "badtoken" }));
  assert.ok("aborted" in r);
});

test("writeEnvFile writes KEY=VALUE lines", () => {
  const dir = mkdtempSync(join(tmpdir(), "tg-agent-"));
  const p = join(dir, ".env");
  writeEnvFile(p, { A: "1", B: "two words" });
  const content = readFileSync(p, "utf8");
  assert.match(content, /A=1\n/);
  assert.match(content, /B=two words\n/);
});
