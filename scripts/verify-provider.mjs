import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { preferredBackend } from "../backend.ts";
import { downloadProgress } from "../progress.ts";
import { ensureYasakaniModels } from "../yasakani.ts";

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
	const { mod, providers, commands, tools, handlers } = await registeredExtension();
	const active = providers.get(mod.PROVIDER_ID);
	const model = active?.models?.find(({ id }) => id === mod.MODEL_ID);
	const ctx = { model: { provider: mod.PROVIDER_ID, id: mod.MODEL_ID } };
	const basePayload = { model: mod.MODEL_ID, messages: [{ role: "user", content: "hi" }], stream: true };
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
			providerId: mod.PROVIDER_ID,
			managedBy: mod.MANAGED_BY,
			providerIds: [...providers.keys()],
			commandNames: [...commands.keys()],
			toolNames: [...tools.keys()],
			api: active?.api,
			baseUrl: active?.baseUrl,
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

for (const k of Object.keys(process.env)) {
	if (k.startsWith("PI_KAMI_") || k.startsWith("DS4_")) delete process.env[k];
}

const { mod } = await registeredExtension();

// A resumed transfer starts half finished; only newly written bytes count toward its speed.
const resumed = { at: 1000, bytes: 512 * 1024 };
const progress = downloadProgress(1024 ** 2, resumed, { at: 3000, bytes: 768 * 1024 });
assert.match(progress, /75% .*128\.0 KiB\/s, 0:02 left/);
assert.doesNotMatch(downloadProgress(1024 ** 2, resumed, resumed), /left|NaN|Infinity/);
assert.match(downloadProgress(1024 ** 2, resumed, { at: 4000, bytes: 1024 ** 2 - 1 }), /99%/);
assert.equal(downloadProgress(0, { at: 0, bytes: 0 }, { at: 1000, bytes: 0 }), "0 B");
assert.match(downloadProgress(100, { at: 0, bytes: 0 }, { at: 1000, bytes: 29 }), /29%/);
assert.match(downloadProgress(100, { at: 0, bytes: 0 }, { at: 1000, bytes: 57 }), /57%/);
assert.match(downloadProgress(100, { at: 0, bytes: 0 }, { at: 1000, bytes: 58 }), /58%/);
assert.match(downloadProgress(50, { at: 0, bytes: 0 }, { at: 1000, bytes: 29 }), /58%/);
assert.match(downloadProgress(100_000_000, { at: 0, bytes: 0 }, { at: 1000, bytes: 28_999_999 }), /28%/);
assert.match(downloadProgress(100_000_000, { at: 0, bytes: 0 }, { at: 1000, bytes: 29_000_000 }), /29%/);
for (const [sec, expected] of [
	[59, "0:59"],
	[60, "1:00"],
	[61, "1:01"],
	[3599, "59:59"],
	[3600, "60:00"],
	[3601, "60:01"],
]) {
	const rem = sec * 1000;
	const p1000 = downloadProgress(1000 + rem, { at: 0, bytes: 0 }, { at: 1000, bytes: 1000 });
	const p1100 = downloadProgress(1100 + rem, { at: 0, bytes: 0 }, { at: 1100, bytes: 1100 });
	assert.match(p1000, new RegExp(`1000 B/s, ${expected} left$`));
	assert.match(p1100, new RegExp(`1000 B/s, ${expected} left$`));
}
assert.match(downloadProgress(2072, { at: 0, bytes: 0 }, { at: 500, bytes: 2072 - 76 }), /1\.9 KiB \/ 2\.0 KiB$/);
assert.match(downloadProgress(2072, { at: 0, bytes: 0 }, { at: 500, bytes: 2072 - 75 }), /96% 2\.0 KiB \/ 2\.0 KiB \(75 B remaining\)$/);
assert.match(downloadProgress(2072, { at: 0, bytes: 0 }, { at: 500, bytes: 2071 }), /99% 2\.0 KiB \/ 2\.0 KiB \(1 B remaining\)$/);
assert.match(downloadProgress(2072, { at: 0, bytes: 0 }, { at: 500, bytes: 2072 }), /100% 2\.0 KiB \/ 2\.0 KiB$/);
const largeGiB = 20_480_459_264;
assert.match(downloadProgress(largeGiB, { at: 0, bytes: 0 }, { at: 500, bytes: largeGiB - 9_571_390 }), /19\.06 GiB \/ 19\.07 GiB$/);
assert.match(downloadProgress(largeGiB, { at: 0, bytes: 0 }, { at: 500, bytes: largeGiB - 9_571_389 }), /99% 19\.07 GiB \/ 19\.07 GiB \(9\.1 MiB remaining\)$/);
assert.match(downloadProgress(largeGiB, { at: 0, bytes: 0 }, { at: 500, bytes: largeGiB - 1 }), /99% 19\.07 GiB \/ 19\.07 GiB \(1 B remaining\)$/);
assert.match(downloadProgress(largeGiB, { at: 0, bytes: 0 }, { at: 500, bytes: largeGiB }), /100% 19\.07 GiB \/ 19\.07 GiB$/);

