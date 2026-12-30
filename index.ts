// not Bend: pi extension host integration, pinned-binary download/launch, node:fs/child_process/fetch runtime shell and CLI argument builders; external-mode isolation, unpinned fallback, payload seed sanitization, process-start identity, port-listener ownership, canonical model-ID matching, lease validation, watchdog invocation matching and ready-timeout policy live in policy/kernel.bend.
import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { execSync, spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, constants, createReadStream, openSync } from "node:fs";
import {
	access,
	appendFile,
	mkdir,
	open as openFile,
	readdir,
	readFile,
	readlink,
	rename,
	rm,
	stat,
	unlink,
	writeFile,
} from "node:fs/promises";
import { cpus, homedir, totalmem } from "node:os";
import { dirname, join, resolve } from "node:path";
import { realpath } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import {
	parseBackend,
	preferredBackend,
	SPLASH_TARBALL_NAME,
	SPLASH_TARBALL_SHA256,
	SPLASH_TARBALL_URL,
	SPLASH_UNPACK_DIR,
	SPLASH_VERSION,
	splashOnPath,
	yasakaniCommand,
	yasakaniHostExpertLayers,
	type KamiBackend,
} from "./backend.ts";
import { ensureYasakaniModels, YASAKANI_ID } from "./yasakani.ts";
import { formatBytes, watchDownload } from "./progress.ts";
import policyKernel, {
	type Backend as PolicyBackend,
	type ListenerProbe,
	type LsofExit,
	type LsofStderr,
	type LsofStdout,
	type ModelIdMatch,
	type SeedKind,
	type TimeoutKind,
	type TriFlag,
} from "./policy/kernel.mjs";
import {
	CLAIRIC_PARAMETERS,
	KAMI_DECIDE_COMMAND_NAME,
	KAMI_DECIDE_PARAMETERS,
	KAMI_DECIDE_TOOL_NAME,
	KAMI_ENDPOINT_PRESETS,
	KAMI_EXTRACT_COMMAND_NAME,
	KAMI_EXTRACT_PARAMETERS,
	KAMI_EXTRACT_TOOL_NAME,
	SNAP_PARAMETERS,
	hasExplicitKamiBaseUrl,
	isUnsupportedSystemOneResponse,
	localProviderPort,
	normalizeKamiBaseUrl,
	probeKamiDecide,
	probeKamiExtract,
	registerSystemOne,
	resolveClairicEndpoint,
	resolveKamiBaseUrl,
	resolveSystemOneEndpoint,
	runKamiDecide,
	runKamiExtract,
} from "./systemone.ts";

export {
	CLAIRIC_PARAMETERS,
	KAMI_DECIDE_COMMAND_NAME,
	KAMI_DECIDE_PARAMETERS,
	KAMI_DECIDE_TOOL_NAME,
	KAMI_ENDPOINT_PRESETS,
	KAMI_EXTRACT_COMMAND_NAME,
	KAMI_EXTRACT_PARAMETERS,
	KAMI_EXTRACT_TOOL_NAME,
	SNAP_PARAMETERS,
	isUnsupportedSystemOneResponse,
	normalizeKamiBaseUrl,
	probeKamiDecide,
	probeKamiExtract,
	registerSystemOne,
	resolveClairicEndpoint,
	resolveKamiBaseUrl,
	resolveSystemOneEndpoint,
	runKamiDecide,
	runKamiExtract,
};

const EXTENSION_DIR = dirname(fileURLToPath(import.meta.url));

export type { KamiBackend };
const SPLASH_MIN_RAM_GB = 32;
const SPLASH_MIN_MACOS_MAJOR = 26;
const SPLASH_MIN_MACOS_MINOR = 4;
const SPLASH_MIN_APPLE_GEN = 3;
export const DEFAULT_BACKEND = preferredBackend(process, process.platform === "darwin" && !splashHardwareProblem());

export function selectedBackend(rawValue: string | undefined = process.env.PI_KAMI_BACKEND): KamiBackend {
	return parseBackend(rawValue, DEFAULT_BACKEND);
}

export const BACKEND: KamiBackend = selectedBackend();
export const PROVIDER_ID = BACKEND;
export const MODEL_ID = {
	yasakani: YASAKANI_ID, splash: "qwen4-35b-a3b", ds4: "qwen4-35b-a3b", basalt: "qwen4-max-astra-35b",
}[BACKEND];
export const MANAGED_BY = `pi-kami-${BACKEND}`;
const backendLabel = { ds4: "ds4", splash: "Splash", yasakani: "YASAKANI", basalt: "Basalt" }[BACKEND];
export const STEERING_VARIANT = "dongfangshuo" as const;

const KAMI_DIR = join(homedir(), ".pi", "kami");
const KAMI_LOCK_DIR = join(KAMI_DIR, "lock");
const DS4_DIR = join(KAMI_DIR, "ds4");
const SERVER_DIR = join(KAMI_DIR, BACKEND);
const RUNTIME_DIR = join(SERVER_DIR, "runtime");
const MODELS_DIR = join(BACKEND === "yasakani" ? SERVER_DIR : DS4_DIR, "models");
const ASSETS_DIR = join(SERVER_DIR, "assets");
const CLIENT_DIR = join(SERVER_DIR, "clients");
const STATE_FILE = join(SERVER_DIR, "server.json");
const LOG_FILE = join(SERVER_DIR, "server.log");
const LEASE_FILE = join(CLIENT_DIR, `${process.pid}.json`);

export const DS4_FORK_REPO = process.env.PI_KAMI_DS4_REPO?.trim() || "https://github.com/audreyt/ds4.git";
export const DS4_FORK_REF = process.env.PI_KAMI_DS4_REF?.trim() || "main";
const ASTRA_REPO = "audreyt/Qwen4-Max-Astra";
const ASTRA_REV = "75a074248ad1d5c1d401b0527c7de0d2b3af4839";
export const DS4_MODEL_REPO = process.env.PI_KAMI_DS4_MODEL_REPO?.trim() || ASTRA_REPO;
export const DS4_MODEL_REV = process.env.PI_KAMI_DS4_MODEL_REV?.trim() || ASTRA_REV;
export const DS4_DRAFT_REPO = "audreyt/Qwen4-35B-A3B-DFlash2-r12";
export const DS4_DRAFT_REV = "0ac0b4691b8749192ba3031ec9d0212865ae25c1";
const DRAFT_DIR_NAME = "Qwen4-35B-A3B-DFlash2-r12";

export const DS4_PINNED_FILES = {
	model: {
		file: "Qwen4-Max-Astra-DS4-Q4K-Q8-PLE4.gguf",
		size: 33_249_570_816,
		sha256: process.env.PI_KAMI_DS4_MODEL_SHA256?.trim() || "69a4f185ee043f757a1eb3e95295cb5e7f5f18c6ea24a9625d72d45097cecfd8",
		label: "Qwen4-Max-Astra Q4_K+Q8_0+PLE4 GGUF (30.97 GiB)",
	},
	vision: {
		file: "mmproj-BF16.gguf",
		size: 902_822_144,
		sha256: "db3ccef727493272bd338ca87a3e186caaf5fe442118de1c561f7e07ac15a70e",
		label: "Qwen4 BF16 vision mmproj (861 MiB)",
	},
	draftConfig: {
		file: "config.json",
		size: 2_072,
		sha256: "62812584d0cb5a1824a8141d7996cd546a97df952fe785a8e6e0c07e96a0801f",
		label: "DFlash2 R12 config.json",
	},
	draftWeights: {
		file: "model.safetensors",
		size: 790_326_328,
		sha256: "3c67d5be6236ff2dbd6c5f051849b708425d5c6965fe52a94f35353940136b76",
		label: "DFlash2 R12 weights (754 MiB)",
	},
} as const;

const SPLASH_RUNTIME_DIR = RUNTIME_DIR;
const SPLASH_ASSETS_DIR = ASSETS_DIR;
const SPLASH_CLIENT_DIR = CLIENT_DIR;
const SPLASH_STATE_FILE = STATE_FILE;
const SPLASH_LOG_FILE = LOG_FILE;
const SPLASH_LEASE_FILE = LEASE_FILE;

export const SPLASH_MODEL_REPO = DS4_MODEL_REPO;
export const SPLASH_MODEL_REV = DS4_MODEL_REV;
export const SPLASH_DRAFT_REPO = DS4_DRAFT_REPO;
export const SPLASH_DRAFT_REV = DS4_DRAFT_REV;

export const STEERING_REPO = process.env.PI_KAMI_STEERING_REPO?.trim() || ASTRA_REPO;
export const STEERING_REV = process.env.PI_KAMI_STEERING_REV?.trim() || (STEERING_REPO === ASTRA_REPO ? ASTRA_REV : "main");
export const DEFAULT_OPENCC_CONFIG = "off";

export const PINNED_ASSETS = {
	refusalSteer: {
		file: "dongfangshuo-qwen4-abliterated.steer.safetensors",
		size: 7_866_934,
		sha256: "23158675f443548bf6a4a57e3a78ec01d73b5c0f15381bc4ed5f38fbaf44d285",
		label: "Qwen4 refusal steering pack (7.87 MB)",
		modifier: "",
	},
	castSteer: {
		file: "arete-cast-only-L16_39.steer.safetensors",
		size: 1_312_591,
		sha256: "5761f859793806cf40515f76a9db3d54914f2ff5f75ad49f7fe1a8d0e015388b",
		label: "Arete CAST steer_v2 pack (1.31 MB)",
		modifier: ":alpha=0.50,norm=0",
	},
	zhTwMask: {
		file: "mask_zh-TW_t1.json",
		size: 256_255,
		sha256: "d25f30d31fcd32c3f67a2e79b52f9ed47c98f516ab93fd82fe868c96f4dc1051",
		label: "zh-TW output token mask (256 KB, opt-in)",
	},
} as const;

const SPLASH_HOST = "127.0.0.1";
const SPLASH_PORT = localProviderPort();
const BASE_URL = `http://${SPLASH_HOST}:${SPLASH_PORT}`;
const API_BASE_URL = `${BASE_URL}/v1`;
const HEALTH_URL = `${BASE_URL}/health`;
const READY_URL = `${BASE_URL}/ready`;

const DS4_MIN_RAM_GB = 32;
const DS4_MIN_MACOS_MAJOR = 14;

const DEFAULT_READY_TIMEOUT_MS = 10 * 60_000;

function toPolicyBackend(backend: KamiBackend): PolicyBackend {
	switch (backend) {
		case "ds4":
			return { $: "BkDs4" };
		case "splash":
			return { $: "BkSplash" };
		case "yasakani":
			return { $: "BkYasakani" };
		case "basalt":
			return { $: "BkBasalt" };
	}
}

function parseTriFlag(raw: string | undefined): TriFlag {
	const trimmed = raw?.trim();
	if (!trimmed) return { $: "TfUnset" };
	return /^(?:0|false|no|off)$/i.test(trimmed) ? { $: "TfOff" } : { $: "TfOn" };
}

export function resolveExternalMode(
	backend: KamiBackend = BACKEND,
	env: NodeJS.ProcessEnv = process.env,
): boolean {
	return policyKernel.allow_external(
		toPolicyBackend(backend),
		parseTriFlag(env.PI_KAMI_DS4_EXTERNAL),
		parseTriFlag(env.PI_KAMI_SPLASH_EXTERNAL),
		parseTriFlag(env.PI_KAMI_YASAKANI_EXTERNAL),
		parseTriFlag(env.PI_KAMI_EXTERNAL),
	);
}

export function resolveUnpinnedMode(
	backend: KamiBackend = BACKEND,
	env: NodeJS.ProcessEnv = process.env,
): boolean {
	return policyKernel.allow_unpinned(
		toPolicyBackend(backend),
		parseTriFlag(env.PI_KAMI_DS4_UNPINNED),
		parseTriFlag(env.PI_KAMI_SPLASH_UNPINNED),
	);
}

export function parseReadyTimeoutMs(raw: string | undefined = process.env.PI_KAMI_READY_TIMEOUT_MS): number {
	const trimmed = raw?.trim();
	const parsed = trimmed ? Number(trimmed) : DEFAULT_READY_TIMEOUT_MS;
	let kind: TimeoutKind;
	if (!trimmed) {
		kind = { $: "TkEmpty" };
	} else if (/^\d+$/.test(trimmed) && Number.isSafeInteger(parsed) && parsed >= 1) {
		kind = { $: "TkPosSafeInt" };
	} else {
		kind = { $: "TkInvalid" };
	}
	const action = policyKernel.ready_timeout_action(kind);
	return action.$ === "TaUseParsed" ? parsed : DEFAULT_READY_TIMEOUT_MS;
}

const DS4_UNPINNED = resolveUnpinnedMode("ds4");
const SPLASH_UNPINNED = resolveUnpinnedMode("splash");
const SPLASH_ALLOW_EXTERNAL = resolveExternalMode(BACKEND);
const skipHardwareCheck = SPLASH_ALLOW_EXTERNAL || resolveUnpinnedMode(BACKEND);
const REPRODUCIBLE = envFlagEnabled(process.env.PI_KAMI_REPRODUCIBLE, true);
const REPRODUCIBLE_SEED = REPRODUCIBLE ? parseReproducibleSeed(process.env.PI_KAMI_REPRODUCIBLE_SEED) : 42;

