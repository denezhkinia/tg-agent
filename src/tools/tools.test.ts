import { test } from "node:test";
import assert from "node:assert/strict";
import { timeTool } from "./time";
import { httpGetTool } from "./httpGet";
import { SimpleToolRegistry } from "./registry";

test("time tool returns ISO timestamp", async () => {
  const out = await timeTool().execute({});
  assert.match(out, /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/);
});

test("http_get rejects non-http and disallowed hosts", async () => {
  const t = httpGetTool({ allowedHosts: ["example.com"] });
  await assert.rejects(t.execute({ url: "file:///etc/passwd" }));
  await assert.rejects(t.execute({ url: "https://evil.com/x" }));
});

test("http_get fetches allowed host, truncates body", async () => {
  const t = httpGetTool({
    allowedHosts: ["example.com"],
    fetchFn: (async () => new Response("A".repeat(10_000))) as typeof fetch,
  });
  const out = await t.execute({ url: "https://example.com/page" });
  assert.ok(out.length <= 4_000);
});

test("registry: specs and execute by name, unknown throws", async () => {
  const reg = new SimpleToolRegistry([timeTool()]);
  assert.equal(reg.specs()[0]!.name, "get_current_time");
  await assert.rejects(reg.execute("nope", {}));
});
