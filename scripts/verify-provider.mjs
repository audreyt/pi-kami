import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const startBudget = (ctx, maxTokens) =>
  14_012 + 11_298 + Math.min(maxTokens, Math.floor(ctx * 0.5)) + 16_384 + 8_192 + 12_288;

async function registeredExtension() {
  const { default: register } = await import("../index.ts");
  const providers = new Map();
  const handlers = new Map();
  register({
    registerProvider(id, config) {
      providers.set(id, config);
    },
    registerCommand() {},
    on(event, handler) {
      handlers.set(event, [...(handlers.get(event) ?? []), handler]);
    },
  });
  return { providers, handlers };
}

async function advertisedDeepseek() {
  const { providers } = await registeredExtension();
  const model = providers.get("ds4")?.models?.find(({ id }) => id === "deepseek-v4-flash");
  return { registeredId: providers.has("ds4") ? "ds4" : undefined, model };
}

if (process.argv.includes("--override-100k")) {
  const { model } = await advertisedDeepseek();
  process.stdout.write(JSON.stringify({
    contextWindow: model.contextWindow,
    maxTokens: model.maxTokens,
  }));
  process.exit(0);
}

if (process.argv.includes("--override-kapitsa-64k")) {
  const { providers } = await registeredExtension();
  const model = providers.get("kapitsa")?.models?.find(({ id }) => id === "arete-27b-pi");
  process.stdout.write(JSON.stringify({
    contextWindow: model?.contextWindow,
    input: model?.input,
  }));
  process.exit(0);
}

// Keep the release check independent of the invoking shell's configuration.
delete process.env.DS4_CONTEXT_KB;
delete process.env.PI_KAMI_KAPITSA_CONTEXT;

const { registeredId, model } = await advertisedDeepseek();
assert.equal(registeredId, "ds4");
assert.ok(model, "ds4/deepseek-v4-flash was not registered");
assert.deepEqual(model.thinkingLevelMap, {
  off: "none",
  minimal: null,
  low: null,
  medium: null,
  high: "high",
  xhigh: null,
  max: "max",
});
assert.equal(model.contextWindow, 128_000, "the managed Maya vision context must fit a 128 GB Mac");
assert.equal(model.maxTokens, 64_000, "advertised maxTokens must stay under senpi's half-window reserve");
assert.ok(
  startBudget(model.contextWindow, model.maxTokens) <= model.contextWindow,
  "default window must host omo's 2026-09-27 start budget",
);
assert.deepEqual(model.input, ["text", "image"], "the managed V4.1 path runs the vision sidecar and must advertise image input");

const child = spawnSync(
  process.execPath,
  [fileURLToPath(import.meta.url), "--override-100k"],
  {
    env: { ...process.env, DS4_CONTEXT_KB: "100" },
    encoding: "utf8",
  },
);
assert.equal(child.status, 0, `100k override child failed: ${child.stderr || child.stdout}`);
const overridden = JSON.parse(child.stdout.trim());
assert.equal(overridden.contextWindow, 100_000, "DS4_CONTEXT_KB=100 must advertise a 100k window");
assert.ok(
  overridden.maxTokens < 50_000,
  `100k override must not reserve half-window output (got maxTokens=${overridden.maxTokens})`,
);
assert.ok(
  startBudget(overridden.contextWindow, overridden.maxTokens) <= overridden.contextWindow,
  `100k override must still admit (maxTokens=${overridden.maxTokens})`,
);

const { providers, handlers } = await registeredExtension();
assert.equal(providers.has("rec"), false, "rec/flint must be removed in favor of kapitsa/arete-27b-pi");
const kapitsaSupported = (() => {
  if (process.platform !== "darwin" || process.arch !== "arm64") return false;
  const osMajor = Number.parseInt(
    (spawnSync("/usr/bin/sw_vers", ["-productVersion"], { encoding: "utf8" }).stdout ?? "").split(".")[0] ?? "",
    10,
  );
  if (Number.isFinite(osMajor) && osMajor < 14) return false;
  const memoryGb = Math.round(Number(spawnSync("sysctl", ["-n", "hw.memsize"], { encoding: "utf8" }).stdout) / 2 ** 30);
  return memoryGb >= 32;
})();
const expectedKapitsaContext = (() => {
  const memoryGb = Math.round(Number(spawnSync("sysctl", ["-n", "hw.memsize"], { encoding: "utf8" }).stdout) / 2 ** 30);
  if (memoryGb >= 48) return 262_144;
  if (memoryGb >= 36) return 131_072;
  return 65_536;
})();
if (!kapitsaSupported && !process.env.PI_KAMI_KAPITSA_UNPINNED) {
  assert.equal(providers.has("kapitsa"), false, "kapitsa/arete-27b-pi must not be offered below 32 GB or macOS 14.0");
} else if (process.platform === "darwin") {
  const providerOrder = [...providers.keys()];
  assert.ok(
    providerOrder.indexOf("kapitsa") >= 0 &&
      providerOrder.indexOf("kapitsa") < providerOrder.indexOf("ds4"),
    `kapitsa must be registered before ds4 as the default tier (got: ${providerOrder.join(", ")})`,
  );
  const kapitsa = providers.get("kapitsa");
  assert.ok(kapitsa, "kapitsa provider was not registered on macOS");
  assert.equal(kapitsa.api, "openai-completions");
  assert.equal(kapitsa.baseUrl, "http://127.0.0.1:11505/v1");
  const arete = kapitsa.models.find(({ id }) => id === "arete-27b-pi");
  assert.ok(arete, "kapitsa/arete-27b-pi was not registered");
  assert.deepEqual(arete.input, ["text", "image"]);
  assert.equal(arete.contextWindow, expectedKapitsaContext);
  assert.equal(arete.maxTokens, 8_192);
  const ctx = { model: { provider: "kapitsa", id: "arete-27b-pi" } };
  const payload = {
    model: "arete-27b-pi",
    messages: [{ role: "user", content: "hi" }],
    stream: true,
  };
  const rewritten = [];
  for (const handler of handlers.get("before_provider_request") ?? []) {
    const result = await handler({ payload }, ctx);
    if (result !== undefined) rewritten.push(result);
  }
  assert.equal(rewritten.length, 1, "exactly one handler must rewrite kapitsa/arete-27b-pi requests");
  const [sent] = rewritten;
  assert.equal(sent.seed, 42, "reproducible mode must send seed 42 to kapitsa");
  assert.deepEqual(sent.messages, payload.messages);

  const kapitsaOverride = spawnSync(
    process.execPath,
    [fileURLToPath(import.meta.url), "--override-kapitsa-64k"],
    {
      env: { ...process.env, PI_KAMI_KAPITSA_CONTEXT: "65536" },
      encoding: "utf8",
    },
  );
  assert.equal(kapitsaOverride.status, 0, `kapitsa 64k override child failed: ${kapitsaOverride.stderr || kapitsaOverride.stdout}`);
  const kapitsaOverridden = JSON.parse(kapitsaOverride.stdout.trim());
  assert.equal(kapitsaOverridden.contextWindow, 65_536, "PI_KAMI_KAPITSA_CONTEXT=65536 must advertise a 64k window");
  assert.deepEqual(kapitsaOverridden.input, ["text", "image"]);
}

const kapitsaResult = providers.has("kapitsa")
  ? `kapitsa/arete-27b-pi registered at ${expectedKapitsaContext} context (text+image) with seed 42`
  : "kapitsa/arete-27b-pi not offered on this machine";
console.log(`Provider verified: off=none, high=high, max=max; default context=128000; maxTokens=64000; input=text+image; ${kapitsaResult}`);