const WATCHDOG_SCRIPT_NAME = process.platform === "win32" ? "kami-watchdog.ps1" : "kami-watchdog.sh";
const WATCHDOG_SCRIPT = process.env.PI_KAMI_WATCHDOG_SCRIPT
	? resolve(process.env.PI_KAMI_WATCHDOG_SCRIPT)
	: join(EXTENSION_DIR, WATCHDOG_SCRIPT_NAME);

const HEARTBEAT_MS = 10_000;
const LEASE_TTL_MS = 45_000;
const READY_TIMEOUT_MS = parseReadyTimeoutMs();
const HTTP_CHECK_TIMEOUT_MS = 2_000;
const SHUTDOWN_GRACE_MS = 30_000;
const LOG_TAIL_BYTES = 256 * 1024;
const LOG_MAX_LINES = 2_000;
const LOG_POLL_MS = 1_000;
const WATCHDOG_POLL_MS = 2_000;
const PROGRESS_NOTIFY_MS = 750;
const PROGRESS_MAX_CHARS = 160;

export type ProviderProtocol = "openai-completions" | "openai-responses" | "anthropic-messages";

export type HostInfo = {
	platform: NodeJS.Platform;
	arch: string;
	macOs?: { full: string; major: number; minor: number };
	chip: string;
	memoryGb: number;
};

type SplashServerState = {
	managedBy: string;
	pid: number;
	processStart: string;
	baseUrl: string;
	version: string;
	context: number;
	args: string[];
	startedAt: number;
	startedAtIso: string;
	stopping?: boolean;
};

type SplashLease = {
	managedBy: string;
	usesServer?: boolean;
	usesSplash?: boolean;
	pid: number;
	processStart: string;
	cwd: string;
	startedAt: number;
	updatedAt: number;
	updatedAtIso: string;
};

type SplashModelInfo = {
	id?: string;
	status?: { value: string };
	owned_by?: string;
	active?: boolean;
};

type SplashProbe = {
	ok: boolean;
	ready: boolean;
	modelId?: string;
	summary?: string;
};

type StatusCallback = (message: string | undefined) => void;
type RunLoggedOptions = { onStatus?: StatusCallback; progressPrefix?: string; env?: NodeJS.ProcessEnv };
type LogTui = { terminal: { rows: number }; requestRender: (force?: boolean) => void };
type LogTheme = { fg: (color: any, text: string) => string };
type Component = { render(width: number): string[]; handleInput?(data: string): void; invalidate(): void };

type PiAiApiProvider = {
	streamSimple: (model: any, context: any, options?: any) => any;
};

type PiAiCompatModule = {
	getApiProvider?: (api: string) => PiAiApiProvider | undefined;
	streamSimple?: (model: any, context: any, options?: any) => any;
};

let heartbeat: ReturnType<typeof setInterval> | undefined;
let startupPromise: Promise<void> | undefined;
let activeSetupChild: ChildProcess | undefined;
let leaseStartedAt = Date.now();
let ownProcessStart: string | undefined;
let leaseHeld = false;
let usingExternal = false;
let watchdogPid: number | undefined;
let runtimeDisposed = false;
let shuttingDown = false;
let writeSeq = 0;
let pendingStartupError: Error | undefined;
let piAiModulePromise: Promise<PiAiCompatModule> | undefined;

const sleep = (ms: number) => new Promise((resolvePromise) => setTimeout(resolvePromise, ms));

export function envFlagEnabled(value: string | undefined, defaultValue: boolean): boolean {
	if (value === undefined || value.trim() === "") return defaultValue;
	return !/^(?:0|false|no|off)$/i.test(value.trim());
}

export function selectedProtocol(rawValue: string | undefined = process.env.PI_KAMI_PROTOCOL): ProviderProtocol {
	const raw = rawValue?.trim().toLowerCase() || "openai";
	switch (raw) {
		case "openai":
		case "openai-completions":
		case "chat":
		case "chat-completions":
			return "openai-completions";
		case "responses":
		case "openai-responses":
			return "openai-responses";
		case "anthropic":
		case "anthropic-messages":
		case "messages":
			return "anthropic-messages";
		default:
			throw new Error(`Invalid PI_KAMI_PROTOCOL=${raw}; expected openai, openai-responses, or anthropic`);
	}
}

export function parseReproducibleSeed(value: string | undefined): number {
	const raw = value?.trim() || "42";
	if (!/^\d+$/.test(raw)) throw new Error(`PI_KAMI_REPRODUCIBLE_SEED must be a positive integer, got ${raw}`);
	const seed = Number(raw);
	if (!Number.isSafeInteger(seed) || seed < 1) {
		throw new Error(`PI_KAMI_REPRODUCIBLE_SEED must be a positive safe integer, got ${raw}`);
	}
	return seed;
}

export function parseContextTokens(raw: string | undefined): number | undefined {
	const text = raw?.trim();
	if (!text) return undefined;
	const match = /^(\d+)\s*([kKmM])?$/.exec(text);
	if (!match) {
		throw new Error(`Invalid PI_KAMI_MAX_CONTEXT=${text}; expected integer tokens or <N>K / <N>M (e.g. 262144, 256K, 1M)`);
	}
	const base = Number(match[1]);
	const unit = match[2]?.toLowerCase();
	const tokens = unit === "m" ? base * 1_048_576 : unit === "k" ? base * 1_024 : base;
	if (!Number.isSafeInteger(tokens) || tokens < 16_384 || tokens > 1_048_576) {
		throw new Error(`PI_KAMI_MAX_CONTEXT=${text} (${tokens}) must be between 16384 and 1048576`);
	}
	return tokens;
}

export function soldMemoryGb(): number {
	return Math.round(totalmem() / 2 ** 30);
}

export function splashDefaultContext(memoryGb: number = soldMemoryGb(), rawOverride: string | undefined = process.env.PI_KAMI_MAX_CONTEXT): number {
	const override = parseContextTokens(rawOverride);
	if (override !== undefined) return override;
	if (memoryGb >= 96) return 1_048_576;
	if (memoryGb >= 48) return 524_288;
	return 262_144;
}

export function ds4DefaultContext(memoryGb: number = soldMemoryGb(), rawOverride: string | undefined = process.env.PI_KAMI_MAX_CONTEXT): number {
	const override = parseContextTokens(rawOverride);
	if (override !== undefined) return override;
	if (memoryGb >= 96) return 1_048_576;
	if (memoryGb >= 48) return 524_288;
	return 131_072;
}

export function defaultContextForBackend(
	backend: KamiBackend = BACKEND,
	memoryGb: number = soldMemoryGb(),
	rawOverride: string | undefined = process.env.PI_KAMI_MAX_CONTEXT,
): number {
	if (backend === "basalt") return parseContextTokens(rawOverride) ?? 196_608;
	return backend === "splash" ? splashDefaultContext(memoryGb, rawOverride) : ds4DefaultContext(memoryGb, rawOverride);
}

export function advertisedMaxTokens(contextWindow: number): number {
	return Math.min(65_536, Math.floor(contextWindow * 0.25));
}

export function macChip(): string {
	if (process.platform !== "darwin") return "";
	try {
		return execSync("sysctl -n machdep.cpu.brand_string", {
			encoding: "utf8",
			stdio: ["ignore", "pipe", "ignore"],
		}).trim();
	} catch {
		return "";
	}
}

export function macOsVersion(): { full: string; major: number; minor: number } | undefined {
	if (process.platform !== "darwin") return undefined;
	try {
		const full = execSync("/usr/bin/sw_vers -productVersion", {
			encoding: "utf8",
			stdio: ["ignore", "pipe", "ignore"],
		}).trim();
		const parts = full.split(".");
		const major = Number.parseInt(parts[0] ?? "", 10);
		const minor = Number.parseInt(parts[1] ?? "0", 10) || 0;
		if (Number.isFinite(major)) return { full, major, minor };
	} catch {}
	return undefined;
}

export function appleSiliconGeneration(chip: string): number | undefined {
	const m = /\bApple\s+M(\d+)\b/i.exec(chip);
	if (!m) return undefined;
	const gen = Number.parseInt(m[1], 10);
	return Number.isFinite(gen) ? gen : undefined;
}

export function currentHostInfo(): HostInfo {
	return {
		platform: process.platform,
		arch: process.arch,
		macOs: macOsVersion(),
		chip: macChip(),
		memoryGb: soldMemoryGb(),
	};
}

export function ds4HardwareProblem(host: HostInfo = currentHostInfo()): string | undefined {
	if (host.platform === "darwin") {
		if (host.arch !== "arm64") {
			return "Managed pi-kami through audreyt/ds4 requires Apple Silicon (arm64, 32 GB+, macOS 14.0+).";
		}
		if (host.macOs && host.macOs.major < DS4_MIN_MACOS_MAJOR) {
			return `audreyt/ds4 requires macOS ${DS4_MIN_MACOS_MAJOR}.0 or later; this Mac runs macOS ${host.macOs.full}.`;
		}
		if (host.memoryGb < DS4_MIN_RAM_GB) {
			return `Qwen4-35B-A3B compact GGUF with DFlash2 and vision needs at least ${DS4_MIN_RAM_GB} GB of unified memory; this Mac has ${host.memoryGb} GB.`;
		}
		return undefined;
	}
	if (host.platform === "linux" && (host.arch === "x64" || host.arch === "arm64")) {
		return undefined;
	}
	return `Managed pi-kami through audreyt/ds4 supports Apple Silicon Macs (M1+, 32 GB+, macOS 14.0+) and Linux CUDA/ROCm hosts (detected ${host.platform}/${host.arch}).`;
}

export function splashHardwareProblem(host: HostInfo = currentHostInfo()): string | undefined {
	if (host.platform !== "darwin" || host.arch !== "arm64") {
		return "Managed pi-kami through Splash runs on Apple Silicon Macs (M3+, 32 GB+, macOS 26.4+). On Linux or Windows with a supported NVIDIA GPU, use YASAKANI.";
	}
	if (
		host.macOs &&
		(host.macOs.major < SPLASH_MIN_MACOS_MAJOR ||
			(host.macOs.major === SPLASH_MIN_MACOS_MAJOR && host.macOs.minor < SPLASH_MIN_MACOS_MINOR))
	) {
		return `Qwen4-35B-A3B through Splash requires macOS ${SPLASH_MIN_MACOS_MAJOR}.${SPLASH_MIN_MACOS_MINOR} (Tahoe) or later; this Mac runs macOS ${host.macOs.full}. Omit PI_KAMI_BACKEND=splash to use audreyt/ds4 (macOS 14.0+).`;
	}
	const gen = appleSiliconGeneration(host.chip);
	if (gen !== undefined && gen < SPLASH_MIN_APPLE_GEN) {
		return `Splash requires Apple M${SPLASH_MIN_APPLE_GEN} or newer silicon; detected ${host.chip}. Omit PI_KAMI_BACKEND=splash to use audreyt/ds4 (M1+ supported).`;
	}
	if (host.memoryGb < SPLASH_MIN_RAM_GB) {
		return `Qwen4-35B-A3B (4-bit) with DFlash2 and vision needs at least ${SPLASH_MIN_RAM_GB} GB of unified memory; this Mac has ${host.memoryGb} GB.`;
	}
	return undefined;
}

export function detectHardwareProblem(
	backend: KamiBackend = BACKEND,
	host: HostInfo = currentHostInfo(),
): string | undefined {
	if (backend === "basalt") return undefined; // Always connects to an existing server.
	if (backend === "yasakani") {
		if (process.env.PI_KAMI_YASAKANI_BIN?.trim() ||
			((host.platform === "linux" || host.platform === "win32") && (host.arch === "x64" || host.arch === "arm64"))) return undefined;
		return "Use a supported YASAKANI GPU on Linux or Windows, or connect with PI_KAMI_YASAKANI_EXTERNAL=1.";
	}
	return backend === "splash" ? splashHardwareProblem(host) : ds4HardwareProblem(host);
}

export function detectLegacyEnvVars(
	env: NodeJS.ProcessEnv = process.env,
	backend: KamiBackend = BACKEND,
): string[] {
	const legacy: string[] = [];
	for (const key of Object.keys(env)) {
		if (!env[key]) continue;
		if (key.startsWith("PI_KAMI_KAPITSA_") || (backend === "splash" && key.startsWith("DS4_"))) {
			legacy.push(key);
		}
	}
	return legacy.sort();
}

