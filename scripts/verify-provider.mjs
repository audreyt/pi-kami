import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

async function registeredExtension() {
	const mod = await import("../index.ts");
	const providers = new Map();
	const commands = new Map();
	const tools = new Map();
	const handlers = new Map();
	mod.default({
		registerProvider(id, config) {
			providers.set(id, config);
		},
		registerCommand(name, config) {
			commands.set(name, config);
		},
		registerTool(config) {
			tools.set(config.name, config);
		},
		on(event, handler) {
			handlers.set(event, [...(handlers.get(event) ?? []), handler]);
		},
	});
	return { mod, providers, commands, tools, handlers };
}

if (process.argv.includes("--probe-child")) {
	const { providers, commands, tools, handlers } = await registeredExtension();
	const splash = providers.get("splash");
	const model = splash?.models?.find(({ id }) => id === "qwen4-35b-a3b");
	const ctx = { model: { provider: "splash", id: "qwen4-35b-a3b" } };
	const basePayload = { model: "qwen4-35b-a3b", messages: [{ role: "user", content: "hi" }], stream: true };
	let seeded;
	for (const h of handlers.get("before_provider_request") ?? []) {
		const res = await h({ payload: basePayload }, ctx);
		if (res !== undefined) seeded = res;
	}
	let explicitMinusOne;
	for (const h of handlers.get("before_provider_request") ?? []) {
		const res = await h({ payload: { ...basePayload, seed: -1 } }, ctx);
		if (res !== undefined) explicitMinusOne = res;
	}
	process.stdout.write(
		JSON.stringify({
			providerIds: [...providers.keys()],
			commandNames: [...commands.keys()],
			toolNames: [...tools.keys()],
			api: splash?.api,
			baseUrl: splash?.baseUrl,
			model,
			seeded,
			explicitMinusOne: explicitMinusOne ?? null,
		}),
	);
	process.exit(0);
}

function runProbe(extraEnv = {}) {
	const env = { ...process.env };
	for (const k of Object.keys(env)) {
		if (k.startsWith("PI_KAMI_") || k.startsWith("DS4_")) delete env[k];
	}
	Object.assign(env, extraEnv);
	const res = spawnSync(process.execPath, [fileURLToPath(import.meta.url), "--probe-child"], {
		env,
		encoding: "utf8",
	});
	assert.equal(res.status, 0, `probe child failed: ${res.stderr || res.stdout}`);
	return JSON.parse(res.stdout.trim());
}

const { mod } = await registeredExtension();

// 1. Constants & variant identity
assert.equal(mod.PROVIDER_ID, "splash");
assert.equal(mod.MODEL_ID, "qwen4-35b-a3b");
assert.equal(mod.STEERING_VARIANT, "cast");
assert.equal(mod.DEFAULT_OPENCC_CONFIG, "s2tw");
assert.equal(mod.SPLASH_MODEL_REPO, "mlx-community/Qwen4-35B-A3B-4bit");
assert.equal(mod.SPLASH_DRAFT_REPO, "RadixArk/Qwen4-35B-A3B-Dflash2");
assert.equal(mod.PINNED_ASSETS.refusalSteer.file, "dongfangshuo-qwen4-abliterated.steer.safetensors");
assert.equal(mod.PINNED_ASSETS.castSteer.file, "arete-cast-only-L16_39.steer.safetensors");
assert.equal(mod.PINNED_ASSETS.castSteer.modifier, ":alpha=0.50,norm=0");
assert.equal(mod.PINNED_ASSETS.zhTwMask.file, "mask_zh-TW_t1.json");

// 2. Pure helpers: context tiers, parsing, protocol, hardware guard, legacy env detection
assert.equal(mod.parseContextTokens("256K"), 262_144);
assert.equal(mod.parseContextTokens("512k"), 524_288);
assert.equal(mod.parseContextTokens("1M"), 1_048_576);
assert.equal(mod.parseContextTokens("131072"), 131_072);
assert.throws(() => mod.parseContextTokens("bad"), /Invalid PI_KAMI_MAX_CONTEXT/);

