import { writeFileSync } from "node:fs";

export function writeEnvFile(path: string, env: Record<string, string>): void {
  const content = Object.entries(env)
    .map(([k, v]) => `${k}=${v}`)
    .join("\n");
  writeFileSync(path, content + "\n", { encoding: "utf8" });
}