function isProviderPayload(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function classifyPayloadSeed(value: unknown): { kind: SeedKind; parsed?: number } {
	if (value === undefined) return { kind: { $: "SkMissing" } };
	if (typeof value === "number") {
		if (!Number.isSafeInteger(value)) return { kind: { $: "SkInvalid" } };
		if (value === -1) return { kind: { $: "SkOptOutNum" }, parsed: -1 };
		if (value >= 1) return { kind: { $: "SkPosSafeNum" }, parsed: value };
		return { kind: { $: "SkNonPositive" } };
	}
	if (typeof value === "string") {
		const trimmed = value.trim();
		if (!/^-?\d+(?:\.0+)?$/.test(trimmed)) return { kind: { $: "SkInvalid" } };
		const parsed = Number(trimmed);
		if (!Number.isSafeInteger(parsed)) return { kind: { $: "SkInvalid" } };
		if (parsed === -1) return { kind: { $: "SkOptOutStr" }, parsed: -1 };
		if (parsed >= 1) return { kind: { $: "SkPosSafeStr" }, parsed };
		return { kind: { $: "SkNonPositive" } };
	}
	return { kind: { $: "SkInvalid" } };
}

export function withReproducibleSeed(
	payload: unknown,
	reproducible: boolean = REPRODUCIBLE,
	defaultSeed: number = REPRODUCIBLE_SEED,
): unknown | undefined {
	const isObj = isProviderPayload(payload);
	const { kind, parsed } = isObj
		? classifyPayloadSeed(payload.seed)
		: { kind: { $: "SkMissing" } as SeedKind, parsed: undefined };
	// Respect explicit caller seed, including -1 (explicit non-deterministic opt-out).
	const action = policyKernel.payload_seed_action(reproducible, isObj, kind);
	if (action.$ === "SaLeave") return undefined;
	if (action.$ === "SaNormalize" && parsed !== undefined) {
		return { ...(payload as Record<string, unknown>), seed: parsed };
	}
	return { ...(payload as Record<string, unknown>), seed: defaultSeed };
}

function splitSemicolonSpecs(raw: string | undefined): string[] {
	return (raw ?? "")
		.split(";")
		.map((s) => s.trim())
		.filter(Boolean);
}

function managedSteering(env: NodeJS.ProcessEnv) {
	if (env.PI_KAMI_STEER?.trim()) return [];
	return env.PI_KAMI_WITH_CAST === "1"
		? [PINNED_ASSETS.refusalSteer, PINNED_ASSETS.castSteer]
		: [PINNED_ASSETS.refusalSteer];
}

function buildCommonModelPolicyArgs(options: {
	assetsDir: string;
	env: NodeJS.ProcessEnv;
	backend: KamiBackend;
}): string[] {
	const { env, assetsDir } = options;
	const verifyRows = env.PI_KAMI_VERIFY_ROWS?.trim() || "all";
	const reproducible = envFlagEnabled(env.PI_KAMI_REPRODUCIBLE, true);
	const defaultSeed = reproducible ? parseReproducibleSeed(env.PI_KAMI_REPRODUCIBLE_SEED) : undefined;

	const steerArgs = managedSteering(env).flatMap(asset => [
		"--steer", `${join(assetsDir, asset.file)}${asset.modifier}`,
	]);
	const rawSteer = env.PI_KAMI_STEER?.trim();
	if (rawSteer && !/^(?:0|false|no|off|none)$/i.test(rawSteer)) {
		for (const spec of splitSemicolonSpecs(rawSteer)) {
			steerArgs.push("--steer", spec);
		}
	}
	for (const extra of splitSemicolonSpecs(env.PI_KAMI_STEER_EXTRA)) {
		steerArgs.push("--steer", extra);
	}

	const openccArgs: string[] = [];
	const rawOpencc = env.PI_KAMI_OPENCC?.trim();
	if (rawOpencc === undefined || rawOpencc === "") {
		openccArgs.push("--opencc", DEFAULT_OPENCC_CONFIG);
	} else if (!/^(?:0|false|no|off|none)$/i.test(rawOpencc)) {
		openccArgs.push("--opencc", rawOpencc);
	}

	const suppressArgs: string[] = [];
	const rawSuppress = env.PI_KAMI_SUPPRESS_TOKENS?.trim();
	if (rawSuppress && !/^(?:0|false|no|off|none)$/i.test(rawSuppress)) {
		if (/^(?:1|true|yes|on|default)$/i.test(rawSuppress)) {
			suppressArgs.push("--suppress-tokens", join(assetsDir, PINNED_ASSETS.zhTwMask.file));
		} else {
			suppressArgs.push("--suppress-tokens", resolve(rawSuppress));
		}
	}

	return [
		...(defaultSeed !== undefined ? [options.backend === "yasakani" ? "--seed" : "--default-seed", String(defaultSeed)] : []),
		...(options.backend === "yasakani" ? [] : ["--verify-rows", verifyRows]),
		...steerArgs,
		...openccArgs,
		...suppressArgs,
	];
}

export function buildDs4ServeArgs(options: {
	port?: number;
	contextWindow: number;
	assetsDir: string;
	modelPath?: string;
	visionPath?: string;
	draftDir?: string;
	memoryGb?: number;
	platform?: NodeJS.Platform;
	env?: NodeJS.ProcessEnv;
}): string[] {
	const env = options.env ?? process.env;
	const port = options.port ?? SPLASH_PORT;
	const memoryGb = options.memoryGb ?? soldMemoryGb();
	const platform = options.platform ?? process.platform;
	const modelPath = options.modelPath ?? join(MODELS_DIR, DS4_PINNED_FILES.model.file);
	const visionPath = options.visionPath ?? join(MODELS_DIR, DS4_PINNED_FILES.vision.file);
	const draftDir = options.draftDir ?? join(MODELS_DIR, DRAFT_DIR_NAME);

	const defaultNgramsInRam = memoryGb >= 64;
	const ngramsInRam = envFlagEnabled(env.PI_KAMI_NGRAMS_IN_RAM, defaultNgramsInRam);
	const mode = env.PI_KAMI_SSD_STREAMING?.trim().toLowerCase() || "auto";
	if (!/^(auto|1|0|true|false|yes|no|on|off)$/.test(mode)) {
		throw new Error(`Invalid PI_KAMI_SSD_STREAMING=${mode}; expected auto, on or off`);
	}
	const ssdStreaming = mode === "auto" ? platform === "darwin" && memoryGb < 48 : envFlagEnabled(mode, false);
	const prefillChunk = env.PI_KAMI_PREFILL_CHUNK?.trim();

	return [
		"-m",
		modelPath,
		...(visionPath ? ["--vision", visionPath] : []),
		...(draftDir ? ["--dflash2", draftDir] : []),
		"--host",
		SPLASH_HOST,
		"--port",
		String(port),
		"-c",
		String(options.contextWindow),
		...(ngramsInRam ? ["--ngrams-in-ram"] : []),
		...(ssdStreaming ? ["--ssd-streaming"] : []),
		...(prefillChunk ? ["--prefill-chunk", prefillChunk] : []),
		...buildCommonModelPolicyArgs({ backend: "ds4", assetsDir: options.assetsDir, env }),
	];
}

export function buildSplashServeArgs(options: {
	port?: number;
	contextWindow: number;
	assetsDir: string;
	modelPath?: string;
	visionPath?: string;
	draftDir?: string;
	env?: NodeJS.ProcessEnv;
}): string[] {
	const env = options.env ?? process.env;
	const port = options.port ?? SPLASH_PORT;
	const maxMemory = env.PI_KAMI_MAX_MEMORY?.trim() || "";
	const loopAdapter = env.PI_KAMI_LOOP_ADAPTER?.trim() || "";

	return [
		"serve",
		"--host",
		SPLASH_HOST,
		"--port",
		String(port),
		"--model",
		SPLASH_MODEL_REPO,
		"--offline",
		"--model-dir",
		options.modelPath ?? join(MODELS_DIR, DS4_PINNED_FILES.model.file),
		"--mmproj",
		options.visionPath ?? join(MODELS_DIR, DS4_PINNED_FILES.vision.file),
		"--draft-model",
		options.draftDir ?? join(MODELS_DIR, DRAFT_DIR_NAME),
		"--served-model-name",
		"qwen4-35b-a3b",
		"--announce-served-name",
		"--max-context",
		String(options.contextWindow),
		...(maxMemory ? ["--max-memory", maxMemory] : []),
		...(loopAdapter ? ["--loop-adapter", loopAdapter] : []),
		...buildCommonModelPolicyArgs({ backend: "splash", assetsDir: options.assetsDir, env }),
	];
}

export function buildYasakaniServeArgs(options: {
	port?: number;
	contextWindow: number;
	assetsDir: string;
	modelDir: string;
	draftPath: string;
	env?: NodeJS.ProcessEnv;
}): string[] {
	const env = options.env ?? process.env;
	return [
		"serve", "--model-dir", options.modelDir,
		"--dflash2", options.draftPath,
		"--host", SPLASH_HOST, "--port", String(options.port ?? SPLASH_PORT),
		"--max-ctx", String(options.contextWindow),
		"--host-expert-layers", yasakaniHostExpertLayers(),
		...buildCommonModelPolicyArgs({ backend: "yasakani", assetsDir: options.assetsDir, env }),
	];
}

function describeError(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function isPidAlive(pid: unknown): pid is number {
	if (typeof pid !== "number" || !Number.isSafeInteger(pid) || pid <= 0) return false;
	try {
		process.kill(pid, 0);
		return true;
	} catch (error: any) {
		return error?.code === "EPERM";
	}
}

function isKey(data: string, key: "escape" | "up" | "down" | "home" | "end" | "pageUp" | "pageDown"): boolean {
	switch (key) {
		case "escape":
			return data === "\x1b";
		case "up":
			return data === "\x1b[A" || data === "\x1bOA";
		case "down":
			return data === "\x1b[B" || data === "\x1bOB";
		case "home":
			return data === "\x1b[H" || data === "\x1bOH" || data === "\x1b[1~";
		case "end":
			return data === "\x1b[F" || data === "\x1bOF" || data === "\x1b[4~";
		case "pageUp":
			return data === "\x1b[5~";
		case "pageDown":
			return data === "\x1b[6~";
	}
}

const ANSI_RE = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|\x1b\\)|_[^\x07]*(?:\x07|\x1b\\))/g;

function stripAnsi(value: string): string {
	return value.replace(ANSI_RE, "");
}

function truncateText(value: string, width: number, ellipsis = "", pad = false): string {
	if (width <= 0) return "";
	let text = stripAnsi(value);
	if (text.length > width) {
		const suffix = ellipsis.length < width ? ellipsis : "";
		text = text.slice(0, width - suffix.length) + suffix;
	}
	return pad ? text + " ".repeat(Math.max(0, width - text.length)) : text;
}

async function readJson<T>(file: string): Promise<T | undefined> {
	try {
		return JSON.parse(await readFile(file, "utf8")) as T;
	} catch {
		return undefined;
	}
}

async function writeJsonAtomic(file: string, data: unknown): Promise<void> {
	await mkdir(dirname(file), { recursive: true });
	const tmp = `${file}.${process.pid}.${Date.now()}.${++writeSeq}.tmp`;
	await writeFile(tmp, `${JSON.stringify(data, null, 2)}\n`, "utf8");
	await rename(tmp, file);
}

async function removeFile(file: string): Promise<void> {
	try {
		await unlink(file);
	} catch (error: any) {
		if (error?.code !== "ENOENT") throw error;
	}
}

async function appendLog(text: string): Promise<void> {
	await mkdir(SERVER_DIR, { recursive: true });
	await appendFile(SPLASH_LOG_FILE, text, "utf8");
}

type ExecCaptureResult = {
	spawned: boolean;
	code: number | null;
	timedOut: boolean;
	stdout: string;
	stderr: string;
};

async function execCaptureDetailed(
	command: string,
	args: string[],
	timeoutMs = 2_000,
	env?: NodeJS.ProcessEnv,
): Promise<ExecCaptureResult> {
	return new Promise((resolvePromise) => {
		let stdout = "";
		let stderr = "";
		let settled = false;
		let child: ChildProcess;

		const finish = (value: ExecCaptureResult) => {
			if (settled) return;
			settled = true;
			clearTimeout(timeout);
			resolvePromise(value);
		};

		const timeout = setTimeout(() => {
			try {
				child?.kill("SIGTERM");
			} catch {}
			finish({ spawned: true, code: null, timedOut: true, stdout, stderr });
		}, timeoutMs);
		timeout.unref?.();

		try {
			child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"], env });
		} catch {
			finish({ spawned: false, code: null, timedOut: false, stdout, stderr });
			return;
		}

		child.stdout?.setEncoding("utf8");
		child.stderr?.setEncoding("utf8");
		child.stdout?.on("data", (chunk) => (stdout += chunk));
		child.stderr?.on("data", (chunk) => (stderr += chunk));
		child.on("error", () => finish({ spawned: false, code: null, timedOut: false, stdout, stderr }));
		child.on("close", (code) => finish({ spawned: true, code, timedOut: false, stdout, stderr }));
	});
}

async function execCapture(
	command: string,
	args: string[],
	timeoutMs = 2_000,
	env?: NodeJS.ProcessEnv,
): Promise<string | undefined> {
	const res = await execCaptureDetailed(command, args, timeoutMs, env);
	if (!res.spawned || res.timedOut) return undefined;
	return res.code === 0 ? res.stdout : res.stdout || res.stderr || undefined;
}

async function processArgs(pid: number): Promise<string | undefined> {
	return (await execCapture("ps", ["-p", String(pid), "-o", "args="], 2_000))?.trim();
}