assert.equal(mod.splashDefaultContext(32, undefined), 262_144);
assert.equal(mod.splashDefaultContext(48, undefined), 524_288);
assert.equal(mod.splashDefaultContext(96, undefined), 1_048_576);
assert.equal(mod.splashDefaultContext(128, undefined), 1_048_576);
assert.equal(mod.splashDefaultContext(128, "256K"), 262_144);

assert.equal(mod.selectedProtocol(undefined), "openai-completions");
assert.equal(mod.selectedProtocol("openai"), "openai-completions");
assert.equal(mod.selectedProtocol("openai-responses"), "openai-responses");
assert.equal(mod.selectedProtocol("responses"), "openai-responses");
assert.equal(mod.selectedProtocol("anthropic"), "anthropic-messages");

assert.equal(
	mod.splashHardwareProblem({
		platform: "darwin",
		arch: "arm64",
		macOs: { full: "26.4", major: 26, minor: 4 },
		chip: "Apple M5 Max",
		memoryGb: 128,
	}),
	undefined,
);
assert.match(
	mod.splashHardwareProblem({
		platform: "darwin",
		arch: "arm64",
		macOs: { full: "26.4", major: 26, minor: 4 },
		chip: "Apple M2 Max",
		memoryGb: 64,
	}) ?? "",
	/@v0\.8\.2/,
);
assert.match(
	mod.splashHardwareProblem({
		platform: "darwin",
		arch: "arm64",
		macOs: { full: "25.3", major: 25, minor: 3 },
		chip: "Apple M4 Max",
		memoryGb: 64,
	}) ?? "",
	/macOS 26\.4/,
);
assert.match(
	mod.splashHardwareProblem({
		platform: "darwin",
		arch: "arm64",
		macOs: { full: "26.4", major: 26, minor: 4 },
		chip: "Apple M3",
		memoryGb: 24,
	}) ?? "",
	/32 GB/,
);
assert.match(
	mod.splashHardwareProblem({
		platform: "linux",
		arch: "arm64",
		chip: "Grace",
		memoryGb: 128,
	}) ?? "",
	/YASAKANI/,
);

assert.deepEqual(
	mod.detectLegacyEnvVars({ DS4_PORT: "8000", PI_KAMI_KAPITSA_PORT: "11505", PI_KAMI_SPLASH_PORT: "11508" }).sort(),
	["DS4_PORT", "PI_KAMI_KAPITSA_PORT"],
);

// 3. Build Splash serve args (CAST + OpenCC s2tw default stack, off switches, opt-in mask)
const defaultArgs = mod.buildSplashServeArgs({
	port: 11508,
	contextWindow: 524_288,
	assetsDir: "/tmp/assets",
	env: {},
});
assert.ok(defaultArgs.includes("--default-seed") && defaultArgs.includes("42"));
assert.ok(defaultArgs.includes("--verify-rows") && defaultArgs.includes("all"));
assert.ok(defaultArgs.includes("/tmp/assets/dongfangshuo-qwen4-abliterated.steer.safetensors"));
assert.ok(defaultArgs.includes("/tmp/assets/arete-cast-only-L16_39.steer.safetensors:alpha=0.50,norm=0"));
const openccIdx = defaultArgs.indexOf("--opencc");
assert.ok(openccIdx >= 0 && defaultArgs[openccIdx + 1] === "s2tw");
assert.equal(defaultArgs.includes("--suppress-tokens"), false);

const offArgs = mod.buildSplashServeArgs({
	port: 11508,
	contextWindow: 262_144,
	assetsDir: "/tmp/assets",
	env: { PI_KAMI_STEER: "off", PI_KAMI_OPENCC: "off", PI_KAMI_REPRODUCIBLE: "0" },
});
assert.equal(offArgs.includes("--steer"), false);
assert.equal(offArgs.includes("--opencc"), false);
assert.equal(offArgs.includes("--suppress-tokens"), false);
assert.equal(offArgs.includes("--default-seed"), false);

