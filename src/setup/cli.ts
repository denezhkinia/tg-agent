import { existsSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { platform } from "node:os";
import { terminalIo } from "./io";
import { runWizard } from "./wizard";
import { writeEnvFile } from "./envFile";

const io = terminalIo();

async function probe(url: string, apiKey?: string): Promise<boolean> {
  try {
    const res = await fetch(`${url}/models`, {
      headers: apiKey ? { authorization: `Bearer ${apiKey}` } : {},
      signal: AbortSignal.timeout(3000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function checkTelegramToken(token: string): Promise<boolean> {
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/getMe`, {
      signal: AbortSignal.timeout(10_000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function installOllama(): Promise<void> {
  const cmd =
    platform() === "win32"
      ? ["powershell", "-ExecutionPolicy", "Bypass", "-File", "scripts/install-ollama.ps1"]
      : ["bash", "scripts/install-ollama.sh"];
  io.say(`Выполняю: ${cmd.join(" ")}`);
  const r = spawnSync(cmd[0]!, cmd.slice(1), { stdio: "inherit" });
  if (r.status !== 0) throw new Error("ollama install failed");
}

async function openJanDownload(): Promise<void> {
  const url = "https://www.jan.ai/";
  const cmd =
    platform() === "win32"
      ? ["cmd", "/c", "start", "", url]
      : platform() === "darwin"
        ? ["open", url]
        : ["xdg-open", url];
  spawnSync(cmd[0]!, cmd.slice(1));
}

const result = await runWizard({
  io,
  probe,
  checkTelegramToken,
  installOllama,
  openJanDownload,
  envExists: existsSync(".env"),
});

if ("aborted" in result) {
  io.say(`Мастер остановлен: ${result.reason}. Исправьте и запустите npm run setup снова.`);
  process.exit(1);
}

writeEnvFile(".env", result.env);
io.say(".env записан.");

if (result.startNow) {
  const child = spawn("npm", ["start"], { stdio: "inherit", shell: true });
  child.on("exit", (code) => process.exit(code ?? 0));
} else {
  io.say("Готово. Запуск: npm start");
}