async function processStart(pid: number): Promise<string | undefined> {
	if (process.platform === "win32") {
		const stamp = (await execCapture("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
			`(Get-Process -Id ${pid} -ErrorAction Stop).StartTime.ToUniversalTime().Ticks`], 5000))?.trim();
		return stamp && /^\d+$/.test(stamp) ? stamp : undefined;
	}
	return (
		(await execCapture("ps", ["-p", String(pid), "-o", "lstart="], 2_000, { ...process.env, LC_ALL: "C" }))?.trim() ||
		undefined
	);
}

async function getOwnProcessStart(): Promise<string> {
	ownProcessStart ??= (await processStart(process.pid)) ?? "unknown";
	return ownProcessStart;
}

export type PortListenerProbe = {
	status: "ok" | "unknown";
	pids: number[];
	hasUnattributedListener: boolean;
	source: "powershell" | "lsof" | "ss" | "procfs" | "none";
};

function parsePidLines(stdout: string): { valid: boolean; pids: number[] } {
	const pids: number[] = [];
	const seen = new Set<number>();
	for (const raw of stdout.split(/\r?\n/)) {
		const trimmed = raw.trim();
		if (!trimmed) continue;
		if (!/^\d+$/.test(trimmed)) return { valid: false, pids: [] };
		const pid = Number(trimmed);
		if (Number.isSafeInteger(pid) && pid > 0 && !seen.has(pid) && isPidAlive(pid)) {
			seen.add(pid);
			pids.push(pid);
		}
	}
	return { valid: true, pids };
}

async function probePortListenersViaSs(port: number): Promise<PortListenerProbe | undefined> {
	const res = await execCaptureDetailed("ss", ["-Htlpn", `sport = :${port}`], 2_000);
	if (!res.spawned || res.timedOut || res.code !== 0) return undefined;
	const pids: number[] = [];
	const seen = new Set<number>();
	let hasUnattributedListener = false;
	for (const raw of res.stdout.split(/\r?\n/)) {
		const line = raw.trim();
		if (!line) continue;
		let lineHasPid = false;
		for (const m of line.matchAll(/\bpid=(\d+)\b/g)) {
			lineHasPid = true;
			const pid = Number(m[1]);
			if (Number.isSafeInteger(pid) && pid > 0 && !seen.has(pid) && isPidAlive(pid)) {
				seen.add(pid);
				pids.push(pid);
			}
		}
		if (!lineHasPid) hasUnattributedListener = true;
	}
	return { status: "ok", pids, hasUnattributedListener, source: "ss" };
}

async function probePortListenersViaProcfs(port: number, expectedPid?: number): Promise<PortListenerProbe | undefined> {
	const targetPortHex = port.toString(16).toUpperCase().padStart(4, "0");
	const listeningInodes = new Set<string>();
	let anyTableRead = false;
	for (const table of ["/proc/net/tcp", "/proc/net/tcp6"]) {
		const text = await readFile(table, "utf8").catch(() => undefined);
		if (text === undefined) continue;
		anyTableRead = true;
		const lines = text.split(/\r?\n/);
		for (let i = 1; i < lines.length; i++) {
			const cols = lines[i].trim().split(/\s+/);
			if (cols.length < 10 || cols[3]?.toUpperCase() !== "0A") continue;
			const localPortHex = cols[1]?.split(":").at(-1)?.toUpperCase();
			if (localPortHex === targetPortHex && /^\d+$/.test(cols[9]) && cols[9] !== "0") {
				listeningInodes.add(cols[9]);
			}
		}
	}
	if (!anyTableRead) return undefined;
	if (listeningInodes.size === 0) {
		return { status: "ok", pids: [], hasUnattributedListener: false, source: "procfs" };
	}

	const matchedPids = new Set<number>();
	const matchedInodes = new Set<string>();
	const scanPid = async (pid: number) => {
		const fds = await readdir(`/proc/${pid}/fd`).catch(() => undefined);
		if (!fds) return;
		for (const fd of fds) {
			const target = await readlink(`/proc/${pid}/fd/${fd}`).catch(() => undefined);
			const m = target?.match(/^socket:\[(\d+)\]$/);
			if (m && listeningInodes.has(m[1])) {
				matchedPids.add(pid);
				matchedInodes.add(m[1]);
			}
		}
	};

	if (expectedPid && Number.isSafeInteger(expectedPid) && expectedPid > 0) {
		await scanPid(expectedPid);
	}
	if (matchedInodes.size < listeningInodes.size) {
		const entries = await readdir("/proc").catch(() => [] as string[]);
		for (const entry of entries) {
			if (!/^\d+$/.test(entry)) continue;
			const pid = Number(entry);
			if (pid === expectedPid) continue;
			await scanPid(pid);
			if (matchedInodes.size >= listeningInodes.size) break;
		}
	}
	const pids = [...matchedPids].filter((pid) => isPidAlive(pid));
	return {
		status: "ok",
		pids,
		hasUnattributedListener: matchedInodes.size < listeningInodes.size,
		source: "procfs",
	};
}

export function classifyLsofStderr(stderr: string): LsofStderr {
	let seen = false;
	let inWarn = false;
	for (const line of stderr.split(/\r?\n/)) {
		if (!line.trim()) continue;
		seen = true;
		if (line.startsWith("lsof: WARNING:")) {
			inWarn = true;
			continue;
		}
		if (inWarn && /^[ \t]+/.test(line)) continue;
		return { $: "LsError" };
	}
	return seen ? { $: "LsWarningOnly" } : { $: "LsClean" };
}

export async function probePortListeners(port: number, expectedPid?: number): Promise<PortListenerProbe> {
	if (process.platform === "win32") {
		const res = await execCaptureDetailed(
			"powershell.exe",
			[
				"-NoProfile",
				"-NonInteractive",
				"-Command",
				`(Get-NetTCPConnection -State Listen -LocalPort ${port} -ErrorAction SilentlyContinue).OwningProcess`,
			],
			5_000,
		);
		if (!res.spawned || res.timedOut || res.code !== 0) {
			return { status: "unknown", pids: [], hasUnattributedListener: false, source: "none" };
		}
		const parsed = parsePidLines(res.stdout);
		if (!parsed.valid) {
			return { status: "unknown", pids: [], hasUnattributedListener: false, source: "none" };
		}
		return { status: "ok", pids: parsed.pids, hasUnattributedListener: false, source: "powershell" };
	}

	let lsofRes = await execCaptureDetailed("lsof", ["-w", "-nP", `-tiTCP:${port}`, "-sTCP:LISTEN"], 2_000);
	if (!lsofRes.spawned && process.platform === "darwin") {
		lsofRes = await execCaptureDetailed("/usr/sbin/lsof", ["-w", "-nP", `-tiTCP:${port}`, "-sTCP:LISTEN"], 2_000);
	}
	if (lsofRes.spawned && !lsofRes.timedOut) {
		const exitCls: LsofExit =
			lsofRes.code === 0 ? { $: "LeZero" } : lsofRes.code === 1 ? { $: "LeOne" } : { $: "LeOther" };
		const parsed = parsePidLines(lsofRes.stdout);
		const outCls: LsofStdout = !parsed.valid
			? { $: "LoInvalid" }
			: parsed.pids.length > 0
				? { $: "LoEntries" }
				: { $: "LoEmpty" };
		const errCls = classifyLsofStderr(lsofRes.stderr);
		const outcome = policyKernel.lsof_client_probe(exitCls, outCls, errCls);
		if (outcome.$ === "CpActive") {
			return { status: "ok", pids: parsed.pids, hasUnattributedListener: false, source: "lsof" };
		}
		if (outcome.$ === "CpNone") {
			return { status: "ok", pids: [], hasUnattributedListener: false, source: "lsof" };
		}
	}

	if (process.platform === "linux") {
		const ssProbe = await probePortListenersViaSs(port);
		if (ssProbe) return ssProbe;
		const procProbe = await probePortListenersViaProcfs(port, expectedPid);
		if (procProbe) return procProbe;
	}

	return { status: "unknown", pids: [], hasUnattributedListener: false, source: "none" };
}

export function classifyListenerProbe(probe: PortListenerProbe, expectedPid: number | undefined): ListenerProbe {
	if (probe.status !== "ok") return { $: "LpUnknown" };
	if (expectedPid !== undefined && probe.pids.includes(expectedPid)) return { $: "LpOwned" };
	if (probe.pids.length > 0 || probe.hasUnattributedListener) return { $: "LpForeign" };
	return { $: "LpEmpty" };
}

export function managedSessionHealthyDecision(options: {
	probeOk: boolean;
	stateOk: boolean;
	listenerProbe: PortListenerProbe;
	expectedPid: number | undefined;
}): boolean {
	const lp = classifyListenerProbe(options.listenerProbe, options.expectedPid);
	return policyKernel.managed_session_healthy(options.probeOk, options.stateOk, lp);
}

async function findListeningPidsOnPort(port: number): Promise<number[]> {
	return (await probePortListeners(port)).pids;
}

async function looksLikeSplashServer(pid: number): Promise<boolean> {
	const args = await processArgs(pid);
	return !!args && /(?:^|[/\s])(?:ds4-server|splash|launcher\.py|yasakani)(?:\s|$)/.test(args);
}

async function withKamiLock<T>(fn: () => Promise<T>): Promise<T> {
	await mkdir(KAMI_DIR, { recursive: true });
	const ownerFile = join(KAMI_LOCK_DIR, "pid");
	const startFile = join(KAMI_LOCK_DIR, "processStart");
	const deadline = Date.now() + READY_TIMEOUT_MS;
	for (;;) {
		if (runtimeDisposed || shuttingDown) throw new Error("pi-kami startup cancelled");
		try {
			await mkdir(KAMI_LOCK_DIR);
			break;
		} catch (error) {
			if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
		}
		const owner = Number((await readFile(ownerFile, "utf8").catch(() => "")).trim());
		// Older installs wrote only pid. Never expire a live owner's long download by age.
		let stale = !isPidAlive(owner);
		if (!owner) {
			const info = await stat(KAMI_LOCK_DIR).catch(() => undefined);
			if (!info) continue;
			stale = Date.now() - info.mtimeMs > 10_000;
		} else if (!stale) {
			const expected = await readFile(startFile, "utf8").catch(() => "");
			if (expected && expected !== "unknown") {
				const actual = await processStart(owner);
				stale = !!actual && expected !== actual;
			}
		}
		if (stale) {
			await rm(KAMI_LOCK_DIR, { recursive: true, force: true });
			continue;
		}
		if (Date.now() >= deadline) throw new Error(`Timed out waiting for pi-kami startup lock at ${KAMI_LOCK_DIR}`);
		await sleep(250);
	}
	try {
		await writeFile(ownerFile, String(process.pid), "utf8");
		await writeFile(startFile, await getOwnProcessStart(), "utf8");
		return await fn();
	} finally {
		await rm(KAMI_LOCK_DIR, { recursive: true, force: true });
	}
}

async function readLogTail(): Promise<string[]> {
	try {
		const info = await stat(SPLASH_LOG_FILE);
		if (!info.isFile()) return [`${SPLASH_LOG_FILE} exists but is not a file`];

		const bytes = Math.min(info.size, LOG_TAIL_BYTES);
		const buffer = Buffer.alloc(bytes);
		const file = await openFile(SPLASH_LOG_FILE, "r");
		try {
			await file.read(buffer, 0, bytes, info.size - bytes);
		} finally {
			await file.close();
		}

		let text = stripAnsi(buffer.toString("utf8")).replace(/\r\n/g, "\n").replace(/\r/g, "\n");
		if (info.size > bytes) {
			const firstNewline = text.indexOf("\n");
			if (firstNewline >= 0) text = text.slice(firstNewline + 1);
			text = `[showing last ${formatBytes(bytes)} of ${formatBytes(info.size)} from ${SPLASH_LOG_FILE}]\n${text}`;
		}

		const lines = text.split("\n");
		if (lines.at(-1) === "") lines.pop();
		return lines.slice(-LOG_MAX_LINES);
	} catch (error: any) {
		const label = backendLabel;
		if (error?.code === "ENOENT") return [`No ${label} server log yet: ${SPLASH_LOG_FILE}`];
		return [`Failed to read ${SPLASH_LOG_FILE}: ${describeError(error)}`];
	}
}

class KamiLogViewer implements Component {
	private lines: string[] = [];
	private scrollFromBottom = 0;
	private timer: ReturnType<typeof setInterval> | undefined;
	private version = 0;
	private cachedWidth = 0;
	private cachedRows = 0;
	private cachedVersion = -1;
	private cachedScroll = -1;
	private cachedLines: string[] = [];

	constructor(
		private tui: LogTui,
		private theme: LogTheme,
		private done: () => void,
	) {
		void this.refresh();
		this.timer = setInterval(() => void this.refresh(), LOG_POLL_MS);
		this.timer.unref?.();
	}

	private async refresh(): Promise<void> {
		const wasFollowing = this.scrollFromBottom === 0;
		this.lines = await readLogTail();
		this.version++;
		if (wasFollowing) this.scrollFromBottom = 0;
		this.invalidate();
		this.tui.requestRender();
	}