const optInArgs = mod.buildSplashServeArgs({
	port: 11508,
	contextWindow: 262_144,
	assetsDir: "/tmp/assets",
	env: { PI_KAMI_OPENCC: "s2twp", PI_KAMI_SUPPRESS_TOKENS: "default" },
});
const optOpenccIdx = optInArgs.indexOf("--opencc");
assert.ok(optOpenccIdx >= 0 && optInArgs[optOpenccIdx + 1] === "s2twp");
const optSuppressIdx = optInArgs.indexOf("--suppress-tokens");
assert.ok(optSuppressIdx >= 0 && optInArgs[optSuppressIdx + 1] === "/tmp/assets/mask_zh-TW_t1.json");

const customMaskArgs = mod.buildSplashServeArgs({
	port: 11508,
	contextWindow: 262_144,
	assetsDir: "/tmp/assets",
	env: { PI_KAMI_SUPPRESS_TOKENS: "/tmp/custom-mask.json" },
});
const customSuppressIdx = customMaskArgs.indexOf("--suppress-tokens");
assert.ok(customSuppressIdx >= 0 && customMaskArgs[customSuppressIdx + 1] === "/tmp/custom-mask.json");

// 4. Child registration checks (unpinned mode guarantees registration on any host OS)
const unpinned = runProbe({ PI_KAMI_SPLASH_UNPINNED: "1", PI_KAMI_MAX_CONTEXT: "512K" });
assert.deepEqual(unpinned.providerIds, ["splash"]);
assert.equal(unpinned.providerIds.includes("ds4"), false);
assert.equal(unpinned.providerIds.includes("kapitsa"), false);
assert.equal(unpinned.providerIds.includes("rec"), false);
assert.deepEqual(unpinned.commandNames, ["kami", "kami-decide", "kami-extract"]);
assert.deepEqual(unpinned.toolNames, ["kami_decide", "kami_extract"]);
assert.equal(mod.resolveKamiBaseUrl({ PI_KAMI_BASE_URL: "max" }), "http://127.0.0.1:11508");
assert.equal(mod.resolveKamiBaseUrl({ PI_KAMI_BASE_URL: "max-alt" }), "http://127.0.0.1:11531");
assert.equal(mod.resolveKamiBaseUrl({ PI_KAMI_BASE_URL: "dgx" }), "http://127.0.0.1:18088");
assert.equal(mod.resolveKamiBaseUrl({ PI_KAMI_BASE_URL: "msi" }), "http://127.0.0.1:8767");
assert.equal(unpinned.api, "openai-completions");
assert.equal(unpinned.baseUrl, "http://127.0.0.1:11508/v1");
assert.equal(unpinned.model.id, "qwen4-35b-a3b");
assert.equal(unpinned.model.contextWindow, 524_288);
assert.deepEqual(unpinned.model.input, ["text", "image"]);
assert.equal(unpinned.seeded.seed, 42);
assert.equal(unpinned.explicitMinusOne, null, "explicit seed=-1 must not be overwritten");

const anthropic = runProbe({ PI_KAMI_SPLASH_UNPINNED: "1", PI_KAMI_PROTOCOL: "anthropic" });
assert.equal(anthropic.api, "anthropic-messages");
assert.equal(anthropic.baseUrl, "http://127.0.0.1:11508");

const responses = runProbe({ PI_KAMI_SPLASH_UNPINNED: "1", PI_KAMI_PROTOCOL: "openai-responses" });
assert.equal(responses.api, "openai-responses");
assert.equal(responses.baseUrl, "http://127.0.0.1:11508/v1");

if (process.platform !== "darwin") {
	const gated = runProbe({});
	assert.deepEqual(gated.providerIds, [], "non-macOS host must not register splash without PI_KAMI_SPLASH_UNPINNED=1");
}

console.log(
	`Provider verified (CAST v0.9.0): splash/qwen4-35b-a3b, /kami, /kami-decide, /kami-extract, kami_decide & kami_extract tools, protocols (chat/responses/anthropic), hardware guards, seed=42 & seed=-1 opt-out`,
);