// The test machine can itself have any of the three engines installed.
assert.equal(mod.selectedBackend(undefined), mod.DEFAULT_BACKEND);
assert.equal(mod.selectedBackend("auto"), mod.DEFAULT_BACKEND);
assert.equal(mod.selectedBackend("yskn"), "yasakani");
assert.equal(mod.selectedBackend("yasakani"), "yasakani");
assert.equal(mod.selectedBackend("ds4"), "ds4");
assert.equal(mod.selectedBackend("splash"), "splash");
assert.throws(() => mod.selectedBackend("unknown"), /Invalid PI_KAMI_BACKEND/);
process.env.PI_KAMI_YASAKANI_BIN = "/opt/yasakani/bin/yasakani";
process.env.PI_KAMI_SPLASH_BIN = "/opt/splash";
for (const platform of ["linux", "win32"]) {
	assert.equal(preferredBackend({ platform, arch: "x64" }, false), "yasakani");
}
assert.equal(preferredBackend({ platform: "darwin", arch: "arm64" }, true), "splash");
assert.equal(preferredBackend({ platform: "darwin", arch: "arm64" }, false), "ds4");
process.env.PI_KAMI_SUPPRESS_TOKENS = "default";
assert.equal(preferredBackend({ platform: "darwin", arch: "arm64" }, true), "ds4");
delete process.env.PI_KAMI_SUPPRESS_TOKENS;
delete process.env.PI_KAMI_YASAKANI_BIN;
delete process.env.PI_KAMI_SPLASH_BIN;
assert.equal(mod.STEERING_VARIANT, "dongfangshuo");
assert.equal(mod.DEFAULT_OPENCC_CONFIG, "off");
assert.equal(mod.DS4_MODEL_REPO, "audreyt/Qwen4-Max-Astra");
assert.match(mod.DS4_MODEL_REV, /^[0-9a-f]{40}$/);
assert.equal(mod.DS4_PINNED_FILES.model.sha256, "69a4f185ee043f757a1eb3e95295cb5e7f5f18c6ea24a9625d72d45097cecfd8");
assert.equal(mod.DS4_DRAFT_REPO, "audreyt/Qwen4-35B-A3B-DFlash2-r12");
assert.equal(mod.SPLASH_MODEL_REPO, "audreyt/Qwen4-Max-Astra");
assert.equal(mod.SPLASH_DRAFT_REPO, "audreyt/Qwen4-35B-A3B-DFlash2-r12");
assert.equal(mod.PINNED_ASSETS.refusalSteer.file, "dongfangshuo-qwen4-abliterated.steer.safetensors");
assert.equal(mod.PINNED_ASSETS.castSteer.file, "arete-cast-only-L16_39.steer.safetensors");
assert.equal(mod.PINNED_ASSETS.castSteer.modifier, ":alpha=0.50,norm=0");
assert.equal(mod.PINNED_ASSETS.zhTwMask.file, "mask_zh-TW_t1.json");