	private viewportHeight(): number {
		return Math.max(8, Math.min(40, this.tui.terminal.rows - 6));
	}

	private bodyHeight(): number {
		return Math.max(1, this.viewportHeight() - 4);
	}

	private clampScroll(): void {
		this.scrollFromBottom = Math.max(
			0,
			Math.min(this.scrollFromBottom, Math.max(0, this.lines.length - this.bodyHeight())),
		);
	}

	handleInput(data: string): void {
		const page = Math.max(1, this.bodyHeight() - 2);
		if (isKey(data, "escape") || data === "q") {
			this.done();
			return;
		}
		if (isKey(data, "up") || data === "k") this.scrollFromBottom++;
		else if (isKey(data, "down") || data === "j") this.scrollFromBottom--;
		else if (isKey(data, "home") || data === "g") this.scrollFromBottom = this.lines.length;
		else if (isKey(data, "end") || data === "G") this.scrollFromBottom = 0;
		else if (isKey(data, "pageUp") || data === "b") this.scrollFromBottom += page;
		else if (isKey(data, "pageDown") || data === "f") this.scrollFromBottom -= page;
		else return;

		this.clampScroll();
		this.invalidate();
		this.tui.requestRender();
	}

	private borderLine(left: string, fill: string, right: string, width: number, title?: string): string {
		const innerWidth = Math.max(0, width - 2);
		let inner = this.theme.fg("border", fill.repeat(innerWidth));
		if (title) {
			const rawTitle = truncateText(` ${title} `, innerWidth);
			const fillWidth = Math.max(0, innerWidth - rawTitle.length);
			inner = this.theme.fg("accent", rawTitle) + this.theme.fg("border", fill.repeat(fillWidth));
		}
		return this.theme.fg("border", left) + inner + this.theme.fg("border", right);
	}

	private row(text: string, width: number, color?: (value: string) => string): string {
		const innerWidth = Math.max(0, width - 4);
		const content = truncateText(text.replace(/\t/g, "   "), innerWidth, "", true);
		return this.theme.fg("border", "│") + " " + (color ? color(content) : content) + " " + this.theme.fg("border", "│");
	}

	render(width: number): string[] {
		const height = this.viewportHeight();
		if (
			this.cachedWidth === width &&
			this.cachedRows === height &&
			this.cachedVersion === this.version &&
			this.cachedScroll === this.scrollFromBottom
		) {
			return this.cachedLines;
		}

		this.clampScroll();
		const bodyHeight = this.bodyHeight();
		const start = Math.max(0, this.lines.length - bodyHeight - this.scrollFromBottom);
		const visible = this.lines.slice(start, start + bodyHeight);
		while (visible.length < bodyHeight) visible.unshift("");

		const state = this.scrollFromBottom === 0 ? "live" : `${this.scrollFromBottom} lines up`;
		const label = backendLabel;
		const title = `pi-kami ${label} log • ${state}`;
		const help = `↑↓ scroll • Pg page • g/G top/live • q/Esc close • ${SPLASH_LOG_FILE}`;
		const lines = [
			this.borderLine("╭", "─", "╮", width, title),
			...visible.map((line) => this.row(line, width)),
			this.row(help, width, (value) => this.theme.fg("dim", value)),
			this.borderLine("╰", "─", "╯", width),
		];

		this.cachedWidth = width;
		this.cachedRows = height;
		this.cachedVersion = this.version;
		this.cachedScroll = this.scrollFromBottom;
		this.cachedLines = lines;
		return this.cachedLines;
	}

	invalidate(): void {
		this.cachedWidth = 0;
	}

	dispose(): void {
		if (this.timer) {
			clearInterval(this.timer);
			this.timer = undefined;
		}
	}
}

function compactProgressLine(rawLine: string): string | undefined {
	let line = stripAnsi(rawLine)
		.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "")
		.replace(/\s+/g, " ")
		.trim();
	if (!line) return undefined;
	if (/^% Total\b/.test(line) || /^Dload\s+Upload\b/.test(line)) return undefined;
	if (line.length > PROGRESS_MAX_CHARS) line = `${line.slice(0, PROGRESS_MAX_CHARS - 1)}…`;
	return line;
}

async function runLogged(
	command: string,
	args: string[],
	cwd: string,
	label: string,
	options: RunLoggedOptions = {},
): Promise<void> {
	if (runtimeDisposed || shuttingDown) throw new Error(`${label} cancelled`);
	await mkdir(SERVER_DIR, { recursive: true });
	await appendLog(`\n[${new Date().toISOString()}] ${label}: ${command === "curl" ? command : [command, ...args].join(" ")}\n`);

	const { onStatus, progressPrefix, env } = options;
	let lastEmit = 0;
	let latest: string | undefined;

	await new Promise<void>((resolvePromise, reject) => {
		const child = spawn(command, args, {
			cwd,
			stdio: ["ignore", "pipe", "pipe"],
			env: env ?? process.env,
		});
		activeSetupChild = child;

		const handleChunk = (chunk: Buffer) => {
			const text = chunk.toString("utf8");
			void appendLog(text);
			if (onStatus && progressPrefix) {
				for (const line of text.split(/\r|\n/)) {
					const compact = compactProgressLine(line);
					if (compact) latest = compact;
				}
				const now = Date.now();
				if (latest && now - lastEmit >= PROGRESS_NOTIFY_MS) {
					lastEmit = now;
					onStatus(`${progressPrefix}: ${latest}`);
				}
			}
		};

		child.stdout?.on("data", handleChunk);
		child.stderr?.on("data", handleChunk);
		child.on("error", (err) => {
			if (activeSetupChild === child) activeSetupChild = undefined;
			reject(err);
		});
		child.on("close", (code, signal) => {
			if (activeSetupChild === child) activeSetupChild = undefined;
			if (code === 0) {
				resolvePromise();
			} else {
				reject(new Error(`${label} failed (${signal ? `signal ${signal}` : `exit ${code}`}); see ${SPLASH_LOG_FILE}`));
			}
		});
	});
}

function killActiveSetupChild(): void {
	if (!activeSetupChild?.pid) return;
	try {
		activeSetupChild.kill("SIGTERM");
	} catch {}
	activeSetupChild = undefined;
}

async function sha256OfFile(filePath: string): Promise<string> {
	const hash = createHash("sha256");
	await new Promise<void>((resolvePromise, reject) => {
		const stream = createReadStream(filePath);
		stream.on("data", (chunk) => hash.update(chunk));
		stream.on("error", reject);
		stream.on("end", () => resolvePromise());
	});
	return hash.digest("hex");
}

function hfResolveUrl(repo: string, rev: string, filename: string): string {
	return `https://huggingface.co/${repo}/resolve/${rev}/${filename}`;
}

async function downloadPinnedFile(options: {
	url: string;
	dest: string;
	size: number;
	sha256: string;
	label: string;
	cwd: string;
	onStatus?: StatusCallback;
}): Promise<void> {
	const { url, dest, size, sha256, label, cwd, onStatus } = options;
	const existing = await stat(dest).catch(() => undefined);
	if (existing && existing.size === size) {
		const stampFile = `${dest}.sha256`;
		const stamped = await readJson<{ size?: number; mtimeMs?: number; sha256?: string }>(stampFile);
		if (stamped?.size === existing.size && stamped.mtimeMs === existing.mtimeMs && stamped.sha256 === sha256) {
			return;
		}
		if ((await sha256OfFile(dest)) === sha256) {
			await writeJsonAtomic(stampFile, { size: existing.size, mtimeMs: existing.mtimeMs, sha256 });
			return;
		}
	}

	await mkdir(dirname(dest), { recursive: true });
	const part = `${dest}.part`;
	const partStat = await stat(part).catch(() => undefined);
	if (partStat && partStat.size > size) await removeFile(part);

	const curlArgs = [
		"-fL",
		"--retry",
		"3",
		"-C",
		"-",
		...(process.env.HF_TOKEN ? ["-H", `Authorization: Bearer ${process.env.HF_TOKEN}`] : []),
		"-o",
		part,
		url,
	];
	const stopProgress = onStatus && watchDownload({ part, size, label, onStatus });
	try {
		await runLogged("curl", curlArgs, cwd, `download ${label}`);
	} finally {
		stopProgress?.();
	}

	const downloadedStat = await stat(part).catch(() => undefined);
	if (!downloadedStat || downloadedStat.size !== size) {
		await removeFile(part);
		throw new Error(`${label} size mismatch: expected ${size} B, got ${downloadedStat?.size ?? 0} B`);
	}
	onStatus?.(`verifying ${label}`);
	const digest = await sha256OfFile(part);
	if (digest !== sha256) {
		await removeFile(part);
		throw new Error(`${label} SHA-256 mismatch: expected ${sha256}, got ${digest}`);
	}
	await rename(part, dest);
	const finalStat = await stat(dest);
	await writeJsonAtomic(`${dest}.sha256`, { size: finalStat.size, mtimeMs: finalStat.mtimeMs, sha256 });
}

type ServerCommand = { command: string; prefixArgs: string[]; cwd?: string; envExtra?: NodeJS.ProcessEnv; version: string };

async function resolveMetalAwareCwd(binPath: string): Promise<string> {
	const real = await realpath(binPath).catch(() => resolve(binPath));
	const binDir = dirname(real);
	const hasMetal = await access(join(binDir, "metal", "qwen4.metal"), constants.F_OK).then(() => true, () => false);
	return hasMetal ? binDir : SERVER_DIR;
}

async function detectLinuxDs4MakeTarget(): Promise<string[]> {
	const hipcc = await access("/opt/rocm/bin/hipcc", constants.X_OK).then(() => true, () => false);
	if (hipcc) return ["strix-halo"];
	const smRaw = await execCapture("nvidia-smi", ["--query-gpu=compute_cap", "--format=csv,noheader"], 2_000);
	const first = (smRaw ?? "").split(/\r?\n/)[0]?.trim().replace(".", "");
	if (first && /^\d{2,3}$/.test(first)) {
		const arch = first === "120" ? "sm_120a" : first === "121" ? "sm_121a" : `sm_${first}`;
		return ["cuda", `CUDA_ARCH=${arch}`];
	}
	return ["cuda-generic"];
}

async function resolveDs4Command(onStatus?: StatusCallback): Promise<ServerCommand> {
	const explicitBin = process.env.PI_KAMI_DS4_BIN?.trim() || process.env.PI_KAMI_SPLASH_BIN?.trim();
	if (explicitBin) {
		const resolved = resolve(explicitBin);
		await access(resolved, constants.X_OK);
		return {
			command: resolved,
			prefixArgs: [],
			cwd: await resolveMetalAwareCwd(resolved),
			version: `ds4:${DS4_FORK_REF}`,
		};
	}

	if (DS4_UNPINNED) {
		const onPath = (await execCapture("which", ["ds4-server"], 2_000))?.trim();
		if (onPath) {
			return {
				command: onPath,
				prefixArgs: [],
				cwd: await resolveMetalAwareCwd(onPath),
				version: `ds4:unpinned`,
			};
		}
	}

	const srcDir = join(RUNTIME_DIR, "src");
	const builtBin = join(srcDir, "ds4-server");
	if (await access(builtBin, constants.X_OK).then(() => true, () => false)) {
		return {
			command: builtBin,
			prefixArgs: [],
			cwd: srcDir,
			version: `ds4:${DS4_FORK_REF}`,
		};
	}

	await mkdir(RUNTIME_DIR, { recursive: true });
	const hasRepo = await access(join(srcDir, ".git"), constants.F_OK).then(() => true, () => false);
	if (!hasRepo) {
		await rm(srcDir, { recursive: true, force: true });
		onStatus?.(`cloning audreyt/ds4 (${DS4_FORK_REF})`);
		await runLogged("git", ["clone", "--depth", "1", "--branch", DS4_FORK_REF, DS4_FORK_REPO, srcDir], RUNTIME_DIR, "clone audreyt/ds4", {
			onStatus,
			progressPrefix: "cloning audreyt/ds4",
		});
	}

	const jobs = String(Math.max(1, Math.min(cpus().length || 4, 16)));
	const buildArgs = process.platform === "darwin" ? [`-j${jobs}`, "ds4-server"] : [`-j${jobs}`, ...(await detectLinuxDs4MakeTarget())];
	onStatus?.(`building ds4-server (${buildArgs.join(" ")})`);
	await runLogged("make", buildArgs, srcDir, "build ds4-server", {
		onStatus,
		progressPrefix: "building ds4-server",
	});
	await access(builtBin, constants.X_OK);
	return {
		command: builtBin,
		prefixArgs: [],
		cwd: srcDir,
		version: `ds4:${DS4_FORK_REF}`,
	};
}

