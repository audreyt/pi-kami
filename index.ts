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
	rename,
	rm,
	stat,
	unlink,
	writeFile,
} from "node:fs/promises";
import { homedir, totalmem } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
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

export const PROVIDER_ID = "splash";
export const MODEL_ID = "qwen4-35b-a3b";
export const MANAGED_BY = "pi-kami-splash";
export const STEERING_VARIANT = "cast" as const;

const KAMI_DIR = join(homedir(), ".pi", "kami");
const KAMI_LOCK_DIR = join(KAMI_DIR, "lock");
const SPLASH_DIR = join(KAMI_DIR, "splash");
const SPLASH_RUNTIME_DIR = join(SPLASH_DIR, "runtime");
const SPLASH_ASSETS_DIR = join(SPLASH_DIR, "assets");
const SPLASH_CLIENT_DIR = join(SPLASH_DIR, "clients");
const SPLASH_STATE_FILE = join(SPLASH_DIR, "server.json");
const SPLASH_LOG_FILE = join(SPLASH_DIR, "server.log");
const SPLASH_LEASE_FILE = join(SPLASH_CLIENT_DIR, `${process.pid}.json`);

// Pinned Splash runtime release (requires PRs #846 --suppress-tokens, #998 --steer/--default-seed,
// #1032 steer_v2 CAST, and #1035 --opencc). Override with PI_KAMI_SPLASH_BIN,
// PI_KAMI_SPLASH_TARBALL_URL + PI_KAMI_SPLASH_TARBALL_SHA256, or PI_KAMI_SPLASH_UNPINNED=1.
const SPLASH_VERSION = process.env.PI_KAMI_SPLASH_VERSION?.trim() || "1.7.8-cast";
const SPLASH_TARBALL_NAME = `splash-${SPLASH_VERSION}-arm64-macos26.tar.gz`;
const SPLASH_TARBALL_URL =
	process.env.PI_KAMI_SPLASH_TARBALL_URL?.trim() ||
	`https://github.com/incoai/splash/releases/download/${SPLASH_VERSION}/${SPLASH_TARBALL_NAME}`;
// Set to the published release tarball SHA-256 once the upstream/fork release asset is tagged.
const SPLASH_TARBALL_SHA256 = (process.env.PI_KAMI_SPLASH_TARBALL_SHA256 ?? "").trim();
const SPLASH_UNPACK_DIR = join(SPLASH_RUNTIME_DIR, `splash-${SPLASH_VERSION}-arm64-macos26`);

export const SPLASH_MODEL_REPO = "mlx-community/Qwen4-35B-A3B-4bit";
export const SPLASH_MODEL_REV = "8f55c0174eea7d6ee46ccaefdc1b59b219800209";
export const SPLASH_DRAFT_REPO = "RadixArk/Qwen4-35B-A3B-Dflash2";
export const SPLASH_DRAFT_REV = "cb9d9b21871526620506c9a6fb4d3f5ffff1bdc7";

export const STEERING_REPO = process.env.PI_KAMI_STEERING_REPO?.trim() || "audreyt/Qwen4-35B-A3B-Steering";
export const STEERING_REV = process.env.PI_KAMI_STEERING_REV?.trim() || "main";
export const DEFAULT_OPENCC_CONFIG = "s2tw";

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
const SPLASH_PORT = Number(process.env.PI_KAMI_SPLASH_PORT ?? 11508) || 11508;
const BASE_URL = `http://${SPLASH_HOST}:${SPLASH_PORT}`;
const API_BASE_URL = `${BASE_URL}/v1`;
const HEALTH_URL = `${BASE_URL}/health`;
const READY_URL = `${BASE_URL}/ready`;
const STATUS_URL = `${BASE_URL}/status`;

const SPLASH_MIN_RAM_GB = 32;
const SPLASH_MIN_MACOS_MAJOR = 26;
const SPLASH_MIN_MACOS_MINOR = 4;
const SPLASH_MIN_APPLE_GEN = 3;