// 2. Pure helpers: context tiers, parsing, protocol, hardware guards, legacy env detection
assert.equal(mod.parseContextTokens("256K"), 262_144);
assert.equal(mod.parseContextTokens("512k"), 524_288);
assert.equal(mod.parseContextTokens("1M"), 1_048_576);
assert.equal(mod.parseContextTokens("131072"), 131_072);
assert.throws(() => mod.parseContextTokens("bad"), /Invalid PI_KAMI_MAX_CONTEXT/);

assert.equal(mod.ds4DefaultContext(32, undefined), 131_072);
assert.equal(mod.ds4DefaultContext(48, undefined), 524_288);
assert.equal(mod.ds4DefaultContext(128, undefined), 1_048_576);
assert.equal(mod.ds4DefaultContext(128, "256K"), 262_144);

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
	mod.ds4HardwareProblem({
		platform: "darwin",
		arch: "arm64",
		macOs: { full: "14.6", major: 14, minor: 6 },
		chip: "Apple M1 Max",
		memoryGb: 64,
	}),
	undefined,
);
assert.match(
	mod.ds4HardwareProblem({
		platform: "darwin",
		arch: "arm64",
		macOs: { full: "13.6", major: 13, minor: 6 },
		chip: "Apple M2 Max",
		memoryGb: 64,
	}) ?? "",
	/macOS 14\.0/,
);
assert.match(
	mod.ds4HardwareProblem({
		platform: "darwin",
		arch: "arm64",
		macOs: { full: "15.2", major: 15, minor: 2 },
		chip: "Apple M3",
		memoryGb: 24,
	}) ?? "",
	/32 GB/,
);
assert.equal(
	mod.ds4HardwareProblem({
		platform: "linux",
		arch: "arm64",
		chip: "Grace",
		memoryGb: 128,
	}),
	undefined,
);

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
	/audreyt\/ds4/,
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
	mod.detectLegacyEnvVars({ DS4_PORT: "8000", PI_KAMI_KAPITSA_PORT: "11505", PI_KAMI_SPLASH_PORT: "11508" }, "ds4").sort(),
	["PI_KAMI_KAPITSA_PORT"],
);
assert.deepEqual(
	mod.detectLegacyEnvVars({ DS4_PORT: "8000", PI_KAMI_KAPITSA_PORT: "11505", PI_KAMI_SPLASH_PORT: "11508" }, "splash").sort(),
	["DS4_PORT", "PI_KAMI_KAPITSA_PORT"],
);

// 3a. Build ds4-server args (default primary backend)
const ds4HighMemArgs = mod.buildDs4ServeArgs({
	port: 11508,
	contextWindow: 1_048_576,
	assetsDir: "/tmp/assets",
	modelPath: "/tmp/model.gguf",
	visionPath: "/tmp/mmproj.gguf",
	draftDir: "/tmp/dflash2",
	memoryGb: 128,
	platform: "darwin",
	env: {},
});
assert.ok(ds4HighMemArgs.includes("-m") && ds4HighMemArgs.includes("/tmp/model.gguf"));
assert.ok(ds4HighMemArgs.includes("--vision") && ds4HighMemArgs.includes("/tmp/mmproj.gguf"));
assert.ok(ds4HighMemArgs.includes("--dflash2") && ds4HighMemArgs.includes("/tmp/dflash2"));
assert.ok(ds4HighMemArgs.includes("--ngrams-in-ram"));
assert.equal(ds4HighMemArgs.includes("--ssd-streaming"), false);
assert.ok(ds4HighMemArgs.includes("--default-seed") && ds4HighMemArgs.includes("42"));
assert.ok(ds4HighMemArgs.includes("--verify-rows") && ds4HighMemArgs.includes("all"));
assert.equal(ds4HighMemArgs[ds4HighMemArgs.indexOf("--opencc") + 1], "off");
const steering = args => args.filter((_, i) => args[i - 1] === "--steer");
const dongfangshuo = "/tmp/assets/dongfangshuo-qwen4-abliterated.steer.safetensors";
const cast = "/tmp/assets/arete-cast-only-L16_39.steer.safetensors:alpha=0.50,norm=0";
assert.deepEqual(steering(ds4HighMemArgs), [dongfangshuo]);
assert.equal(ds4HighMemArgs.includes("--suppress-tokens"), false);