async function resolveSplashCommand(onStatus?: StatusCallback): Promise<ServerCommand> {
	const explicitBin = process.env.PI_KAMI_SPLASH_BIN?.trim();
	if (explicitBin) {
		const resolved = resolve(explicitBin);
		await access(resolved, constants.X_OK);
		return { command: resolved, prefixArgs: [], version: SPLASH_VERSION };
	}

	const packagedPython = join(SPLASH_UNPACK_DIR, "python", "bin", "python3");
	const packagedLauncher = join(SPLASH_UNPACK_DIR, "install", "launcher.py");
	const packagedBin = join(SPLASH_UNPACK_DIR, "bin", "splash");

	const hasPackagedLauncher =
		(await access(packagedPython, constants.X_OK).then(() => true, () => false)) &&
		(await access(packagedLauncher, constants.F_OK).then(() => true, () => false));
	if (hasPackagedLauncher) {
		return {
			command: packagedPython,
			prefixArgs: ["-s", "-u", packagedLauncher],
			envExtra: { PYTHONDONTWRITEBYTECODE: "1" },
			version: SPLASH_VERSION,
		};
	}
	if (await access(packagedBin, constants.X_OK).then(() => true, () => false)) {
		return { command: packagedBin, prefixArgs: [], version: SPLASH_VERSION };
	}

	if (splashOnPath()) return { command: "splash", prefixArgs: [], version: SPLASH_VERSION };
	if (!SPLASH_TARBALL_SHA256) throw new Error("Set PI_KAMI_SPLASH_BIN to a Qwen4 GGUF + CAST capable Splash launcher, or select PI_KAMI_BACKEND=ds4.");

	await mkdir(SPLASH_RUNTIME_DIR, { recursive: true });
	const tarball = join(SPLASH_RUNTIME_DIR, `${SPLASH_TARBALL_NAME}.partial`);
	onStatus?.(`downloading Splash ${SPLASH_VERSION}`);
	await runLogged("curl", ["-fsSL", "--retry", "3", "-o", tarball, SPLASH_TARBALL_URL], SPLASH_RUNTIME_DIR, `download Splash ${SPLASH_VERSION}`, {
		onStatus,
	});
	const digest = await sha256OfFile(tarball);
	if (digest !== SPLASH_TARBALL_SHA256) {
		await removeFile(tarball);
		throw new Error(`Splash ${SPLASH_VERSION} tarball SHA-256 mismatch: expected ${SPLASH_TARBALL_SHA256}, got ${digest}`);
	}
	await rm(SPLASH_UNPACK_DIR, { recursive: true, force: true });
	await mkdir(SPLASH_UNPACK_DIR, { recursive: true });
	onStatus?.(`unpacking Splash ${SPLASH_VERSION}`);
	await runLogged("tar", ["-xzf", tarball, "-C", SPLASH_UNPACK_DIR, "--strip-components=1"], SPLASH_RUNTIME_DIR, "unpack Splash", {
		onStatus,
	});
	await removeFile(tarball);

	if (await access(packagedPython, constants.X_OK).then(() => true, () => false)) {
		return {
			command: packagedPython,
			prefixArgs: ["-s", "-u", packagedLauncher],
			envExtra: { PYTHONDONTWRITEBYTECODE: "1" },
			version: SPLASH_VERSION,
		};
	}
	if (await access(packagedBin, constants.X_OK).then(() => true, () => false)) {
		return { command: packagedBin, prefixArgs: [], version: SPLASH_VERSION };
	}
	throw new Error(`Splash archive unpacked to ${SPLASH_UNPACK_DIR}, but neither launcher.py nor bin/splash was found.`);
}

async function resolveServerCommand(onStatus?: StatusCallback): Promise<ServerCommand> {
	if (BACKEND === "yasakani") return yasakaniCommand();
	return BACKEND === "splash" ? resolveSplashCommand(onStatus) : resolveDs4Command(onStatus);
}

async function ensureDs4Models(onStatus?: StatusCallback): Promise<{ modelPath: string; visionPath: string; draftDir: string }> {
	const modelDir = process.env.PI_KAMI_DS4_MODEL_DIR?.trim() ? resolve(process.env.PI_KAMI_DS4_MODEL_DIR.trim()) : MODELS_DIR;
	const explicitModel = process.env.PI_KAMI_DS4_MODEL?.trim();
	const explicitVision = process.env.PI_KAMI_DS4_VISION?.trim();
	const explicitDraft = process.env.PI_KAMI_DS4_DFLASH2?.trim();

	const modelPath = explicitModel ? resolve(explicitModel) : join(modelDir, DS4_PINNED_FILES.model.file);
	const visionPath = explicitVision ? resolve(explicitVision) : join(modelDir, DS4_PINNED_FILES.vision.file);
	const draftDir = explicitDraft ? resolve(explicitDraft) : join(modelDir, DRAFT_DIR_NAME);

	if (!explicitModel) {
		await downloadPinnedFile({
			url: hfResolveUrl(DS4_MODEL_REPO, DS4_MODEL_REV, DS4_PINNED_FILES.model.file),
			dest: modelPath,
			size: DS4_PINNED_FILES.model.size,
			sha256: DS4_PINNED_FILES.model.sha256,
			label: DS4_PINNED_FILES.model.label,
			cwd: modelDir,
			onStatus,
		});
	} else {
		await access(modelPath, constants.R_OK);
	}

	if (!explicitVision) {
		await downloadPinnedFile({
			url: hfResolveUrl("audreyt/Qwen4-35B-A3B-DS4-GGUF", "92c5a28e5797e3482f8306e9d5d40768d7a05ec1", DS4_PINNED_FILES.vision.file),
			dest: visionPath,
			size: DS4_PINNED_FILES.vision.size,
			sha256: DS4_PINNED_FILES.vision.sha256,
			label: DS4_PINNED_FILES.vision.label,
			cwd: modelDir,
			onStatus,
		});
	} else {
		await access(visionPath, constants.R_OK);
	}

	if (!explicitDraft) {
		for (const draftAsset of [DS4_PINNED_FILES.draftConfig, DS4_PINNED_FILES.draftWeights]) {
			await downloadPinnedFile({
				url: hfResolveUrl(DS4_DRAFT_REPO, DS4_DRAFT_REV, draftAsset.file),
				dest: join(draftDir, draftAsset.file),
				size: draftAsset.size,
				sha256: draftAsset.sha256,
				label: draftAsset.label,
				cwd: draftDir,
				onStatus,
			});
		}
	} else {
		await access(join(draftDir, "config.json"), constants.R_OK);
		await access(join(draftDir, "model.safetensors"), constants.R_OK);
	}

	return { modelPath, visionPath, draftDir };
}

async function ensureManagedAssets(onStatus?: StatusCallback): Promise<string> {
	await mkdir(SPLASH_ASSETS_DIR, { recursive: true });
	const rawSuppress = process.env.PI_KAMI_SUPPRESS_TOKENS?.trim();
	const useDefaultSuppress = Boolean(rawSuppress && /^(?:1|true|yes|on|default)$/i.test(rawSuppress));

	for (const asset of managedSteering(process.env)) {
		await downloadPinnedFile({
			url: hfResolveUrl(STEERING_REPO, STEERING_REV, asset.file),
			dest: join(SPLASH_ASSETS_DIR, asset.file),
			size: asset.size,
			sha256: asset.sha256,
			label: asset.label,
			cwd: SPLASH_ASSETS_DIR,
			onStatus,
		});
	}
	if (useDefaultSuppress) {
		const mask = PINNED_ASSETS.zhTwMask;
		await downloadPinnedFile({
			url: hfResolveUrl(STEERING_REPO, STEERING_REV, mask.file),
			dest: join(SPLASH_ASSETS_DIR, mask.file),
			size: mask.size,
			sha256: mask.sha256,
			label: mask.label,
			cwd: SPLASH_ASSETS_DIR,
			onStatus,
		});
	}
	return SPLASH_ASSETS_DIR;
}

const HF_OWNER_RE = /^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?$/;
const QUANT_SUFFIX_TOKEN_RE =
	/^(?:gguf|mlx|ds4|ud|gsq|rco|mixed|dwq|awq|gptq|autoround|compressed|tensors|mtp|mtpv2|stq|apex|block|instruct|preview|chat|reasoner|nothink|no-think|[2-8]-[2-8]bit|[2-8]bit|(?:bf|fp|f)(?:4|6|8|16|32)|(?:mx|nv)fp[48]|(?:u?int)[248]|oq(?:h|[2-8]e?)|ple[248]|i?q[1-8](?:_[01k]|_[a-z0-9]{1,4})*|q[1-8]k(?:_[a-z0-9]{1,4})*|tq[12](?:_[05])?)$/;

function isQuantSegmentListValid(raw: string): boolean {
	if (!raw) return false;
	const normalized = raw
		.replace(/(?:^|-)no-think(?=$|-)/g, (m) => (m.startsWith("-") ? "-no_think_tok" : "no_think_tok"))
		.replace(/(?:^|-)([2-8])-([2-8]bit)(?=$|-)/g, (m, a, b) => (m.startsWith("-") ? `-${a}_${b}` : `${a}_${b}`));
	return normalized.split("-").every((tok) => {
		if (!tok) return false;
		const restored = tok === "no_think_tok" ? "no-think" : tok.replace(/^([2-8])_([2-8]bit)$/, "$1-$2");
		return QUANT_SUFFIX_TOKEN_RE.test(restored);
	});
}

