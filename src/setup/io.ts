import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { Writable } from "node:stream";

export type Io = {
  ask(q: string, def?: string): Promise<string>;
  askHidden(q: string): Promise<string>;
  confirm(q: string, def?: boolean): Promise<boolean>;
  say(text: string): void;
};

export function terminalIo(): Io {
  return {
    say: (t) => stdout.write(t + "\n"),
    async ask(q, def = "") {
      const rl = createInterface({ input: stdin, output: stdout });
      try {
        const a = (await rl.question(def ? `${q} [${def}]: ` : `${q}: `)).trim();
        return a || def;
      } finally {
        rl.close();
      }
    },
    async askHidden(q) {
      // скрытый ввод: приглушаем echo через muted output stream
      let muted = false;
      const muteable = new Writable({
        write(chunk, _enc, cb) {
          if (!muted) stdout.write(chunk);
          cb();
        },
      });
      const rl = createInterface({ input: stdin, output: muteable, terminal: true });
      stdout.write(`${q}: `);
      muted = true;
      try {
        const a = (await rl.question("")).trim();
        stdout.write("\n");
        return a;
      } finally {
        rl.close();
      }
    },
    async confirm(q, def = true) {
      const a = await this.ask(`${q} (y/n)`, def ? "y" : "n");
      return a.toLowerCase().startsWith("y") || a.toLowerCase().startsWith("д");
    },
  };
}