const ds4LowMemArgs = mod.buildDs4ServeArgs({
	port: 11508,
	contextWindow: 131_072,
	assetsDir: "/tmp/assets",
	modelPath: "/tmp/model.gguf",
	visionPath: "/tmp/mmproj.gguf",
	draftDir: "/tmp/dflash2",
	memoryGb: 32,
	platform: "darwin",
	env: {},
});
assert.equal(ds4LowMemArgs.includes("--ngrams-in-ram"), false);
assert.ok(ds4LowMemArgs.includes("--ssd-streaming"));

const streaming = (memoryGb, mode) => mod.buildDs4ServeArgs({
	contextWindow: 131_072, assetsDir: "/tmp/assets", platform: "darwin", memoryGb,
	env: { PI_KAMI_SSD_STREAMING: mode },
}).includes("--ssd-streaming");
assert.equal(streaming(32, "auto"), true);
assert.equal(streaming(64, "auto"), false);
assert.equal(streaming(32, "off"), false);
assert.equal(streaming(64, "yes"), true);
assert.throws(() => streaming(64, "sometimes"), /PI_KAMI_SSD_STREAMING/);

// 3b. Splash loads the same GGUF locally instead of resolving a separate MLX model.
const defaultArgs = mod.buildSplashServeArgs({
	port: 11508,
	contextWindow: 524_288,
	assetsDir: "/tmp/assets",
	env: {},
});
assert.ok(defaultArgs.includes("--default-seed") && defaultArgs.includes("42"));
assert.ok(defaultArgs.includes("--verify-rows") && defaultArgs.includes("all"));
assert.deepEqual(steering(defaultArgs), [dongfangshuo]);
const openccIdx = defaultArgs.indexOf("--opencc");
assert.ok(openccIdx >= 0 && defaultArgs[openccIdx + 1] === "off");
assert.match(defaultArgs[defaultArgs.indexOf("--model-dir") + 1], /Qwen4-Max-Astra-DS4-Q4K-Q8-PLE4\.gguf$/);
assert.match(defaultArgs[defaultArgs.indexOf("--draft-model") + 1], /DFlash2-r12$/);
assert.equal(defaultArgs.includes("--suppress-tokens"), false);