const SPLASH_UNPINNED = envFlagEnabled(process.env.PI_KAMI_SPLASH_UNPINNED, false);
const SPLASH_ALLOW_EXTERNAL = envFlagEnabled(process.env.PI_KAMI_SPLASH_EXTERNAL, false);
const REPRODUCIBLE = envFlagEnabled(process.env.PI_KAMI_REPRODUCIBLE, true);
const REPRODUCIBLE_SEED = REPRODUCIBLE ? parseReproducibleSeed(process.env.PI_KAMI_REPRODUCIBLE_SEED) : 42;

const WATCHDOG_SCRIPT_NAME = "kami-watchdog.sh";
const WATCHDOG_SCRIPT = process.env.PI_KAMI_WATCHDOG_SCRIPT
	? resolve(process.env.PI_KAMI_WATCHDOG_SCRIPT)
	: join(EXTENSION_DIR, WATCHDOG_SCRIPT_NAME);

const HEARTBEAT_MS = 10_000;
const LEASE_TTL_MS = 45_000;
const READY_TIMEOUT_MS = Number(process.env.PI_KAMI_READY_TIMEOUT_MS ?? 10 * 60_000) || 10 * 60_000;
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
	usesSplash: true;
	pid: number;
	processStart: string;
	cwd: string;
	startedAt: number;
	updatedAt: number;
	updatedAtIso: string;
};

type SplashModelInfo = {
	id?: string;
	owned_by?: string;
	active?: boolean;
};