function matchesCanonicalQuantizedId(lowerId: string, expectedModelLower: string, expectedRepoLower: string): boolean {
	if (!lowerId || /[\s\x00-\x1f\\?#%]/.test(lowerId) || lowerId.includes("..")) return false;
	const colonParts = lowerId.split(":");
	if (colonParts.length > 2) return false;
	const [rawMain, variant] = colonParts;
	if (variant !== undefined && !isQuantSegmentListValid(variant)) return false;

	const main = rawMain.endsWith(".gguf") ? rawMain.slice(0, -5) : rawMain;
	const repoBase = expectedRepoLower.split(":")[0];
	if (repoBase && main === repoBase) return true;

	const slashParts = main.split("/");
	if (slashParts.length > 2) return false;
	const name = slashParts.length === 2 ? slashParts[1] : slashParts[0];
	if (slashParts.length === 2 && !HF_OWNER_RE.test(slashParts[0])) return false;

	const slugs = new Set<string>();
	if (expectedModelLower) slugs.add(expectedModelLower);
	if (repoBase) {
		const repoName = repoBase.split("/").at(-1) ?? "";
		if (repoName) slugs.add(repoName);
	}

	for (const slug of slugs) {
		if (name === slug) return true;
		if (name.startsWith(`${slug}-`) || name.startsWith(`${slug}_`)) {
			if (isQuantSegmentListValid(name.slice(slug.length + 1))) return true;
		}
	}
	return false;
}

export function classifyModelIdMatch(
	id: string | undefined,
	expectedModelId: string = MODEL_ID,
	expectedRepo: string = SPLASH_MODEL_REPO,
): ModelIdMatch {
	if (!id) return { $: "MidNone" };
	if (id === expectedModelId) return { $: "MidExactCase" };
	const lower = id.toLowerCase();
	const expectedLower = expectedModelId.toLowerCase();
	if (lower === expectedLower) return { $: "MidExactFold" };
	const repoLower = expectedRepo.toLowerCase();
	if (repoLower && lower === repoLower) return { $: "MidExactRepo" };
	if (matchesCanonicalQuantizedId(lower, expectedLower, repoLower)) return { $: "MidQuantized" };
	const repoSlug = repoLower.split(":")[0].split("/").at(-1) ?? "";
	if (
		(expectedLower && lower.includes(expectedLower)) ||
		(repoSlug && lower.includes(repoSlug))
	) {
		return { $: "MidSubstringOnly" };
	}
	return { $: "MidNone" };
}

export function modelIdMatchesExpected(
	id: string | undefined,
	backend: KamiBackend = BACKEND,
	expectedModelId: string = MODEL_ID,
	expectedRepo: string = SPLASH_MODEL_REPO,
): boolean {
	return policyKernel.model_id_matches(
		toPolicyBackend(backend),
		classifyModelIdMatch(id, expectedModelId, expectedRepo),
	);
}

function modelIdMatchesQwen4(id: string | undefined): boolean {
	return modelIdMatchesExpected(id, BACKEND, MODEL_ID, SPLASH_MODEL_REPO);
}

async function probeSplashEndpoint(): Promise<SplashProbe> {
	let ready = false;
	const reportsLoaded = BACKEND === "yasakani" || BACKEND === "basalt";
	try {
		const health = await fetch(HEALTH_URL, {
			headers: { Connection: "close" },
			signal: AbortSignal.timeout(HTTP_CHECK_TIMEOUT_MS),
		});
		if (!health.ok) return { ok: false, ready: false };
		if (reportsLoaded) {
			const status = await health.json();
			ready = status.loaded === true;
		}
	} catch {
		return { ok: false, ready: false };
	}

	if (!reportsLoaded) {
		try {
			const readyRes = await fetch(READY_URL, {
				headers: { Connection: "close" },
				signal: AbortSignal.timeout(HTTP_CHECK_TIMEOUT_MS),
			});
			ready = readyRes.ok;
		} catch {
			return { ok: true, ready: false };
		}
	}

	let modelId: string | undefined;
	let summary: string | undefined;
	try {
		const modelsRes = await fetch(`${API_BASE_URL}/models`, {
			headers: { Connection: "close" },
			signal: AbortSignal.timeout(HTTP_CHECK_TIMEOUT_MS),
		});
		if (modelsRes.ok) {
			const body = (await modelsRes.json()) as { data?: unknown };
			if (Array.isArray(body?.data)) {
				const items = body.data.filter(
					(item): item is SplashModelInfo => typeof item === "object" && item !== null,
				);
				const matched = items.find((item) => modelIdMatchesQwen4(item.id));
				if (BACKEND === "basalt") ready = ready && matched?.status?.value === "loaded";
				modelId = matched?.id ?? items[0]?.id;
				summary = items.map((item) => item.id ?? "unknown").join(", ") || "none";
			}
		}
	} catch {
		return { ok: true, ready: false };
	}

	return { ok: true, ready, modelId, summary };
}

function isVerifiedSplashModel(probe: SplashProbe): boolean {
	return probe.ok && probe.ready && modelIdMatchesQwen4(probe.modelId);
}

function isKnownProcessStart(value: unknown): value is string {
	return typeof value === "string" && value.trim().length > 0 && value.trim() !== "unknown";
}

export function processIdentityMatches(options: {
	pidAlive: boolean;
	managedMatch: boolean;
	recordedStart: unknown;
	liveStart: unknown;
}): boolean {
	const recordedKnown = isKnownProcessStart(options.recordedStart);
	const liveKnown = isKnownProcessStart(options.liveStart);
	const startsEqual =
		recordedKnown && liveKnown
			? options.recordedStart.trim() === options.liveStart.trim()
			: options.recordedStart === options.liveStart;
	return policyKernel.process_identity_matches(
		options.pidAlive,
		options.managedMatch,
		recordedKnown,
		liveKnown,
		startsEqual,
	);
}

async function ownedServer(): Promise<SplashServerState | undefined> {
	const state = await readJson<SplashServerState>(SPLASH_STATE_FILE);
	if (!state || state.managedBy !== MANAGED_BY) return undefined;
	const alive = isPidAlive(state.pid);
	const liveStart = alive ? await processStart(state.pid) : undefined;
	if (
		processIdentityMatches({
			pidAlive: alive,
			managedMatch: state.managedBy === MANAGED_BY,
			recordedStart: state.processStart,
			liveStart,
		})
	) {
		return state;
	}
	await removeFile(SPLASH_STATE_FILE);
	return undefined;
}

async function writeOwnLease(): Promise<void> {
	const now = Date.now();
	const lease: SplashLease = {
		managedBy: MANAGED_BY,
		usesServer: true,
		usesSplash: true,
		pid: process.pid,
		processStart: await getOwnProcessStart(),
		cwd: process.cwd(),
		startedAt: leaseStartedAt,
		updatedAt: now,
		updatedAtIso: new Date(now).toISOString(),
	};
	await writeJsonAtomic(SPLASH_LEASE_FILE, lease);
}

async function removeOwnLease(): Promise<void> {
	stopHeartbeat();
	leaseHeld = false;
	await removeFile(SPLASH_LEASE_FILE);
}

function startHeartbeat(): void {
	if (heartbeat) return;
	heartbeat = setInterval(() => {
		if (!leaseHeld || runtimeDisposed || shuttingDown) return;
		void writeOwnLease().catch(() => {});
	}, HEARTBEAT_MS);
	heartbeat.unref?.();
}

function stopHeartbeat(): void {
	if (heartbeat) {
		clearInterval(heartbeat);
		heartbeat = undefined;
	}
}

async function otherLiveLeases(): Promise<number> {
	const entries = await readdir(SPLASH_CLIENT_DIR).catch(() => [] as string[]);
	let live = 0;
	for (const entry of entries) {
		if (!entry.endsWith(".json")) continue;
		const file = join(SPLASH_CLIENT_DIR, entry);
		const lease = await readJson<SplashLease>(file);
		if (!lease || lease.pid === process.pid) continue;
		const filenamePidMatches =
			typeof lease.pid === "number" &&
			Number.isSafeInteger(lease.pid) &&
			lease.pid > 0 &&
			entry === `${lease.pid}.json`;
		const alive = isPidAlive(lease.pid);
		const liveStart = alive ? await processStart(lease.pid) : undefined;
		const usesServer = lease.usesServer === true || lease.usesSplash === true;
		const identityOk = processIdentityMatches({
			pidAlive: alive,
			managedMatch: lease.managedBy === MANAGED_BY,
			recordedStart: lease.processStart,
			liveStart,
		});
		if (policyKernel.lease_entry_valid(true, filenamePidMatches, usesServer, true, identityOk)) {
			live++;
		} else {
			await removeFile(file);
		}
	}
	return live;
}

export function isWatchdogInvocationArgs(
	args: string | undefined,
	scriptPath: string = WATCHDOG_SCRIPT,
	serverDir: string = SERVER_DIR,
): boolean {
	const trimmed = (args ?? "").trim();
	const m = trimmed.match(/^(\S+)\s+([\s\S]+)$/);
	const shellOk = Boolean(m && /^(?:\/(?:usr\/)?bin\/)?sh$/.test(m[1]));
	const invocationExact = Boolean(m && m[2] === `${scriptPath} ${serverDir}`);
	return policyKernel.watchdog_args_match(shellOk, invocationExact);
}

async function findRunningWatchdogPid(): Promise<number | undefined> {
	const output = await execCapture("ps", ["axww", "-o", "pid=,args="], 2_000);
	for (const line of (output ?? "").split(/\r?\n/)) {
		const match = line.trim().match(/^(\d+)\s+(.*)$/);
		if (!match) continue;
		const pid = Number(match[1]);
		const args = match[2] ?? "";
		if (pid !== process.pid && isWatchdogInvocationArgs(args)) return pid;
	}
	return undefined;
}

async function ensureWatchdog(): Promise<void> {
	if (watchdogPid && isPidAlive(watchdogPid)) {
		if (process.platform === "win32") return;
		const args = await processArgs(watchdogPid);
		if (isWatchdogInvocationArgs(args)) return;
	}
	watchdogPid = undefined;

	await access(WATCHDOG_SCRIPT, constants.F_OK);
	const existing = process.platform === "win32" ? undefined : await findRunningWatchdogPid();
	if (existing) {
		watchdogPid = existing;
		return;
	}

	await mkdir(SERVER_DIR, { recursive: true });
	const logFd = openSync(SPLASH_LOG_FILE, "a");
	try {
		const windows = process.platform === "win32";
		const child = spawn(windows ? "powershell.exe" : "/bin/sh", [
			...(windows ? ["-NoProfile", "-NonInteractive", "-File"] : []), WATCHDOG_SCRIPT, SERVER_DIR,
		], {
			detached: true,
			windowsHide: true,
			stdio: ["ignore", logFd, logFd],
			env: {
				...process.env,
				PI_KAMI_JS_RUNTIME: process.execPath,
				PI_KAMI_MANAGED_BY: MANAGED_BY,
				PI_KAMI_SERVER_DIR: SERVER_DIR,
				PI_KAMI_SERVER_CLIENT_DIR: SPLASH_CLIENT_DIR,
				PI_KAMI_SERVER_STATE_FILE: SPLASH_STATE_FILE,
				PI_KAMI_SERVER_LOG_FILE: SPLASH_LOG_FILE,
				PI_KAMI_SERVER_PORT: String(SPLASH_PORT),
				PI_KAMI_SERVER_BASE_URL: API_BASE_URL,
				PI_KAMI_SPLASH_DIR: SERVER_DIR,
				PI_KAMI_SPLASH_CLIENT_DIR: SPLASH_CLIENT_DIR,
				PI_KAMI_SPLASH_STATE_FILE: SPLASH_STATE_FILE,
				PI_KAMI_SPLASH_LOG_FILE: SPLASH_LOG_FILE,
				PI_KAMI_SPLASH_PORT: String(SPLASH_PORT),
				PI_KAMI_SPLASH_BASE_URL: API_BASE_URL,
				PI_KAMI_LEASE_TTL_S: String(Math.ceil(LEASE_TTL_MS / 1000)),
				PI_KAMI_WATCHDOG_POLL_S: String(Math.max(1, Math.ceil(WATCHDOG_POLL_MS / 1000))),
				PI_KAMI_SHUTDOWN_GRACE_S: String(Math.ceil(SHUTDOWN_GRACE_MS / 1000)),
			},
		});
		child.unref();
		watchdogPid = child.pid;
	} finally {
		closeSync(logFd);
	}
}

async function stopOwnedSplash(): Promise<void> {
	const state = await ownedServer();
	if (state) {
		try {
			process.kill(state.pid, "SIGTERM");
		} catch {}
		const deadline = Date.now() + 10_000;
		while (Date.now() < deadline && isPidAlive(state.pid)) {
			await sleep(200);
		}
		if (isPidAlive(state.pid)) {
			try {
				process.kill(state.pid, "SIGKILL");
			} catch {}
		}
	}
	await removeFile(SPLASH_STATE_FILE);
}

async function waitForSplashReady(child: ChildProcess): Promise<void> {
	const deadline = Date.now() + READY_TIMEOUT_MS;
	const label = backendLabel;
	while (Date.now() < deadline) {
		if (child.exitCode !== null || child.signalCode !== null) {
			throw new Error(`${label} exited before becoming ready; see ${SPLASH_LOG_FILE}`);
		}
		if (runtimeDisposed || shuttingDown) throw new Error(`${label} startup cancelled`);
		const probe = await probeSplashEndpoint();
		if (isVerifiedSplashModel(probe)) return;
		await sleep(LOG_POLL_MS);
	}
	await stopOwnedSplash();
	throw new Error(`${label} was not ready after ${Math.round(READY_TIMEOUT_MS / 1000)}s; see ${SPLASH_LOG_FILE}`);
}

async function startSplashServer(cmd: ServerCommand, serveArgs: string[], contextWindow: number, onStatus?: StatusCallback): Promise<void> {
	await mkdir(SERVER_DIR, { recursive: true });
	const env: NodeJS.ProcessEnv = {
		...process.env,
		...(cmd.envExtra ?? {}),
		...(BACKEND === "splash" && process.env.PI_KAMI_SPLASH_DATA_DIR?.trim()
			? { SPLASH_DATA_DIR: resolve(process.env.PI_KAMI_SPLASH_DATA_DIR.trim()) }
			: {}),
		...(BACKEND === "ds4" && !process.env.DS4_DFLASH2_TAP_MODE ? { DS4_DFLASH2_TAP_MODE: "4" } : {}),
		NO_COLOR: "1",
	};
	if (BACKEND === "ds4" && !envFlagEnabled(process.env.PI_KAMI_DS4_KEEP_METAL_ENV, false)) {
		for (const key of Object.keys(env)) {
			if (
				key.startsWith("DS4_METAL_") &&
				(key.endsWith("_SOURCE") || key.endsWith("_PATH") || key === "DS4_METAL_DIR" || key === "DS4_METAL_LIB")
			) {
				delete env[key];
			}
		}
	}

	const label = backendLabel;
	const fullArgs = [...cmd.prefixArgs, ...serveArgs];
	onStatus?.(`starting ${label} (${MODEL_ID}, ${Math.round(contextWindow / 1024)}K ctx)`);
	await appendLog(`\n[${new Date().toISOString()}] starting ${label}: ${cmd.command} ${fullArgs.join(" ")}\n`);

	const logFd = openSync(SPLASH_LOG_FILE, "a");
	let child: ChildProcess;
	try {
		child = spawn(cmd.command, fullArgs, {
			cwd: cmd.cwd ?? SERVER_DIR,
			detached: true,
			windowsHide: true,
			stdio: ["ignore", logFd, logFd],
			env,
		});
	} finally {
		closeSync(logFd);
	}
	child.unref();
	if (!child.pid) throw new Error(`${label} server process did not start`);

	const now = Date.now();
	const state: SplashServerState = {
		managedBy: MANAGED_BY,
		pid: child.pid,
		processStart: (await processStart(child.pid)) ?? "unknown",
		baseUrl: API_BASE_URL,
		version: cmd.version,
		context: contextWindow,
		args: serveArgs,
		startedAt: now,
		startedAtIso: new Date(now).toISOString(),
	};
	await writeJsonAtomic(SPLASH_STATE_FILE, state);
	await waitForSplashReady(child);
}

async function splashSessionHealthy(): Promise<boolean> {
	const probe = await probeSplashEndpoint();
	const probeOk = isVerifiedSplashModel(probe);
	if (!probeOk) return false;
	if (usingExternal) return SPLASH_ALLOW_EXTERNAL;
	if (!leaseHeld) return false;
	const state = await ownedServer();
	const listenerProbe = state
		? await probePortListeners(SPLASH_PORT, state.pid)
		: ({ status: "unknown", pids: [], hasUnattributedListener: false, source: "none" } as PortListenerProbe);
	return managedSessionHealthyDecision({
		probeOk,
		stateOk: Boolean(state),
		listenerProbe,
		expectedPid: state?.pid,
	});
}

async function ensureSplashReadyInner(onStatus?: StatusCallback): Promise<void> {
	const problem = skipHardwareCheck ? undefined : detectHardwareProblem();
	if (problem) throw new Error(problem);
	const label = backendLabel;
	const extEnvHint = BACKEND === "basalt" ? "PI_KAMI_BACKEND=basalt" : `PI_KAMI_${BACKEND.toUpperCase()}_EXTERNAL=1`;

	await withKamiLock(async () => {
		const state = BACKEND === "basalt" ? undefined : await ownedServer();
		const listenerProbe = await probePortListeners(SPLASH_PORT, state?.pid);
		const listeningPids = listenerProbe.pids;
		const portOccupied = listeningPids.length > 0 || listenerProbe.hasUnattributedListener;
		const probe = await probeSplashEndpoint();
		const listenerState = classifyListenerProbe(listenerProbe, state?.pid);

		if (SPLASH_ALLOW_EXTERNAL) {
			const isManagedState = Boolean(state) && policyKernel.managed_port_owned(listenerState);
			if (!isManagedState) {
				if (!portOccupied && !probe.ok) {
					throw new Error(
						`${extEnvHint} is set, but nothing is reachable on ${BASE_URL}. ` +
							`Start your external ${label} server on ${SPLASH_HOST}:${SPLASH_PORT}, or unset external mode.`,
					);
				}
				if (!isVerifiedSplashModel(probe)) {
					throw new Error(
						`${extEnvHint} is set, but ${API_BASE_URL}/models is not ready with ${MODEL_ID} (found ${probe.summary ?? "none"}, ready=${probe.ready}).`,
					);
				}
				usingExternal = true;
				leaseHeld = false;
				return;
			}
		}

		if (!state && (portOccupied || probe.ok)) {
			const pidNote = listeningPids.length > 0 ? ` (pid ${listeningPids.join(", ")})` : "";
			const maybeServer =
				isVerifiedSplashModel(probe) ||
				(await Promise.all(listeningPids.map((pid) => looksLikeSplashServer(pid)))).some(Boolean);
			if (maybeServer) {
				throw new Error(
					`An unowned ${label} server is already listening on ${BASE_URL}${pidNote}${probe.modelId ? ` serving "${probe.modelId}"` : ""}. ` +
						`Stop it, or set ${extEnvHint} to intentionally reuse an external ${MODEL_ID} server.`,
				);
			}
			throw new Error(
				`Port ${SPLASH_HOST}:${SPLASH_PORT} is already in use${pidNote}, and it is not a verified pi-kami ${label} instance. ` +
					`Inspect with \`lsof -nP -iTCP:${SPLASH_PORT} -sTCP:LISTEN\`, then retry.`,
			);
		}

		const cmd = await resolveServerCommand(onStatus);
		const assetsDir = await ensureManagedAssets(onStatus);
		const contextWindow = defaultContextForBackend();
		let expectedArgs: string[];
		if (BACKEND === "yasakani") {
			const models = await ensureYasakaniModels(MODELS_DIR, downloadPinnedFile, onStatus);
			expectedArgs = buildYasakaniServeArgs({ contextWindow, assetsDir, ...models });
		} else {
			const models = await ensureDs4Models(onStatus);
			const build = BACKEND === "splash" ? buildSplashServeArgs : buildDs4ServeArgs;
			expectedArgs = build({ contextWindow, assetsDir, ...models });
		}

		if (state) {
			const argsMatch = JSON.stringify(state.args) === JSON.stringify(expectedArgs);
			const matchesOwned =
				policyKernel.managed_session_healthy(isVerifiedSplashModel(probe), true, listenerState) &&
				state.version === cmd.version &&
				state.context === contextWindow &&
				argsMatch;
			if (matchesOwned) {
				await writeOwnLease();
				leaseHeld = true;
				usingExternal = false;
				startHeartbeat();
				await ensureWatchdog();
				return;
			}
			const others = await otherLiveLeases();
			if (others > 0) {
				throw new Error(
					`Existing ${label} server pid ${state.pid} has a different configuration while ${others} other pi session(s) still hold a lease. Quit those sessions and retry.`,
				);
			}
			onStatus?.(`restarting ${label} server with updated configuration`);
			await stopOwnedSplash();
			const remaining = await probePortListeners(SPLASH_PORT);
			const remainingProbe =
				remaining.pids.length === 0 && !remaining.hasUnattributedListener && remaining.status === "unknown"
					? await probeSplashEndpoint()
					: { ok: false, ready: false };
			if (remaining.pids.length > 0 || remaining.hasUnattributedListener || remainingProbe.ok) {
				const pidNote = remaining.pids.length > 0 ? ` (pid ${remaining.pids.join(", ")})` : "";
				throw new Error(
					`Port ${SPLASH_HOST}:${SPLASH_PORT} is still in use${pidNote} after stopping outdated ${label} pid ${state.pid}.`,
				);
			}
		}

		await startSplashServer(cmd, expectedArgs, contextWindow, onStatus);
		await writeOwnLease();
		leaseHeld = true;
		usingExternal = false;
		startHeartbeat();
		await ensureWatchdog();
	});
}

function ensureSplashReady(onStatus?: StatusCallback): Promise<void> {
	if (!startupPromise) {
		startupPromise = ensureSplashReadyInner(onStatus).finally(() => {
			startupPromise = undefined;
		});
	}
	return startupPromise;
}

async function releaseSplash(): Promise<void> {
	if (!leaseHeld || usingExternal) {
		stopHeartbeat();
		leaseHeld = false;
		usingExternal = false;
		return;
	}
	const state = await ownedServer();
	if (state) {
		await ensureWatchdog().catch(() => {});
	}
	await removeOwnLease();
}

async function loadPiAiModule(): Promise<PiAiCompatModule> {
	if (!piAiModulePromise) {
		piAiModulePromise = (async () => {
			const candidates = ["@earendil-works/pi-ai", "@mariozechner/pi-ai"];
			let lastError: unknown;
			for (const spec of candidates) {
				try {
					return (await import(spec)) as PiAiCompatModule;
				} catch (error) {
					lastError = error;
				}
			}
			piAiModulePromise = undefined;
			throw lastError ?? new Error("Could not load pi-ai streaming runtime");
		})();
	}
	return piAiModulePromise;
}

async function delegatePiStreamSimple(model: any, context: any, options?: any): Promise<any> {
	const mod = await loadPiAiModule();
	const apiProvider = mod.getApiProvider?.(model.api);
	if (apiProvider) return apiProvider.streamSimple(model, context, options);
	if (mod.streamSimple) return mod.streamSimple(model, context, options);
	throw new Error(`No API provider registered for api: ${model.api}`);
}

function isSplashModel(model: { provider?: string; id?: string } | undefined): boolean {
	return model?.provider === PROVIDER_ID && model?.id === MODEL_ID;
}

function registerSplashProvider(pi: ExtensionAPI): void {
	if (!skipHardwareCheck && detectHardwareProblem()) return;
	const api = selectedProtocol();
	const baseUrl = api === "anthropic-messages" ? BASE_URL : API_BASE_URL;
	const contextWindow = defaultContextForBackend();
	const maxTokens = advertisedMaxTokens(contextWindow);
	const displayName = `Qwen4-Max-Astra${BACKEND === "basalt" ? " 2.0" : ""} (${backendLabel} local)`;

	pi.registerProvider(PROVIDER_ID, {
		name: displayName,
		baseUrl,
		api,
		apiKey: "local",
		streamSimple: (async (model: any, context: any, options?: any) => {
			if (pendingStartupError) {
				const err = pendingStartupError;
				pendingStartupError = undefined;
				throw err;
			}
			if (!(await splashSessionHealthy())) {
				await ensureSplashReady();
			}
			return delegatePiStreamSimple(model, context, options);
		}) as any,
		models: [
			{
				id: MODEL_ID,
				name: displayName,
				reasoning: true,
				thinkingLevelMap: {
					off: "none",
					minimal: "minimal",
					low: "low",
					medium: "medium",
					high: "high",
					xhigh: "xhigh",
					max: "max",
				},
				input: ["text", "image"],
				contextWindow,
				maxTokens,
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
				compat: api === "anthropic-messages" ? {
					supportsEagerToolInputStreaming: false,
				} : api === "openai-responses" ? {
					supportsDeveloperRole: false,
					supportsStrictMode: false,
				} : {
					supportsDeveloperRole: false,
					supportsStrictMode: false,
					supportsStore: false,
					supportsReasoningEffort: true,
					maxTokensField: "max_tokens",
					thinkingFormat: "chat-template",
					...(BACKEND === "yasakani" ? { thinkingTokenBudgetField: "thinking_budget" } : {}),
					chatTemplateKwargs: {
						enable_thinking: { $var: "thinking.enabled" },
						reasoning_effort: { $var: "thinking.effort", omitWhenOff: true },
						preserve_thinking: true,
					},
				},
			},
		],
	} as any);
}

function registerKamiCommand(pi: ExtensionAPI): void {
	const label = backendLabel;
	pi.registerCommand("kami", {
		description: `Show the live ${label} server log`,
		handler: async (_args, ctx) => {
			const legacy = detectLegacyEnvVars();
			if (legacy.length > 0) {
				ctx.ui.notify(
					`Legacy v0.8.2 env vars detected (${legacy.join(", ")}); pi-kami uses PI_KAMI_* (or pin @v0.8.2 for Kapitsa).`,
					"warning",
				);
			}
			if (!ctx.hasUI) {
				ctx.ui.notify(`pi-kami ${label} log: ${SPLASH_LOG_FILE}`, "info");
				return;
			}

			let viewer: KamiLogViewer | undefined;
			try {
				await ctx.ui.custom<void>(
					(tui, theme, _keybindings, done) => {
						viewer = new KamiLogViewer(tui, theme, done);
						return viewer;
					},
					{
						overlay: true,
						overlayOptions: {
							width: "90%",
							minWidth: 60,
							maxHeight: "85%",
							anchor: "center",
							margin: 1,
						},
					},
				);
			} finally {
				viewer?.dispose();
			}
		},
	});
}

const LOADED_FROM = Symbol.for("pi-kami.extension-dir");

export default function (pi: ExtensionAPI) {
	const loaded = globalThis as Record<symbol, unknown>;
	const loadedFrom = loaded[LOADED_FROM];
	if (typeof loadedFrom === "string" && loadedFrom !== EXTENSION_DIR) {
		pi.on("session_start", async (_event, ctx) => {
			ctx.ui.notify(
				`pi-kami is installed twice. The copy in ${EXTENSION_DIR} is inactive; ${loadedFrom} is in use. Remove one with pi remove.`,
				"warning",
			);
		});
		return;
	}
	loaded[LOADED_FROM] = EXTENSION_DIR;
	runtimeDisposed = false;
	shuttingDown = false;
	leaseStartedAt = Date.now();
	leaseHeld = false;
	usingExternal = false;
	watchdogPid = undefined;
	pendingStartupError = undefined;
	startupPromise = undefined;
	activeSetupChild = undefined;

	registerSplashProvider(pi);
	if (BACKEND !== "basalt") registerKamiCommand(pi);
	if (BACKEND !== "basalt" || hasExplicitKamiBaseUrl()) registerSystemOne(pi, {
		ensureReady: async () => {
			if (await splashSessionHealthy()) return;
			if (!skipHardwareCheck && detectHardwareProblem()) return;
			await ensureSplashReady();
		},
	});

	pi.on("session_start", async (_event, ctx) => {
		const legacy = detectLegacyEnvVars();
		if (legacy.length > 0) {
			ctx.ui.notify(
				`Legacy v0.8.2 env vars detected (${legacy.join(", ")}); pi-kami uses PI_KAMI_* (stay on @v0.8.2 for Kapitsa).`,
				"warning",
			);
		}
	});

	pi.on("before_agent_start", async (_event, ctx) => {
		if (!isSplashModel(ctx.model)) return;
		pendingStartupError = undefined;
		if (await splashSessionHealthy()) return;
		try {
			await ensureSplashReady((message) => ctx.ui.setStatus("pi-kami", message));
			ctx.ui.notify(`Qwen4-Max-Astra (${backendLabel}) ready`, "info");
		} catch (error) {
			const err = error instanceof Error ? error : new Error(describeError(error));
			pendingStartupError = err;
			ctx.ui.notify(`${backendLabel} startup failed: ${describeError(err)}`, "error");
			throw err;
		} finally {
			ctx.ui.setStatus("pi-kami", undefined);
		}
	});

	pi.on("before_provider_request", (event, ctx) => {
		if (!isSplashModel(ctx.model)) return;
		return withReproducibleSeed(event.payload);
	});

	pi.on("session_shutdown", async (event, ctx) => {
		runtimeDisposed = true;
		stopHeartbeat();
		killActiveSetupChild();

		try {
			if (startupPromise) await Promise.race([startupPromise.catch(() => {}), sleep(5_000)]);
		} catch {}

		if (event.reason !== "quit") return;

		shuttingDown = true;
		try {
			await releaseSplash();
		} catch (error) {
			ctx.ui.notify(`${backendLabel} shutdown failed: ${describeError(error)}`, "error");
		}
	});
}