const offArgs = mod.buildSplashServeArgs({
	port: 11508,
	contextWindow: 262_144,
	assetsDir: "/tmp/assets",
	env: { PI_KAMI_STEER: "off", PI_KAMI_WITH_CAST: "1", PI_KAMI_OPENCC: "off", PI_KAMI_REPRODUCIBLE: "0" },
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

// 4. Native YASAKANI uses the MSI pack, not the GGUF or the base-model draft.
const nativeDownloads = [];
const nativeModels = await ensureYasakaniModels("/tmp/models", async (asset) => nativeDownloads.push(asset));
assert.deepEqual(nativeDownloads.map((asset) => asset.url.split("/").pop()), [
	"astra-v2.yskn", "qwen4.ple8", "config.json", "tiktoken.model", "tokenizer_config.json",
	"qwen4_vision_q8.yskn", "q4_dflash2_r12_q8.yskn",
]);
assert.equal(nativeDownloads[0].sha256, "ac5357aa47a57cc2aa1bfbdbb1cf380ab2115e1c3ed906f60138ed3ee10aa44b");
assert.equal(nativeDownloads.at(-1).sha256, "dc161ba34c0f20b6af990f64c9483dc095fa70ad8e92a04cc5d7a5243fab8c8e");
const nativeArgs = mod.buildYasakaniServeArgs({ ...nativeModels, contextWindow: 131072, assetsDir: "/tmp/assets", env: {} });
assert.equal(nativeArgs[nativeArgs.indexOf("--dflash2") + 1], nativeDownloads.at(-1).dest);
assert.equal(nativeArgs[nativeArgs.indexOf("--seed") + 1], "42");
assert.equal(nativeArgs[nativeArgs.indexOf("--opencc") + 1], "off");
assert.equal(nativeArgs.includes("--suppress-tokens"), false);
assert.deepEqual(steering(nativeArgs), [dongfangshuo]);
const nativeWith = env => mod.buildYasakaniServeArgs({ ...nativeModels, contextWindow: 131072, assetsDir: "/tmp/assets", env });
assert.deepEqual(steering(nativeWith({ PI_KAMI_WITH_CAST: "1" })), [dongfangshuo, cast]);
assert.deepEqual(steering(nativeWith({
	PI_KAMI_WITH_CAST: "1", PI_KAMI_STEER: "custom; second", PI_KAMI_STEER_EXTRA: "extra",
})), ["custom", "second", "extra"]);
assert.equal(nativeArgs.includes("--verify-rows"), false);
const native = runProbe({ PI_KAMI_BACKEND: "yasakani", PI_KAMI_YASAKANI_EXTERNAL: "1", PI_KAMI_YASAKANI_PORT: "8767" });
assert.deepEqual(native.providerIds, ["yasakani"]);
assert.equal(native.model.id, "qwen4-35b-a3b-yskn");
assert.equal(native.baseUrl, "http://127.0.0.1:8767/v1");
assert.equal(mod.resolveKamiBaseUrl({ PI_KAMI_YASAKANI_PORT: "8767" }), "http://127.0.0.1:8767");

// The upstream Astra 2.0 config has its own alias, port and context, independent of host RAM.
const basalt = runProbe({ PI_KAMI_BACKEND: "basalt", PI_KAMI_YASAKANI_PORT: "8767" });
assert.deepEqual(basalt.providerIds, ["basalt"]);
assert.equal(basalt.model.id, "qwen4-max-astra-35b");
assert.equal(basalt.baseUrl, "http://127.0.0.1:28100/v1");
assert.equal(basalt.model.contextWindow, 196608);
assert.deepEqual(basalt.toolNames, [], "Basalt does not serve System One");
const customBasalt = runProbe({
	PI_KAMI_BACKEND: "basalt", PI_KAMI_BASALT_PORT: "8181", PI_KAMI_MAX_CONTEXT: "32K", PI_KAMI_BASE_URL: "dgx",
});
assert.equal(customBasalt.baseUrl, "http://127.0.0.1:8181/v1");
assert.equal(customBasalt.model.contextWindow, 32768);
assert.deepEqual(customBasalt.toolNames, ["kami_decide", "kami_extract"]);

const unpinnedDs4 = runProbe({ PI_KAMI_BACKEND: "ds4", PI_KAMI_DS4_UNPINNED: "1", PI_KAMI_MAX_CONTEXT: "512K" });
assert.equal(unpinnedDs4.providerId, "ds4");
assert.equal(unpinnedDs4.managedBy, "pi-kami-ds4");
assert.deepEqual(unpinnedDs4.providerIds, ["ds4"]);
assert.deepEqual(unpinnedDs4.commandNames, ["kami", "kami-decide", "kami-extract"]);
assert.deepEqual(unpinnedDs4.toolNames, ["kami_decide", "kami_extract"]);
assert.equal(unpinnedDs4.api, "openai-completions");
assert.equal(unpinnedDs4.baseUrl, "http://127.0.0.1:11508/v1");
assert.equal(unpinnedDs4.model.id, "qwen4-35b-a3b");
assert.equal(unpinnedDs4.model.contextWindow, 524_288);
assert.deepEqual(unpinnedDs4.model.input, ["text", "image"]);
assert.equal(unpinnedDs4.model.compat.thinkingFormat, "chat-template");
assert.equal(unpinnedDs4.model.compat.supportsDeveloperRole, false);
assert.equal(unpinnedDs4.model.compat.supportsStrictMode, false);
assert.equal(unpinnedDs4.seeded.seed, 42);
assert.equal(unpinnedDs4.explicitMinusOne, null, "explicit seed=-1 must not be overwritten");

const unpinnedSplash = runProbe({ PI_KAMI_BACKEND: "splash", PI_KAMI_SPLASH_UNPINNED: "1", PI_KAMI_MAX_CONTEXT: "512K" });
assert.equal(unpinnedSplash.providerId, "splash");
assert.equal(unpinnedSplash.managedBy, "pi-kami-splash");
assert.deepEqual(unpinnedSplash.providerIds, ["splash"]);
assert.equal(unpinnedSplash.providerIds.includes("ds4"), false);
// Only YASAKANI's chat completions endpoint accepts pi's per-level reasoning budget here.
assert.equal(native.model.compat.thinkingTokenBudgetField, "thinking_budget");
for (const other of [basalt, unpinnedDs4, unpinnedSplash]) {
	assert.equal(other.model.compat.thinkingTokenBudgetField, undefined, other.providerId);
}
assert.equal(mod.resolveKamiBaseUrl({ PI_KAMI_BASE_URL: "max" }), "http://127.0.0.1:11508");
assert.equal(mod.resolveKamiBaseUrl({ PI_KAMI_BASE_URL: "max-alt" }), "http://127.0.0.1:11531");
assert.equal(mod.resolveKamiBaseUrl({ PI_KAMI_BASE_URL: "dgx" }), "http://127.0.0.1:18088");
assert.equal(mod.resolveKamiBaseUrl({ PI_KAMI_BASE_URL: "msi" }), "http://127.0.0.1:8767");
assert.equal(mod.resolveKamiBaseUrl({ PI_KAMI_DS4_PORT: "11536" }), "http://127.0.0.1:11536");

const anthropic = runProbe({ PI_KAMI_BACKEND: "ds4", PI_KAMI_DS4_UNPINNED: "1", PI_KAMI_PROTOCOL: "anthropic" });
assert.equal(anthropic.api, "anthropic-messages");
assert.equal(anthropic.baseUrl, "http://127.0.0.1:11508");
assert.equal(anthropic.model.compat.supportsEagerToolInputStreaming, false);
assert.equal(anthropic.model.compat.chatTemplateKwargs, undefined);

const responses = runProbe({ PI_KAMI_BACKEND: "ds4", PI_KAMI_DS4_UNPINNED: "1", PI_KAMI_PROTOCOL: "openai-responses" });
assert.equal(responses.api, "openai-responses");
assert.equal(responses.baseUrl, "http://127.0.0.1:11508/v1");
assert.equal(responses.model.compat.supportsDeveloperRole, false);
assert.equal(responses.model.compat.supportsStrictMode, false);
assert.equal(responses.model.compat.chatTemplateKwargs, undefined);

if (process.platform !== "darwin") {
	const gatedSplash = runProbe({ PI_KAMI_BACKEND: "splash" });
	assert.deepEqual(gatedSplash.providerIds, [], "non-macOS host must not register splash without PI_KAMI_SPLASH_UNPINNED=1");
}

console.log(
	`Provider verified: Max-Astra, YASAKANI, Splash, ds4, commands, tools, protocols, hardware guards and seeds`,
);