type SplashProbe = {
	ok: boolean;
	ready: boolean;
	modelId?: string;
	summary?: string;
	maxContextTokens?: number;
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

export function splashHardwareProblem(host: HostInfo = currentHostInfo()): string | undefined {
	if (host.platform !== "darwin" || host.arch !== "arm64") {
		return "Managed pi-kami through Splash runs on Apple Silicon Macs (M3+, 32 GB+, macOS 26.4+). On Linux or Windows with an NVIDIA GPU, run Qwen4-35B-A3B via YASAKANI (see pi.audreyt.org §8.7).";
	}
	if (
		host.macOs &&
		(host.macOs.major < SPLASH_MIN_MACOS_MAJOR ||
			(host.macOs.major === SPLASH_MIN_MACOS_MAJOR && host.macOs.minor < SPLASH_MIN_MACOS_MINOR))
	) {
		return `Qwen4-35B-A3B through Splash requires macOS ${SPLASH_MIN_MACOS_MAJOR}.${SPLASH_MIN_MACOS_MINOR} (Tahoe) or later; this Mac runs macOS ${host.macOs.full}. Stay on pi-kami @v0.8.2 for Kapitsa (macOS 14.0+).`;
	}
	const gen = appleSiliconGeneration(host.chip);
	if (gen !== undefined && gen < SPLASH_MIN_APPLE_GEN) {
		return `Splash requires Apple M${SPLASH_MIN_APPLE_GEN} or newer silicon; detected ${host.chip}. Pin pi-kami @v0.8.2 to run Arete-27B-pi through Kapitsa on M1/M2 Macs.`;
	}
	if (host.memoryGb < SPLASH_MIN_RAM_GB) {
		return `Qwen4-35B-A3B (4-bit) with DFlash2 and vision needs at least ${SPLASH_MIN_RAM_GB} GB of unified memory; this Mac has ${host.memoryGb} GB.`;
	}
	return undefined;
}

export function detectLegacyEnvVars(env: NodeJS.ProcessEnv = process.env): string[] {
	const legacy: string[] = [];
	for (const key of Object.keys(env)) {
		if (!env[key]) continue;
		if (key.startsWith("DS4_") || key.startsWith("PI_KAMI_KAPITSA_")) {
			legacy.push(key);
		}
	}
	return legacy.sort();
}

function isProviderPayload(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parsePayloadSeed(value: unknown): number | undefined {
	if (typeof value === "number" && Number.isFinite(value)) return Math.trunc(value);
	if (typeof value === "string" && /^-?\d+(?:\.0+)?$/.test(value.trim())) return Math.trunc(Number(value));
	return undefined;
}

export function withReproducibleSeed(
	payload: unknown,
	reproducible: boolean = REPRODUCIBLE,
	defaultSeed: number = REPRODUCIBLE_SEED,
): unknown | undefined {
	if (!reproducible || !isProviderPayload(payload)) return undefined;
	const payloadSeed = parsePayloadSeed(payload.seed);
	// Respect explicit caller seed, including -1 (explicit non-deterministic opt-out).
	if (payloadSeed === -1 || (payloadSeed !== undefined && payloadSeed >= 1)) {
		return payload.seed === payloadSeed ? undefined : { ...payload, seed: payloadSeed };
	}
	return { ...payload, seed: defaultSeed };
}

function splitSemicolonSpecs(raw: string | undefined): string[] {
	return (raw ?? "")
		.split(";")
		.map((s) => s.trim())
		.filter(Boolean);
}

export function buildSplashServeArgs(options: {
	port?: number;
	contextWindow: number;
	assetsDir: string;
	env?: NodeJS.ProcessEnv;
}): string[] {
	const env = options.env ?? process.env;
	const port = options.port ?? SPLASH_PORT;
	const verifyRows = env.PI_KAMI_VERIFY_ROWS?.trim() || "all";
	const maxMemory = env.PI_KAMI_MAX_MEMORY?.trim() || "";
	const loopAdapter = env.PI_KAMI_LOOP_ADAPTER?.trim() || "";
	const reproducible = envFlagEnabled(env.PI_KAMI_REPRODUCIBLE, true);
	const defaultSeed = reproducible ? parseReproducibleSeed(env.PI_KAMI_REPRODUCIBLE_SEED) : undefined;

	const steerArgs: string[] = [];
	const rawSteer = env.PI_KAMI_STEER?.trim();
	if (rawSteer === undefined || rawSteer === "") {
		steerArgs.push(
			"--steer",
			`${join(options.assetsDir, PINNED_ASSETS.refusalSteer.file)}${PINNED_ASSETS.refusalSteer.modifier}`,
			"--steer",
			`${join(options.assetsDir, PINNED_ASSETS.castSteer.file)}${PINNED_ASSETS.castSteer.modifier}`,
		);
	} else if (!/^(?:0|false|no|off|none)$/i.test(rawSteer)) {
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
			suppressArgs.push("--suppress-tokens", join(options.assetsDir, PINNED_ASSETS.zhTwMask.file));
		} else {
			suppressArgs.push("--suppress-tokens", resolve(rawSuppress));
		}
	}

	return [
		"serve",
		"--host",
		SPLASH_HOST,
		"--port",
		String(port),
		"--model",
		SPLASH_MODEL_REPO,
		"--revision",
		SPLASH_MODEL_REV,
		"--draft-model",
		SPLASH_DRAFT_REPO,
		"--draft-revision",
		SPLASH_DRAFT_REV,
		...(defaultSeed !== undefined ? ["--default-seed", String(defaultSeed)] : []),
		"--verify-rows",
		verifyRows,
		"--max-context",
		String(options.contextWindow),
		...(maxMemory ? ["--max-memory", maxMemory] : []),
		...(loopAdapter ? ["--loop-adapter", loopAdapter] : []),
		...steerArgs,
		...openccArgs,
		...suppressArgs,
	];
}

function describeError(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function isPidAlive(pid: unknown): pid is number {
	if (typeof pid !== "number" || !Number.isFinite(pid) || pid <= 0) return false;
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

function formatBytes(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
	return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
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
	await mkdir(SPLASH_DIR, { recursive: true });
	await appendFile(SPLASH_LOG_FILE, text, "utf8");
}

async function execCapture(
	command: string,
	args: string[],
	timeoutMs = 2_000,
	env?: NodeJS.ProcessEnv,
): Promise<string | undefined> {
	return new Promise((resolvePromise) => {
		let stdout = "";
		let stderr = "";
		let settled = false;
		let child: ChildProcess;

		const finish = (value: string | undefined) => {
			if (settled) return;
			settled = true;
			clearTimeout(timeout);
			resolvePromise(value);
		};

		const timeout = setTimeout(() => {
			try {
				child?.kill("SIGTERM");
			} catch {}
			finish(undefined);
		}, timeoutMs);
		timeout.unref?.();

		try {
			child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"], env });
		} catch {
			finish(undefined);
			return;
		}

		child.stdout?.setEncoding("utf8");
		child.stderr?.setEncoding("utf8");
		child.stdout?.on("data", (chunk) => (stdout += chunk));
		child.stderr?.on("data", (chunk) => (stderr += chunk));
		child.on("error", () => finish(undefined));
		child.on("close", (code) => finish(code === 0 ? stdout : stdout || stderr || undefined));
	});
}

async function processArgs(pid: number): Promise<string | undefined> {
	return (await execCapture("ps", ["-p", String(pid), "-o", "args="], 2_000))?.trim();
}

async function processStart(pid: number): Promise<string | undefined> {
	return (
		(await execCapture("ps", ["-p", String(pid), "-o", "lstart="], 2_000, { ...process.env, LC_ALL: "C" }))?.trim() ||
		undefined
	);
}

async function getOwnProcessStart(): Promise<string> {
	ownProcessStart ??= (await processStart(process.pid)) ?? "unknown";
	return ownProcessStart;
}

async function findListeningPidsOnPort(port: number): Promise<number[]> {
	const output = await execCapture("lsof", ["-nP", `-tiTCP:${port}`, "-sTCP:LISTEN"], 2_000);
	const pids: number[] = [];
	const seen = new Set<number>();
	for (const line of (output ?? "").split(/\r?\n/)) {
		const pid = Number(line.trim());
		if (Number.isInteger(pid) && pid > 0 && !seen.has(pid) && isPidAlive(pid)) {
			seen.add(pid);
			pids.push(pid);
		}
	}
	return pids;
}

async function looksLikeSplashServer(pid: number): Promise<boolean> {
	const args = await processArgs(pid);
	return !!args && /(?:^|[/\s])(?:splash|launcher\.py)(?:\s|$)/.test(args);
}

async function withKamiLock<T>(fn: () => Promise<T>, cancellable = true): Promise<T> {
	await mkdir(KAMI_DIR, { recursive: true });
	const ownerFile = join(KAMI_LOCK_DIR, "pid");
	for (;;) {
		try {
			await mkdir(KAMI_LOCK_DIR);
			break;
		} catch (error: any) {
			if (error?.code !== "EEXIST") throw error;
		}
		const owner = Number((await readFile(ownerFile, "utf8").catch(() => "")).trim());
		const created = await stat(KAMI_LOCK_DIR).then(
			(info) => info.mtimeMs,
			() => 0,
		);
		const ownerGone = owner ? !isPidAlive(owner) : Date.now() - created > 10_000;
		if (ownerGone) {
			await rm(KAMI_LOCK_DIR, { recursive: true, force: true });
			continue;
		}
		if (cancellable && (runtimeDisposed || shuttingDown)) throw new Error("pi-kami startup cancelled");
		await sleep(250);
	}
	await writeFile(ownerFile, String(process.pid), "utf8");
	try {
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
		if (error?.code === "ENOENT") return [`No Splash server log yet: ${SPLASH_LOG_FILE}`];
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
		const title = `pi-kami Splash log • ${state}`;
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
	await mkdir(SPLASH_DIR, { recursive: true });
	await appendLog(`\n[${new Date().toISOString()}] ${label}: ${command} ${args.join(" ")}\n`);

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
		await removeFile(dest);
		await removeFile(stampFile);
	}

	await mkdir(dirname(dest), { recursive: true });
	const part = `${dest}.part`;
	const partStat = await stat(part).catch(() => undefined);
	if (partStat && partStat.size > size) await removeFile(part);

	onStatus?.(`downloading ${label}`);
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
	await runLogged("curl", curlArgs, cwd, `download ${label}`, {
		onStatus,
		progressPrefix: `downloading ${label}`,
	});

	const downloadedStat = await stat(part).catch(() => undefined);
	if (!downloadedStat || downloadedStat.size !== size) {
		await removeFile(part);
		throw new Error(`${label} size mismatch: expected ${size} B, got ${downloadedStat?.size ?? 0} B`);
	}
	const digest = await sha256OfFile(part);
	if (digest !== sha256) {
		await removeFile(part);
		throw new Error(`${label} SHA-256 mismatch: expected ${sha256}, got ${digest}`);
	}
	await rename(part, dest);
	const finalStat = await stat(dest);
	await writeJsonAtomic(`${dest}.sha256`, { size: finalStat.size, mtimeMs: finalStat.mtimeMs, sha256 });
}

type SplashCommand = { command: string; prefixArgs: string[]; envExtra?: NodeJS.ProcessEnv };

async function resolveSplashCommand(onStatus?: StatusCallback): Promise<SplashCommand> {
	const explicitBin = process.env.PI_KAMI_SPLASH_BIN?.trim();
	if (explicitBin) {
		const resolved = resolve(explicitBin);
		await access(resolved, constants.X_OK);
		return { command: resolved, prefixArgs: [] };
	}

	if (SPLASH_UNPINNED) {
		const version = (await execCapture("splash", ["--version"], 5_000))?.trim();
		if (version) return { command: "splash", prefixArgs: [] };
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
		};
	}
	if (await access(packagedBin, constants.X_OK).then(() => true, () => false)) {
		return { command: packagedBin, prefixArgs: [] };
	}

	if (!SPLASH_TARBALL_SHA256) {
		throw new Error(
			`Splash ${SPLASH_VERSION} release tarball is not pinned yet (awaiting upstream incoai/splash PRs #846, #998, #1032 steer_v2 CAST and #1035 --opencc release). ` +
				`Point PI_KAMI_SPLASH_BIN=/path/to/splash or set PI_KAMI_SPLASH_UNPINNED=1 to use a local Splash build.`,
		);
	}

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
		};
	}
	if (await access(packagedBin, constants.X_OK).then(() => true, () => false)) {
		return { command: packagedBin, prefixArgs: [] };
	}
	throw new Error(`Splash archive unpacked to ${SPLASH_UNPACK_DIR}, but neither launcher.py nor bin/splash was found.`);
}

async function ensureManagedAssets(onStatus?: StatusCallback): Promise<string> {
	await mkdir(SPLASH_ASSETS_DIR, { recursive: true });
	const rawSteer = process.env.PI_KAMI_STEER?.trim();
	const useDefaultSteer = rawSteer === undefined || rawSteer === "";
	const rawSuppress = process.env.PI_KAMI_SUPPRESS_TOKENS?.trim();
	const useDefaultSuppress = Boolean(rawSuppress && /^(?:1|true|yes|on|default)$/i.test(rawSuppress));

	if (useDefaultSteer) {
		for (const asset of [PINNED_ASSETS.refusalSteer, PINNED_ASSETS.castSteer]) {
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

function modelIdMatchesQwen4(id: string | undefined): boolean {
	if (!id) return false;
	const lower = id.toLowerCase();
	return lower === MODEL_ID || lower === SPLASH_MODEL_REPO.toLowerCase() || lower.includes("qwen4-35b-a3b");
}

async function probeSplashEndpoint(): Promise<SplashProbe> {
	try {
		const health = await fetch(HEALTH_URL, {
			headers: { Connection: "close" },
			signal: AbortSignal.timeout(HTTP_CHECK_TIMEOUT_MS),
		});
		if (!health.ok) return { ok: false, ready: false };
	} catch {
		return { ok: false, ready: false };
	}

	let ready = false;
	try {
		const readyRes = await fetch(READY_URL, {
			headers: { Connection: "close" },
			signal: AbortSignal.timeout(HTTP_CHECK_TIMEOUT_MS),
		});
		ready = readyRes.ok;
	} catch {
		ready = false;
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
				modelId = matched?.id ?? items[0]?.id;
				summary = items.map((item) => item.id ?? "unknown").join(", ") || "none";
			}
		}
	} catch {}

	let maxContextTokens: number | undefined;
	try {
		const statusRes = await fetch(STATUS_URL, {
			headers: { Connection: "close" },
			signal: AbortSignal.timeout(HTTP_CHECK_TIMEOUT_MS),
		});
		if (statusRes.ok) {
			const statusBody = (await statusRes.json()) as {
				capabilities?: { max_context_tokens?: number };
			};
			if (typeof statusBody?.capabilities?.max_context_tokens === "number") {
				maxContextTokens = statusBody.capabilities.max_context_tokens;
			}
		}
	} catch {}

	return { ok: true, ready, modelId, summary, maxContextTokens };
}

function isVerifiedSplashModel(probe: SplashProbe): boolean {
	return probe.ok && probe.ready && modelIdMatchesQwen4(probe.modelId);
}

async function ownedServer(): Promise<SplashServerState | undefined> {
	const state = await readJson<SplashServerState>(SPLASH_STATE_FILE);
	if (!state || state.managedBy !== MANAGED_BY) return undefined;
	if (isPidAlive(state.pid) && (await processStart(state.pid)) === state.processStart) return state;
	await removeFile(SPLASH_STATE_FILE);
	return undefined;
}

async function writeOwnLease(): Promise<void> {
	const now = Date.now();
	const lease: SplashLease = {
		managedBy: MANAGED_BY,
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
		if (
			lease.managedBy === MANAGED_BY &&
			lease.usesSplash === true &&
			isPidAlive(lease.pid) &&
			(await processStart(lease.pid)) === lease.processStart
		) {
			live++;
		} else {
			await removeFile(file);
		}
	}
	return live;
}

async function findRunningWatchdogPid(): Promise<number | undefined> {
	const output = await execCapture("ps", ["axww", "-o", "pid=,args="], 2_000);
	const invocation = `${WATCHDOG_SCRIPT_NAME} ${SPLASH_DIR}`;
	for (const line of (output ?? "").split(/\r?\n/)) {
		const match = line.trim().match(/^(\d+)\s+(.*)$/);
		if (!match) continue;
		const pid = Number(match[1]);
		const args = match[2] ?? "";
		if (pid !== process.pid && args.includes(invocation)) return pid;
	}
	return undefined;
}

async function ensureWatchdog(): Promise<void> {
	if (watchdogPid && isPidAlive(watchdogPid)) {
		const args = await processArgs(watchdogPid);
		if (args?.includes(`${WATCHDOG_SCRIPT_NAME} ${SPLASH_DIR}`)) return;
	}
	watchdogPid = undefined;

	await access(WATCHDOG_SCRIPT, constants.F_OK);
	const existing = await findRunningWatchdogPid();
	if (existing) {
		watchdogPid = existing;
		return;
	}

	await mkdir(SPLASH_DIR, { recursive: true });
	const logFd = openSync(SPLASH_LOG_FILE, "a");
	try {
		const child = spawn("/bin/sh", [WATCHDOG_SCRIPT, SPLASH_DIR], {
			detached: true,
			stdio: ["ignore", logFd, logFd],
			env: {
				...process.env,
				PI_KAMI_SPLASH_DIR: SPLASH_DIR,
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
	while (Date.now() < deadline) {
		if (child.exitCode !== null || child.signalCode !== null) {
			throw new Error(`Splash exited before becoming ready; see ${SPLASH_LOG_FILE}`);
		}
		if (runtimeDisposed || shuttingDown) throw new Error("Splash startup cancelled");
		const probe = await probeSplashEndpoint();
		if (isVerifiedSplashModel(probe)) return;
		await sleep(LOG_POLL_MS);
	}
	await stopOwnedSplash();
	throw new Error(`Splash was not ready after ${Math.round(READY_TIMEOUT_MS / 1000)}s; see ${SPLASH_LOG_FILE}`);
}

async function startSplashServer(cmd: SplashCommand, serveArgs: string[], contextWindow: number, onStatus?: StatusCallback): Promise<void> {
	await mkdir(SPLASH_DIR, { recursive: true });
	const env: NodeJS.ProcessEnv = {
		...process.env,
		...(cmd.envExtra ?? {}),
		...(process.env.PI_KAMI_SPLASH_DATA_DIR?.trim()
			? { SPLASH_DATA_DIR: resolve(process.env.PI_KAMI_SPLASH_DATA_DIR.trim()) }
			: {}),
		NO_COLOR: "1",
	};

	const fullArgs = [...cmd.prefixArgs, ...serveArgs];
	onStatus?.(`starting Splash (${MODEL_ID}, ${Math.round(contextWindow / 1024)}K ctx)`);
	await appendLog(`\n[${new Date().toISOString()}] starting Splash: ${cmd.command} ${fullArgs.join(" ")}\n`);

	const logFd = openSync(SPLASH_LOG_FILE, "a");
	let child: ChildProcess;
	try {
		child = spawn(cmd.command, fullArgs, {
			cwd: SPLASH_DIR,
			detached: true,
			stdio: ["ignore", logFd, logFd],
			env,
		});
	} finally {
		closeSync(logFd);
	}
	child.unref();
	if (!child.pid) throw new Error("Splash server process did not start");

	const now = Date.now();
	const state: SplashServerState = {
		managedBy: MANAGED_BY,
		pid: child.pid,
		processStart: (await processStart(child.pid)) ?? "unknown",
		baseUrl: API_BASE_URL,
		version: SPLASH_VERSION,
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
	if (!isVerifiedSplashModel(probe)) return false;
	if (usingExternal) return SPLASH_ALLOW_EXTERNAL;
	if (!leaseHeld) return false;
	const state = await ownedServer();
	if (!state) return false;
	const listening = await findListeningPidsOnPort(SPLASH_PORT);
	return listening.length === 0 ? true : listening.includes(state.pid);
}

async function ensureSplashReadyInner(onStatus?: StatusCallback): Promise<void> {
	const problem = SPLASH_UNPINNED ? undefined : splashHardwareProblem();
	if (problem) throw new Error(problem);

	await withKamiLock(async () => {
		const state = await ownedServer();
		const listeningPids = await findListeningPidsOnPort(SPLASH_PORT);
		const probe = listeningPids.length > 0 || !state ? await probeSplashEndpoint() : { ok: false, ready: false };

		if (SPLASH_ALLOW_EXTERNAL) {
			const isManagedState = !!(state && (listeningPids.length === 0 || listeningPids.includes(state.pid)));
			if (!isManagedState) {
				if (listeningPids.length === 0 && !probe.ok) {
					throw new Error(
						`PI_KAMI_SPLASH_EXTERNAL=1 is set, but nothing is reachable on ${BASE_URL}. ` +
							`Start your external Splash server on ${SPLASH_HOST}:${SPLASH_PORT}, or unset PI_KAMI_SPLASH_EXTERNAL.`,
					);
				}
				if (!isVerifiedSplashModel(probe)) {
					throw new Error(
						`PI_KAMI_SPLASH_EXTERNAL=1 is set, but ${API_BASE_URL}/models is not ready with ${MODEL_ID} (found ${probe.summary ?? "none"}, ready=${probe.ready}).`,
					);
				}
				usingExternal = true;
				leaseHeld = false;
				return;
			}
		}

		if (!state && (listeningPids.length > 0 || probe.ok)) {
			const pidNote = listeningPids.length > 0 ? ` (pid ${listeningPids.join(", ")})` : "";
			const maybeSplash =
				isVerifiedSplashModel(probe) ||
				(await Promise.all(listeningPids.map((pid) => looksLikeSplashServer(pid)))).some(Boolean);
			if (maybeSplash) {
				throw new Error(
					`An unowned Splash server is already listening on ${BASE_URL}${pidNote}${probe.modelId ? ` serving "${probe.modelId}"` : ""}. ` +
						`Stop it, or set PI_KAMI_SPLASH_EXTERNAL=1 to intentionally reuse an external ${MODEL_ID} server.`,
				);
			}
			throw new Error(
				`Port ${SPLASH_HOST}:${SPLASH_PORT} is already in use${pidNote}, and it is not a verified pi-kami Splash instance. ` +
					`Inspect with \`lsof -nP -iTCP:${SPLASH_PORT} -sTCP:LISTEN\`, then retry.`,
			);
		}

		const cmd = await resolveSplashCommand(onStatus);
		const assetsDir = await ensureManagedAssets(onStatus);
		const contextWindow = splashDefaultContext();
		const expectedArgs = buildSplashServeArgs({ contextWindow, assetsDir });

		if (state) {
			const argsMatch = JSON.stringify(state.args) === JSON.stringify(expectedArgs);
			const matchesOwned =
				(listeningPids.length === 0 || listeningPids.includes(state.pid)) &&
				isVerifiedSplashModel(probe) &&
				state.version === SPLASH_VERSION &&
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
					`Existing Splash server pid ${state.pid} has a different configuration while ${others} other pi session(s) still hold a lease. Quit those sessions and retry.`,
				);
			}
			onStatus?.("restarting Splash server with updated configuration");
			await stopOwnedSplash();
			const remaining = await findListeningPidsOnPort(SPLASH_PORT);
			if (remaining.length > 0) {
				throw new Error(
					`Port ${SPLASH_HOST}:${SPLASH_PORT} is still in use (pid ${remaining.join(", ")}) after stopping outdated Splash pid ${state.pid}.`,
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
	if (!SPLASH_UNPINNED && splashHardwareProblem()) return;
	const api = selectedProtocol();
	const baseUrl = api === "anthropic-messages" ? BASE_URL : API_BASE_URL;
	const contextWindow = splashDefaultContext();
	const maxTokens = advertisedMaxTokens(contextWindow);

	pi.registerProvider(PROVIDER_ID, {
		name: "Qwen4-35B-A3B (Splash local)",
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
				name: "Qwen4-35B-A3B (Splash local)",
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
				compat: {
					supportsStore: false,
					supportsReasoningEffort: true,
					maxTokensField: "max_tokens",
					thinkingFormat: "chat-template",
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
	pi.registerCommand("kami", {
		description: "Show the live Splash server log",
		handler: async (_args, ctx) => {
			const legacy = detectLegacyEnvVars();
			if (legacy.length > 0) {
				ctx.ui.notify(
					`Legacy v0.8.2 env vars detected (${legacy.join(", ")}); pi-kami v0.9 uses PI_KAMI_* (or pin @v0.8.2 for Kapitsa/ds4).`,
					"warning",
				);
			}
			if (!ctx.hasUI) {
				ctx.ui.notify(`pi-kami Splash log: ${SPLASH_LOG_FILE}`, "info");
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
	registerKamiCommand(pi);
	registerSystemOne(pi, {
		ensureReady: async () => {
			if (await splashSessionHealthy()) return;
			if (!SPLASH_UNPINNED && splashHardwareProblem(detectHostInfo())) return;
			await ensureSplashReady();
		},
	});

	pi.on("session_start", async (_event, ctx) => {
		const legacy = detectLegacyEnvVars();
		if (legacy.length > 0) {
			ctx.ui.notify(
				`Legacy v0.8.2 env vars detected (${legacy.join(", ")}); pi-kami v0.9 uses PI_KAMI_* (stay on @v0.8.2 for Kapitsa/ds4).`,
				"warning",
			);
		}
	});

	pi.on("before_agent_start", async (_event, ctx) => {
		if (!isSplashModel(ctx.model)) return;
		pendingStartupError = undefined;
		if (await splashSessionHealthy()) return;
		const notify = (message: string | undefined) => {
			if (message) ctx.ui.notify(message, "info");
		};
		try {
			await ensureSplashReady(notify);
			ctx.ui.notify("Qwen4-35B-A3B (Splash) ready", "info");
		} catch (error) {
			const err = error instanceof Error ? error : new Error(describeError(error));
			pendingStartupError = err;
			ctx.ui.notify(`Splash startup failed: ${describeError(err)}`, "error");
			throw err;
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
			ctx.ui.notify(`Splash shutdown failed: ${describeError(error)}`, "error");
		}
	});
}
