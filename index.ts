import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { execSync, spawn, spawnSync } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, constants, createReadStream, createWriteStream, openSync, writeSync } from "node:fs";
import {
	access,
	appendFile,
	lstat,
	mkdir,
	readdir,
	open as openFile,
	readFile,
	readlink,
	realpath,
	rename,
	rm,
	stat,
	symlink,
	unlink,
	writeFile,
} from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { homedir, totalmem } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const EXTENSION_DIR = dirname(fileURLToPath(import.meta.url));

const PROVIDER_ID = "ds4";
const MODEL_ID = "deepseek-v4-flash";
// Keep the historical typo for on-disk lease/state compatibility with older installs.
const MANAGED_BY = "pi-sd4-provider";

const DS4_DIR = join(homedir(), ".pi", "ds4");
const KV_DIR = join(DS4_DIR, "kv");
const SUPPORT_DIR = join(DS4_DIR, "support");
const CLIENT_DIR = join(DS4_DIR, "clients");
const LOCK_DIR = join(DS4_DIR, "lock");
const STATE_FILE = join(DS4_DIR, "server.json");
const AGENT_FILE = join(DS4_DIR, "agent.json");
const LOG_FILE = join(DS4_DIR, "log");
const LEASE_FILE = join(CLIENT_DIR, `${process.pid}.json`);
const BUILD_RECORD_FILE = join(DS4_DIR, "build.json");


// audreyt/pi-ds4 fork: pull the audreyt/ds4 main branch by default. That
// branch carries the merged DwarfStar/upstream runtime, Metal 4 M5 MPP +
// Tensor matmul fast paths, deterministic tool-call ID derivation from
// seeded requests (what makes the seed=42 traces stable end-to-end), and
// optional directional steering for contested-question framing. Override with
// DS4_SUPPORT_REPO / DS4_SUPPORT_BRANCH if you want a different ds4 build.
//
// SUPPORT_PIN is the exact audreyt/ds4 commit this version of pi-ds4 was
// tested against. On every launch, if the local support checkout exists but
// does not match the pin, the extension fetches the pin, hard-resets to it,
// and deletes the cached ds4-server binary so ensureBuilt rebuilds. This is
// what propagates ds4-server fixes to existing installs without a manual
// `rm -rf ~/.pi/ds4/support` dance. Bump this when you ship a new ds4-server
// or ds4-agent fix you want existing users to pick up. Set DS4_SUPPORT_PIN= (empty) to
// disable the pin and freeze the local checkout where it is.
const SUPPORT_REPO = process.env.DS4_SUPPORT_REPO ?? "https://github.com/audreyt/ds4";
const SUPPORT_BRANCH = process.env.DS4_SUPPORT_BRANCH ?? "main";
const SUPPORT_PIN = (process.env.DS4_SUPPORT_PIN ?? "0dff39f91721bcf3472813c6d2bebf9353df2a1a").trim();

const DOWNLOAD_SCRIPT = process.env.DS4_DOWNLOAD_SCRIPT
	? resolve(process.env.DS4_DOWNLOAD_SCRIPT)
	: join(EXTENSION_DIR, "download_model.sh");

const DS4_PORT = Number(process.env.DS4_PORT ?? 8000) || 8000;
const BASE_URL = `http://127.0.0.1:${DS4_PORT}`;
const API_BASE_URL = `${BASE_URL}/v1`;

// audreyt/ds4 serves /v1/chat/completions, /v1/responses, and /v1/messages.
// DS4_PROTOCOL picks which one Pi talks to; the watchdog and state-file
// `baseUrl` stay at API_BASE_URL because /v1/models is shared across protocols.
type ProviderProtocol = "openai-completions" | "openai-responses" | "anthropic-messages";

function selectedProtocol(): ProviderProtocol {
	const raw = process.env.DS4_PROTOCOL?.toLowerCase() ?? "openai";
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
			throw new Error(`Invalid DS4_PROTOCOL=${raw}; expected openai, openai-responses, or anthropic`);
	}
}

const PROVIDER_API = selectedProtocol();
const PROVIDER_BASE_URL = PROVIDER_API === "anthropic-messages" ? BASE_URL : API_BASE_URL;

// DS4_CONTEXT_KB sets the server context window in *kilotokens* (the only
// supported knob for context size).
//
//   Default: 128  → 128 000 tokens.
//   100 k cannot host senpi/omo's start budget: with maxTokens ≥ half the
//   window, admission reserves output 50k + compaction 16k + speculation 8k
//   + DeepSeek safety 12k + system/tools (~25k on a full omo prompt) = 112k
//   (reproduced 2026-09-27: ModelUsabilityBudgetError, 12174 short of 112174).
//   Maya-XS keeps ~107.35 GiB of weights resident under ds4's 112 GiB budget.
//   The managed path always loads the 0.9 GiB vision sidecar: 128 k fits with
//   512-row prefill on a 128 GB M5 Max. A text-only CLI can allocate 262144,
//   but that does not establish that the same window fits with vision.
//
// When raising DS4_CONTEXT_KB you should normally also raise
// DS4_KV_DISK_SPACE_MB so the on-disk KV cache can hold a full working set.
//
// Default KV disk budget is RAM-tiered when DS4_KV_DISK_SPACE_MB is unset:
//   128 GB+  → 65536 MiB (64 GB) — keeps long agent-session prefixes on disk
//              so turns reuse incremental prefill instead of re-reading ~60k+
//              tokens every time (@tjansn reported the 8 GB cap pain on long runs).
//   96–127 GB → 32768 MiB (32 GB)
//   else      → 8192 MiB (legacy 8 GB floor)
//
const CONTEXT_KB = (process.env.DS4_CONTEXT_KB ?? "128").trim();
const CTX_SIZE = /^\d+$/.test(CONTEXT_KB)
	? String(Number(CONTEXT_KB) * 1000)
	: "128000";

/** Senpi/omo start-budget: min(maxTokens, floor(ctx/2)) plus ~62k of prompt/tools/reserves. */
function advertisedMaxTokens(contextWindow: number): number {
	const senpiFixedOverhead = 64_000;
	const halfWindow = Math.floor(contextWindow * 0.5);
	const room = contextWindow - senpiFixedOverhead;
	return Math.max(16_384, Math.min(65_536, halfWindow, room));
}

function defaultKvDiskSpaceMb(): string {
	const ramGb = totalmem() / 1_000_000_000;
	if (ramGb >= 128) return "65536";
	if (ramGb >= 96) return "32768";
	return "8192";
}

const KV_DISK_SPACE_MB = process.env.DS4_KV_DISK_SPACE_MB?.trim() || defaultKvDiskSpaceMb();
// Directional steering is opt-in. V4.1 needs one f32 direction per layer at
// its own width (40 x 5120); V4 vectors (43 x 4096) do not fit it. The pinned
// engine bundles dir-steering/out/candor-v41.f32, measured at FFN 1. Set
// DS4_DIR_STEERING_FILE to a V4.1 .f32 to enable at FFN 0.5 by default;
// DS4_DIR_STEERING_FFN and DS4_DIR_STEERING_ATTN override the strengths. The
// pinned engine edits every token (prompt, thinking, answer and tool calls)
// and rejects --dir-steering-policy, so server and agent get the same flags.
//
// When enabled, keep FFN-only for tool-enabled agent runs. On V4, seeded
// OpenClaw/Codex-harness replays showed ffn=-2, attn=-0.5 can over-amplify the
// direction into DSML/tool-call leakage on long 50k+ tool prompts.
const STEERING_FILE = process.env.DS4_DIR_STEERING_FILE ?? "";
const STEERING_FFN = process.env.DS4_DIR_STEERING_FFN ?? "0.5";
const STEERING_ATTN = process.env.DS4_DIR_STEERING_ATTN ?? "0";
const STEERING_ARGS = STEERING_FILE && (Number(STEERING_FFN) !== 0 || Number(STEERING_ATTN) !== 0)
	? [
		"--dir-steering-file", STEERING_FILE,
		"--dir-steering-ffn", STEERING_FFN,
		"--dir-steering-attn", STEERING_ATTN,
	]
	: [];
const VISION_ENCODER_REL = "gguf/DeepSeek-V4.1-Flash-1017-Vision.gguf";
const SERVER_ARGS = ["--ctx", CTX_SIZE, "--kv-disk-dir", KV_DIR, "--kv-disk-space-mb", KV_DISK_SPACE_MB, "--vision", VISION_ENCODER_REL, ...STEERING_ARGS];


const REPRODUCIBLE = envFlagEnabled(process.env.DS4_REPRODUCIBLE, true);
const REPRODUCIBLE_SEED = REPRODUCIBLE ? parseReproducibleSeed(process.env.DS4_REPRODUCIBLE_SEED) : 42;
const AGENT_TOKENS = process.env.DS4_AGENT_TOKENS?.trim() || "50000";

const HEARTBEAT_MS = 10_000;
const LEASE_TTL_MS = 45_000;
const LOCK_STALE_MS = 60_000;
const LOCK_TIMEOUT_MS = 30_000;
const STARTUP_LOCK_TIMEOUT_MS = 24 * 60 * 60_000;
const READY_TIMEOUT_MS = Number(process.env.DS4_READY_TIMEOUT_MS ?? 10 * 60_000);
const HTTP_CHECK_TIMEOUT_MS = 1_500;
const SHUTDOWN_GRACE_MS = 60_000;
const LOG_TAIL_BYTES = 256 * 1024;
const LOG_MAX_LINES = 2_000;
const LOG_POLL_MS = 1_000;
const WATCHDOG_POLL_MS = 2_000;
const PROGRESS_NOTIFY_MS = 750;
const PROGRESS_MAX_CHARS = 160;

// pi-ds4 runs DeepSeek V4.1 Flash 1017 Maya-XS abliterated from
// audreyt/DeepSeek-V4.1-Flash-Abliterated-GGUF (365.7 GB file: ~107.35 GiB of
// weights resident on Metal, Engram tables read from disk) with the 1017
// vision sidecar. Historical "q1" selectors also resolve to this release's pin.
type ModelQuant = "maya-xs";

type ServerState = {
	managedBy: string;
	pid: number;
	baseUrl: string;
	cwd: string;
	binary: string;
	args: string[];
	startedAt: number;
	startedAtIso: string;
	stopping?: boolean;
	stoppingAt?: number;
	stoppingAtIso?: string;
};

type Lease = {
	managedBy: string;
	usesDs4: true;
	pid: number;
	processStart: string;
	cwd: string;
	startedAt: number;
	updatedAt: number;
	updatedAtIso: string;
};

type AgentRunState = {
	managedBy: string;
	pid: number;
	processStart: string;
	cwd: string;
	startedAt: number;
	startedAtIso: string;
};

type StatusCallback = (message: string | undefined) => void;
type RunLoggedOptions = { onStatus?: StatusCallback; progressPrefix?: string; env?: NodeJS.ProcessEnv };

type LogTui = { terminal: { rows: number }; requestRender: (force?: boolean) => void };
type ForegroundTui = LogTui & { start: () => void; stop: () => void };
type LogTheme = { fg: (color: any, text: string) => string };
type Component = { render(width: number): string[]; handleInput?(data: string): void; invalidate(): void };

const WATCHDOG_SCRIPT_NAME = "ds4-watchdog.sh";
const WATCHDOG_SCRIPT = process.env.DS4_WATCHDOG_SCRIPT
	? resolve(process.env.DS4_WATCHDOG_SCRIPT)
	: join(EXTENSION_DIR, WATCHDOG_SCRIPT_NAME);

let heartbeat: ReturnType<typeof setInterval> | undefined;
let startupPromise: Promise<void> | undefined;
let activeSetupChild: ChildProcess | undefined;
let resolvedRuntimeDir: string | undefined;
let leaseStartedAt = Date.now();
let ownProcessStart: string | undefined;
let leaseActive = false;
let watchdogPid: number | undefined;
let legacyWatchdogsCleaned = false;
let runtimeDisposed = false;
let shuttingDown = false;
let writeSeq = 0;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function envFlagEnabled(value: string | undefined, defaultValue: boolean): boolean {
	if (value === undefined || value.trim() === "") return defaultValue;
	return !/^(?:0|false|no|off)$/i.test(value.trim());
}

function parseReproducibleSeed(value: string | undefined): number {
	const raw = value?.trim() || "42";
	if (!/^\d+$/.test(raw)) throw new Error(`DS4_REPRODUCIBLE_SEED must be a positive integer, got ${raw}`);
	const seed = Number(raw);
	if (!Number.isSafeInteger(seed) || seed < 1) {
		throw new Error(`DS4_REPRODUCIBLE_SEED must be a positive safe integer, got ${raw}`);
	}
	return seed;
}

function isProviderPayload(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parsePayloadSeed(value: unknown): number | undefined {
	if (typeof value === "number" && Number.isFinite(value)) return Math.trunc(value);
	if (typeof value === "string" && /^-?\d+(?:\.0+)?$/.test(value.trim())) return Math.trunc(Number(value));
	return undefined;
}

function withReproducibleSeed(payload: unknown): unknown | undefined {
	if (!REPRODUCIBLE || !isProviderPayload(payload)) return undefined;
	const payloadSeed = parsePayloadSeed(payload.seed);
	if (payloadSeed !== undefined && payloadSeed >= 1) {
		return payload.seed === payloadSeed ? undefined : { ...payload, seed: payloadSeed };
	}
	return { ...payload, seed: REPRODUCIBLE_SEED };
}

function describeError(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function isLockTimeout(error: unknown): boolean {
	return describeError(error).includes("Timed out waiting for ds4 lifecycle lock");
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

function shellQuote(value: string): string {
	return /^[A-Za-z0-9_./:=+-]+$/.test(value) ? value : `'${value.replace(/'/g, `'\\''`)}'`;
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

function selectedModelQuant(): ModelQuant {
	const forcedRaw = process.env.DS4_MODEL_QUANT?.toLowerCase();
	const forced = forcedRaw === "preferred" || forcedRaw === "q1" || forcedRaw === "ds41f-q1-abliterated" ? "maya-xs" : forcedRaw;
	if (forced && forced !== "maya-xs") {
		throw new Error(
			`DS4_MODEL_QUANT=${forcedRaw} not supported; this extension automates DeepSeek V4.1 Flash 1017 Maya-XS abliterated (selector maya-xs, aliases q1 and preferred) plus its vision sidecar. Unset DS4_MODEL_QUANT or set it to maya-xs. To run another GGUF, start ds4-server directly.`,
		);
	}

	// ds4 runs these IQ1_S experts only on Metal; CUDA and
	// ROCm refuse the file at open, after a 366 GB download.
	if (process.platform !== "darwin") {
		throw new Error(
			"DeepSeek V4.1 Flash Maya-XS runs only on Apple Silicon (Metal). On Linux CUDA/ROCm hosts use pi-ds4 v0.6.1, or bring your own GGUF and ds4-server via DS4_RUNTIME_DIR.",
		);
	}

	// A 128 GB Mac reports about 137 GB here; 96 GB Macs report about 103 GB.
	// Messages print the binary size, the figure Apple sells.
	const ramGb = totalmem() / 1_000_000_000;
	const soldGb = Math.round(totalmem() / 2 ** 30);
	if (ramGb < 128) {
		throw new Error(
			`DeepSeek V4.1 Flash Maya-XS keeps ~107.35 GiB of weights resident and needs a 128 GB Mac; this Mac has ${soldGb} GB. ${smallMacAlternative() || "Use"} pi-ds4 v0.6.1 for the smaller V4 Vision-Exp IQ2 on 96 GB Macs.`,
		);
	}
	// ds4 caps its V4.1 budget at Metal's recommended working set, which a
	// 128 GB Mac leaves at about 107.5 GiB unless iogpu.wired_limit_mb is set:
	// less than Maya-XS plus the vision sidecar need. 114688 MiB matches ds4's own
	// 112 GiB cap. Macs with more memory default above that.
	const WIRED_LIMIT_MB = 114_688;
	if (ramGb < 160 && readIogpuWiredLimitMb() < WIRED_LIMIT_MB) {
		throw new Error(
			`This Mac has ${soldGb} GB of unified memory. Raise Metal's wired-memory ceiling first so the ~107.35 GiB V4.1 Flash Maya-XS and its vision sidecar fit ds4's 112 GiB budget. Run:\n\n  sudo sysctl iogpu.wired_limit_mb=${WIRED_LIMIT_MB}\n\nTo persist across reboots:\n\n  echo 'iogpu.wired_limit_mb=${WIRED_LIMIT_MB}' | sudo tee -a /etc/sysctl.conf\n\nThen re-run this command.`,
		);
	}
	return "maya-xs";
}

function readIogpuWiredLimitMb(): number {
	try {
		const out = execSync("sysctl -n iogpu.wired_limit_mb", {
			encoding: "utf8",
			stdio: ["ignore", "pipe", "ignore"],
		}).trim();
		return Number.parseInt(out, 10) || 0;
	} catch {
		return 0;
	}
}

async function ensureDirs(): Promise<void> {
	await mkdir(CLIENT_DIR, { recursive: true });
	await mkdir(KV_DIR, { recursive: true });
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
	await mkdir(DS4_DIR, { recursive: true });
	await appendFile(LOG_FILE, text, "utf8");
}

function formatBytes(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
	return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

async function readLogTail(): Promise<string[]> {
	try {
		const info = await stat(LOG_FILE);
		if (!info.isFile()) return [`${LOG_FILE} exists but is not a file`];

		const bytes = Math.min(info.size, LOG_TAIL_BYTES);
		const buffer = Buffer.alloc(bytes);
		const file = await openFile(LOG_FILE, "r");
		try {
			await file.read(buffer, 0, bytes, info.size - bytes);
		} finally {
			await file.close();
		}

		let text = stripAnsi(buffer.toString("utf8")).replace(/\r\n/g, "\n").replace(/\r/g, "\n");
		if (info.size > bytes) {
			const firstNewline = text.indexOf("\n");
			if (firstNewline >= 0) text = text.slice(firstNewline + 1);
			text = `[showing last ${formatBytes(bytes)} of ${formatBytes(info.size)} from ${LOG_FILE}]\n${text}`;
		}

		const lines = text.split("\n");
		if (lines.at(-1) === "") lines.pop();
		return lines.slice(-LOG_MAX_LINES);
	} catch (error: any) {
		if (error?.code === "ENOENT") return [`No ds4 log yet: ${LOG_FILE}`];
		return [`Failed to read ${LOG_FILE}: ${describeError(error)}`];
	}
}

class Ds4LogViewer implements Component {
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
		this.scrollFromBottom = Math.max(0, Math.min(this.scrollFromBottom, Math.max(0, this.lines.length - this.bodyHeight())));
	}

	handleInput(data: string): void {
		const page = Math.max(1, this.bodyHeight() - 2);
		if (isKey(data, "escape") || data === "q") {
			this.done();
			return;
		}
		if (isKey(data, "up") || data === "k") this.scrollFromBottom++;
		else if (isKey(data, "down") || data === "j") this.scrollFromBottom--;
		else if (isKey(data, "home")) this.scrollFromBottom = this.lines.length;
		else if (isKey(data, "end")) this.scrollFromBottom = 0;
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
		const title = `ds4 log • ${state}`;
		const help = `↑↓ scroll • Pg page • End live • q/Esc close • ${LOG_FILE}`;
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

async function execCapture(command: string, args: string[], timeoutMs = 2_000, env?: NodeJS.ProcessEnv): Promise<string | undefined> {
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
	// LC_ALL=C: GNU procps localizes lstart; BSD ps does not. Force a stable
	// locale so the value written into the lease file under one LANG/LC_TIME
	// still compares equal when re-read under another. Mirrors the same fix in
	// ds4-watchdog.sh process_start().
	return (await execCapture("ps", ["-p", String(pid), "-o", "lstart="], 2_000, { ...process.env, LC_ALL: "C" }))?.trim() || undefined;
}

async function getOwnProcessStart(): Promise<string> {
	ownProcessStart ??= (await processStart(process.pid)) ?? "unknown";
	return ownProcessStart;
}

async function isLeaseForLiveProcess(lease: Lease | undefined): Promise<boolean> {
	if (!lease || lease.managedBy !== MANAGED_BY || lease.usesDs4 !== true) return false;
	if (!isPidAlive(lease.pid)) return false;
	if (!lease.processStart) return false;
	const currentStart = await processStart(lease.pid);
	return currentStart === lease.processStart;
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

async function looksLikeDs4Server(pid: number): Promise<boolean> {
	const args = await processArgs(pid);
	return !!args && /(^|[/\s])ds4-server(\s|$)/.test(args);
}

async function findListeningDs4ServerPid(): Promise<number | undefined> {
	for (const pid of await findListeningPidsOnPort(DS4_PORT)) {
		if (await looksLikeDs4Server(pid)) return pid;
	}
	return undefined;
}

async function resolveWatchdogScript(): Promise<string> {
	try {
		await access(WATCHDOG_SCRIPT, constants.F_OK);
		return WATCHDOG_SCRIPT;
	} catch {
		throw new Error(`Cannot find bundled ${WATCHDOG_SCRIPT_NAME} at ${WATCHDOG_SCRIPT}`);
	}
}

async function cleanupLegacyWatchdogStateFiles(): Promise<void> {
	const entries = await readdir(DS4_DIR).catch(() => [] as string[]);
	await Promise.all(
		entries
			.filter((entry) => /^watchdog(?:-\d+)?\.json$/.test(entry))
			.map((entry) => removeFile(join(DS4_DIR, entry)).catch(() => {})),
	);
}

async function cleanupOldNodeWatchdogs(): Promise<void> {
	const output = await execCapture("ps", ["axww", "-o", "pid=,args="], 2_000);
	for (const line of (output ?? "").split(/\r?\n/)) {
		const match = line.trim().match(/^(\d+)\s+(.*)$/);
		if (!match) continue;
		const pid = Number(match[1]);
		const args = match[2] ?? "";
		if (pid === process.pid || !args.includes("node -e") || !args.includes("ds4-watchdog")) continue;
		try {
			process.kill(pid, "SIGTERM");
			await appendLog(`[${new Date().toISOString()}] stopped old node ds4-watchdog pid=${pid}\n`);
		} catch {}
	}
	await cleanupLegacyWatchdogStateFiles();
}

async function findRunningWatchdogPid(): Promise<number | undefined> {
	const output = await execCapture("ps", ["axww", "-o", "pid=,args="], 2_000);
	const invocation = `${WATCHDOG_SCRIPT_NAME} ${DS4_DIR}`;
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
	// Re-verify watchdog liveness instead of trusting a latched flag: ds4-watchdog.sh
	// exits cleanly when all leases are removed (e.g. during /ds4-agent), so returning
	// to chat must respawn it when needed.
	if (watchdogPid && isPidAlive(watchdogPid)) {
		const args = await processArgs(watchdogPid);
		if (args?.includes(`${WATCHDOG_SCRIPT_NAME} ${DS4_DIR}`)) return;
	}
	watchdogPid = undefined;

	await mkdir(DS4_DIR, { recursive: true });
	if (!legacyWatchdogsCleaned) {
		await cleanupOldNodeWatchdogs();
		legacyWatchdogsCleaned = true;
	}
	const watchdogScript = await resolveWatchdogScript();

	const existingPid = await findRunningWatchdogPid();
	if (existingPid) {
		watchdogPid = existingPid;
		return;
	}

	const logFd = openSync(LOG_FILE, "a");
	try {
		const child = spawn("/bin/sh", [watchdogScript, DS4_DIR], {
			detached: true,
			stdio: ["ignore", logFd, logFd],
			env: {
				...process.env,
				DS4_DIR,
				DS4_CLIENT_DIR: CLIENT_DIR,
				DS4_STATE_FILE: STATE_FILE,
				DS4_LOG_FILE: LOG_FILE,
				DS4_BASE_URL: API_BASE_URL,
				DS4_LEASE_TTL_S: String(Math.ceil(LEASE_TTL_MS / 1000)),
				DS4_WATCHDOG_POLL_S: String(Math.max(1, Math.ceil(WATCHDOG_POLL_MS / 1000))),
				DS4_SHUTDOWN_GRACE_S: String(Math.ceil(SHUTDOWN_GRACE_MS / 1000)),
			},
		});
		child.unref();
		watchdogPid = child.pid;
	} finally {
		closeSync(logFd);
	}
}

async function writeAdoptedServerStateLocked(pid: number): Promise<void> {
	const args = await processArgs(pid);
	const now = Date.now();
	const binary = args?.split(/\s+/, 1)[0] || "ds4-server";
	const state: ServerState = {
		managedBy: MANAGED_BY,
		pid,
		baseUrl: API_BASE_URL,
		cwd: SUPPORT_DIR,
		binary,
		args: args ? [args] : [],
		startedAt: now,
		startedAtIso: new Date(now).toISOString(),
	};
	await writeJsonAtomic(STATE_FILE, state);
	await appendLog(`\n[${new Date().toISOString()}] adopted existing ds4-server pid=${pid}\n`);
}

function formatCurlProgress(line: string): string | undefined {
	const fields = line.trim().split(/\s+/);
	if (fields.length < 12) return undefined;
	if (!/^\d+(?:\.\d+)?$/.test(fields[0]) || !/^\d+(?:\.\d+)?$/.test(fields[2])) return undefined;

	const total = fields[1];
	const percent = fields[2];
	const received = fields[3];
	const left = fields[10];
	const speed = fields[11];
	if (!total || !received) return undefined;

	const details = [`${percent}%`];
	if (speed && speed !== "0") details.push(`${speed}/s`);
	if (left && left !== "--:--:--") details.push(`${left} left`);
	return `${received} / ${total} (${details.join(", ")})`;
}

function compactProgressLine(rawLine: string): string | undefined {
	let line = stripAnsi(rawLine)
		.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "")
		.replace(/\s+/g, " ")
		.trim();
	if (!line) return undefined;
	if (/^% Total\b/.test(line) || /^Dload\s+Upload\b/.test(line)) return undefined;

	line = formatCurlProgress(line) ?? line;
	if (line.length > PROGRESS_MAX_CHARS) line = `${line.slice(0, PROGRESS_MAX_CHARS - 1)}…`;
	return line;
}

function createProgressReporter(prefix: string, onStatus?: StatusCallback) {
	let lineBuffer = "";
	let latest: string | undefined;
	let emitted: string | undefined;
	let lastEmit = 0;

	const maybeEmit = (force = false) => {
		if (!onStatus || !latest || latest === emitted) return;
		const now = Date.now();
		if (!force && now - lastEmit < PROGRESS_NOTIFY_MS) return;
		emitted = latest;
		lastEmit = now;
		onStatus(`${prefix}: ${latest}`);
	};

	const processLine = (line: string) => {
		const progress = compactProgressLine(line);
		if (!progress) return;
		latest = progress;
		maybeEmit(false);
	};

	const onChunk = (chunk: Buffer | string) => {
		const text = chunk.toString();
		let start = 0;
		for (let i = 0; i < text.length; i++) {
			const ch = text[i];
			if (ch !== "\r" && ch !== "\n") continue;
			processLine(lineBuffer + text.slice(start, i));
			lineBuffer = "";
			if (ch === "\r" && text[i + 1] === "\n") i++;
			start = i + 1;
		}
		lineBuffer += text.slice(start);

		// Some progress renderers (notably tqdm / huggingface-cli) write "\r" before
		// the replacement text instead of after it.  If we wait for the next CR we are
		// always one update behind, and if no next update arrives the UI is stuck on
		// the previous human line ("Downloading ...").  Treat the current unterminated
		// buffer as the latest progress too, but keep buffering it for the final line.
		if (lineBuffer) processLine(lineBuffer);

		if (lineBuffer.length > 4096) {
			lineBuffer = "";
		}
	};

	const flush = () => {
		if (lineBuffer) {
			processLine(lineBuffer);
			lineBuffer = "";
		}
		maybeEmit(true);
	};

	return { onChunk, flush };
}

async function runLogged(command: string, args: string[], cwd: string, label: string, options: RunLoggedOptions = {}): Promise<void> {
	if (runtimeDisposed || shuttingDown) throw new Error(`${label} cancelled`);

	await appendLog(`\n[${new Date().toISOString()}] ${label}\n$ ${[command, ...args].map(shellQuote).join(" ")}\n`);

	const logFd = openSync(LOG_FILE, "a");
	const progress = options.progressPrefix ? createProgressReporter(options.progressPrefix, options.onStatus) : undefined;
	let closed = false;
	const writeLogChunk = (chunk: Buffer | string) => {
		if (closed) return;
		try {
			if (typeof chunk === "string") writeSync(logFd, chunk);
			else writeSync(logFd, chunk);
		} catch {}
	};
	const closeLog = () => {
		if (!closed) {
			closed = true;
			closeSync(logFd);
		}
	};

	await new Promise<void>((resolvePromise, reject) => {
		let child: ChildProcess;
		try {
			child = spawn(command, args, {
				cwd,
				detached: process.platform !== "win32",
				stdio: ["ignore", "pipe", "pipe"],
				env: options.env ?? process.env,
			});
		} catch (error) {
			progress?.flush();
			closeLog();
			reject(error);
			return;
		}

		activeSetupChild = child;
		const handleOutput = (chunk: Buffer) => {
			writeLogChunk(chunk);
			progress?.onChunk(chunk);
		};
		child.stdout?.on("data", handleOutput);
		child.stderr?.on("data", handleOutput);

		const finish = (error?: Error) => {
			if (activeSetupChild === child) activeSetupChild = undefined;
			progress?.flush();
			closeLog();
			if (error) reject(error);
			else resolvePromise();
		};

		child.on("error", (error) => finish(error));
		child.on("close", (code, signal) => {
			if (runtimeDisposed || shuttingDown) {
				finish(new Error(`${label} cancelled`));
			} else if (code === 0) {
				finish();
			} else {
				finish(new Error(`${label} failed (${signal ? `signal ${signal}` : `exit ${code}`}); see ${LOG_FILE}`));
			}
		});
	});
}

function killActiveSetupChild(): void {
	const child = activeSetupChild;
	if (!child?.pid) return;
	try {
		process.kill(process.platform === "win32" ? child.pid : -child.pid, "SIGTERM");
	} catch {}
}

async function isDs4Checkout(dir: string): Promise<boolean> {
	try {
		await Promise.all([
			access(join(dir, "download_model.sh"), constants.F_OK),
			access(join(dir, "Makefile"), constants.F_OK),
			access(join(dir, "ds4_server.c"), constants.F_OK),
		]);
		return true;
	} catch {
		return false;
	}
}

function gitHead(dir: string): string | null {
	try {
		return execSync("git rev-parse HEAD", {
			cwd: dir,
			encoding: "utf8",
			stdio: ["ignore", "pipe", "ignore"],
		}).trim();
	} catch {
		return null;
	}
}

function gitHasLocalChanges(dir: string): boolean {
	try {
		const out = execSync("git status --porcelain", {
			cwd: dir,
			encoding: "utf8",
			stdio: ["ignore", "pipe", "ignore"],
		});
		return out.trim().length > 0;
	} catch {
		return false;
	}
}

// Bring the local support checkout to SUPPORT_PIN. Skipped when:
//   - SUPPORT_PIN is empty (user disabled pin enforcement),
//   - SUPPORT_DIR is a symlink (dev setup pointing at a working tree),
//   - DS4_SUPPORT_REPO or DS4_SUPPORT_BRANCH is set in env (user wants a
//     different upstream than we ship by default),
//   - HEAD already matches the pin.
// Refuses (throws) if the working tree has uncommitted changes — silently
// `git reset --hard` would clobber the user's in-progress work.
async function syncToSupportPin(dir: string, onStatus?: StatusCallback): Promise<void> {
	if (!SUPPORT_PIN) return;
	if (process.env.DS4_SUPPORT_REPO || process.env.DS4_SUPPORT_BRANCH) return;
	let linkStat;
	try {
		linkStat = await lstat(dir);
	} catch {
		return;
	}
	if (linkStat.isSymbolicLink()) return;
	const head = gitHead(dir);
	if (!head || head === SUPPORT_PIN) return;
	if (gitHasLocalChanges(dir)) {
		throw new Error(
			`${dir} has uncommitted changes; refusing to update to pinned ds4 commit ${SUPPORT_PIN.slice(0, 12)}. ` +
				`Stash/commit those changes, remove the directory, or set DS4_SUPPORT_PIN= to disable the pin.`,
		);
	}
	onStatus?.(`updating ds4 support checkout to ${SUPPORT_PIN.slice(0, 12)}`);
	await runLogged("git", ["fetch", "--depth", "1", "origin", SUPPORT_PIN], dir, "fetch ds4 pin", { onStatus });
	await runLogged("git", ["reset", "--hard", SUPPORT_PIN], dir, "reset ds4 to pin", { onStatus });
	// stale binaries must go so ensureBuilt / ensureAgentBuilt rebuild against the new source
	await Promise.all([
		rm(join(dir, "ds4-server"), { force: true }),
		rm(join(dir, "ds4-agent"), { force: true }),
	]);
}

async function ensureSupportCheckout(onStatus?: StatusCallback): Promise<string> {
	if (!(await isDs4Checkout(SUPPORT_DIR))) {
		try {
			await stat(SUPPORT_DIR);
			throw new Error(`${SUPPORT_DIR} exists but does not look like a ds4 checkout`);
		} catch (error: any) {
			if (error?.code !== "ENOENT") throw error;
		}

		onStatus?.("cloning ds4 support checkout");
		await mkdir(DS4_DIR, { recursive: true });
		await runLogged(
			"git",
			["clone", "--progress", "--branch", SUPPORT_BRANCH, "--single-branch", "--depth", "1", SUPPORT_REPO, SUPPORT_DIR],
			DS4_DIR,
			"clone ds4 support checkout",
			{ onStatus, progressPrefix: "cloning ds4 support checkout" },
		);

		if (!(await isDs4Checkout(SUPPORT_DIR))) {
			throw new Error(`Cloned ${SUPPORT_REPO} but ${SUPPORT_DIR} does not look like a ds4 checkout`);
		}
	}

	await syncToSupportPin(SUPPORT_DIR, onStatus);

	try {
		return await realpath(SUPPORT_DIR);
	} catch {
		return SUPPORT_DIR;
	}
}

async function resolveRuntimeDirLocked(onStatus?: StatusCallback): Promise<string> {
	if (resolvedRuntimeDir) return resolvedRuntimeDir;

	const forced = process.env.DS4_RUNTIME_DIR;
	if (forced) {
		const dir = resolve(forced);
		if (!(await isDs4Checkout(dir))) throw new Error(`DS4_RUNTIME_DIR=${dir} is not a ds4 checkout`);
		resolvedRuntimeDir = dir;
		return dir;
	}

	resolvedRuntimeDir = await ensureSupportCheckout(onStatus);
	return resolvedRuntimeDir;
}

type BuildPlan = {
	/** Stable key recorded in build.json so a later different plan forces clean. */
	key: string;
	/** make argv after the program name, e.g. ["ds4-server"] or ["cuda-spark"]. */
	makeArgs: string[];
	/** Human label for status/log lines. */
	label: string;
	/** Backend family for smoke policy. */
	backend: "metal" | "cuda" | "rocm" | "cpu";
	/** True when the Makefile target builds the whole binary suite (server+agent+...). */
	buildsSuite: boolean;
	/** Optional diagnostic detail (compute cap, override source). */
	detail?: string;
};

type BuildRecord = {
	key: string;
	makeArgs: string[];
	label: string;
	backend: string;
	platform: string;
	pin: string;
	builtAt: string;
	detail?: string;
	smoke?: {
		passedAt: string;
		contentPreview: string;
	};
};

function normalizeCudaArchToken(raw: string): string {
	const t = raw.trim().toLowerCase().replace(/^sm_/, "").replace(/\./g, "");
	if (!t) return "";
	if (/^\d+a?$/.test(t)) return `sm_${t}`;
	return raw.trim();
}

function computeCapToSm(cap: string): string | undefined {
	const m = cap.trim().match(/^(\d+)\.(\d+)(a)?$/i);
	if (!m) return undefined;
	return `sm_${m[1]}${m[2]}${m[3] ? "a" : ""}`;
}

function commandExists(bin: string): boolean {
	try {
		const result = spawnSync("sh", ["-c", `command -v ${shellQuote(bin)} >/dev/null 2>&1`], {
			stdio: "ignore",
		});
		return result.status === 0;
	} catch {
		return false;
	}
}

async function detectNvidiaComputeCaps(): Promise<{ caps: string[]; names: string[]; error?: string }> {
	const capOut = await execCapture(
		"nvidia-smi",
		["--query-gpu=compute_cap", "--format=csv,noheader"],
		5_000,
	);
	const nameOut = await execCapture(
		"nvidia-smi",
		["--query-gpu=name", "--format=csv,noheader"],
		5_000,
	);
	if (capOut === undefined && nameOut === undefined) {
		return { caps: [], names: [], error: "nvidia-smi not available or failed" };
	}
	const caps = (capOut ?? "")
		.split(/\r?\n/)
		.map((l) => l.trim())
		.filter(Boolean);
	const names = (nameOut ?? "")
		.split(/\r?\n/)
		.map((l) => l.trim())
		.filter(Boolean);
	return { caps, names };
}

function isSparkFamily(cap: string | undefined, name: string | undefined): boolean {
	const sm = cap ? computeCapToSm(cap) : undefined;
	if (sm === "sm_121" || sm === "sm_121a") return true;
	if (name && /gb10|dgx\s*spark|spark/i.test(name)) return true;
	return false;
}

async function resolveBuildPlan(): Promise<BuildPlan> {
	const overrideTarget = process.env.DS4_BUILD_TARGET?.trim();
	if (overrideTarget) {
		const parts = overrideTarget.split(/\s+/).filter(Boolean);
		const backend: BuildPlan["backend"] =
			/strix|rocm/i.test(overrideTarget) ? "rocm"
			: /cpu/i.test(overrideTarget) ? "cpu"
			: process.platform === "darwin" ? "metal"
			: "cuda";
		return {
			key: `override:${parts.join(" ")}`,
			makeArgs: parts,
			label: `override ${parts.join(" ")}`,
			backend,
			buildsSuite: !["ds4-server", "ds4-agent", "ds4", "ds4-bench", "ds4-eval"].includes(parts[0] ?? ""),
			detail: "DS4_BUILD_TARGET",
		};
	}

	const backendForce = process.env.DS4_BACKEND?.trim().toLowerCase();
	if (backendForce === "metal") {
		if (process.platform !== "darwin") {
			throw new Error("DS4_BACKEND=metal requires macOS (Darwin)");
		}
		return {
			key: "metal:ds4-server",
			makeArgs: ["ds4-server"],
			label: "Metal ds4-server",
			backend: "metal",
			buildsSuite: false,
		};
	}
	if (backendForce === "cpu") {
		return {
			key: "cpu",
			makeArgs: ["cpu"],
			label: "CPU-only suite",
			backend: "cpu",
			buildsSuite: true,
			detail: "DS4_BACKEND=cpu",
		};
	}
	if (backendForce === "rocm" || backendForce === "strix-halo") {
		return {
			key: "rocm:strix-halo",
			makeArgs: ["strix-halo"],
			label: "ROCm strix-halo",
			backend: "rocm",
			buildsSuite: true,
			detail: "DS4_BACKEND",
		};
	}

	if (process.platform === "darwin") {
		// Default Darwin path is Metal. Explicit non-metal backends already handled above (cpu)
		// or rejected here.
		if (backendForce && backendForce !== "metal") {
			throw new Error(`DS4_BACKEND=${backendForce} is not supported on macOS; use metal (default) or cpu`);
		}
		return {
			key: "metal:ds4-server",
			makeArgs: ["ds4-server"],
			label: "Metal ds4-server",
			backend: "metal",
			buildsSuite: false,
		};
	}

	// Non-Darwin (and explicit cuda backend).
	if (backendForce === "cuda" || !backendForce) {
		const archOverride = process.env.DS4_CUDA_ARCH?.trim();
		if (archOverride) {
			const arch = normalizeCudaArchToken(archOverride);
			if (arch === "sm_121" || arch === "sm_121a") {
				return {
					key: "cuda:cuda-spark",
					makeArgs: ["cuda-spark"],
					label: "CUDA cuda-spark (sm_121)",
					backend: "cuda",
					buildsSuite: true,
					detail: `DS4_CUDA_ARCH=${archOverride}`,
				};
			}
			if (arch === "native") {
				return {
					key: "cuda:cuda-generic",
					makeArgs: ["cuda-generic"],
					label: "CUDA cuda-generic (native)",
					backend: "cuda",
					buildsSuite: true,
					detail: `DS4_CUDA_ARCH=${archOverride}`,
				};
			}
			return {
				key: `cuda:cuda:${arch}`,
				makeArgs: ["cuda", `CUDA_ARCH=${arch}`],
				label: `CUDA cuda CUDA_ARCH=${arch}`,
				backend: "cuda",
				buildsSuite: true,
				detail: `DS4_CUDA_ARCH=${archOverride}`,
			};
		}

		const { caps, names, error } = await detectNvidiaComputeCaps();
		if (error || caps.length === 0) {
			// ROCm fallback only when no NVIDIA device is visible and hipcc exists.
			if (!backendForce && commandExists("hipcc")) {
				return {
					key: "rocm:strix-halo",
					makeArgs: ["strix-halo"],
					label: "ROCm strix-halo",
					backend: "rocm",
					buildsSuite: true,
					detail: "no NVIDIA GPU; hipcc present",
				};
			}
			if (envFlagEnabled(process.env.DS4_ALLOW_CPU, false)) {
				return {
					key: "cpu",
					makeArgs: ["cpu"],
					label: "CPU-only suite",
					backend: "cpu",
					buildsSuite: true,
					detail: "DS4_ALLOW_CPU=1 (no NVIDIA GPU detected)",
				};
			}
			throw new Error(
				`Cannot select a CUDA build target: ${error ?? "no compute_cap from nvidia-smi"}. ` +
					`Refusing bare make ds4-server on Linux (that path omits CUDA_ARCH and can produce a runnable binary with empty/degenerate generations). ` +
					`Fix: install/driver so nvidia-smi works, or set DS4_CUDA_ARCH=sm_XX, or DS4_BUILD_TARGET=cuda-spark|cuda-generic|strix-halo, or DS4_ALLOW_CPU=1. ` +
					`Available ds4 Makefile targets: make cuda-spark (GB10/sm_121), make cuda CUDA_ARCH=sm_N, make cuda-generic, make strix-halo, make cpu.`,
			);
		}

		const uniqueCaps = [...new Set(caps)];
		if (uniqueCaps.length > 1) {
			throw new Error(
				`Multiple distinct NVIDIA compute capabilities detected (${uniqueCaps.join(", ")}). ` +
					`Set DS4_CUDA_ARCH=sm_XX (or CUDA_VISIBLE_DEVICES to a single GPU) so the build target is unambiguous. ` +
					`Refusing a generic build.`,
			);
		}

		const cap = uniqueCaps[0]!;
		const name = names[0];
		const sm = computeCapToSm(cap);
		if (isSparkFamily(cap, name)) {
			return {
				key: "cuda:cuda-spark",
				makeArgs: ["cuda-spark"],
				label: "CUDA cuda-spark (sm_121)",
				backend: "cuda",
				buildsSuite: true,
				detail: `compute_cap=${cap}${name ? ` name=${name}` : ""}`,
			};
		}
		if (!sm) {
			throw new Error(
				`Unrecognized NVIDIA compute capability "${cap}"${name ? ` (${name})` : ""}. ` +
					`Set DS4_CUDA_ARCH explicitly (e.g. sm_90) or DS4_BUILD_TARGET=cuda-generic if you accept nvcc -arch=native. ` +
					`Refusing bare make ds4-server.`,
			);
		}

		// Known cap → explicit Makefile cuda target. Prefer product aliases when they exist.
		if (sm === "sm_121" || sm === "sm_121a") {
			return {
				key: "cuda:cuda-spark",
				makeArgs: ["cuda-spark"],
				label: "CUDA cuda-spark (sm_121)",
				backend: "cuda",
				buildsSuite: true,
				detail: `compute_cap=${cap}`,
			};
		}

		// cuda-generic (native) only when explicitly allowed — never the silent default.
		if (envFlagEnabled(process.env.DS4_CUDA_ALLOW_NATIVE, false)) {
			return {
				key: "cuda:cuda-generic",
				makeArgs: ["cuda-generic"],
				label: "CUDA cuda-generic (native)",
				backend: "cuda",
				buildsSuite: true,
				detail: `DS4_CUDA_ALLOW_NATIVE=1; detected compute_cap=${cap}`,
			};
		}

		return {
			key: `cuda:cuda:${sm}`,
			makeArgs: ["cuda", `CUDA_ARCH=${sm}`],
			label: `CUDA cuda CUDA_ARCH=${sm}`,
			backend: "cuda",
			buildsSuite: true,
			detail: `compute_cap=${cap}${name ? ` name=${name}` : ""}`,
		};
	}

	throw new Error(
		`Unsupported DS4_BACKEND=${backendForce}. Expected metal, cuda, rocm, strix-halo, or cpu.`,
	);
}

async function readBuildRecord(): Promise<BuildRecord | undefined> {
	return readJson<BuildRecord>(BUILD_RECORD_FILE);
}

async function writeBuildRecord(record: BuildRecord): Promise<void> {
	await writeJsonAtomic(BUILD_RECORD_FILE, record);
}

async function binaryIsExecutable(dir: string, name: string): Promise<boolean> {
	try {
		await access(join(dir, name), constants.X_OK);
		return true;
	} catch {
		return false;
	}
}

/**
 * Post-build generation smoke for non-Darwin backends.
 * Asserts on actual choice message text — not HTTP 200, exit status, or finish_reason.
 * Catches the arch-less CUDA failure mode: server starts, returns a choice, content empty /
 * stuck in thinking / repetition-guard death.
 */
async function smokeTestBuiltServer(runtimeDir: string, onStatus?: StatusCallback): Promise<{ contentPreview: string }> {
	if (envFlagEnabled(process.env.DS4_SKIP_BUILD_SMOKE, false)) {
		await appendLog(`[${new Date().toISOString()}] build smoke skipped (DS4_SKIP_BUILD_SMOKE)\n`);
		return { contentPreview: "(skipped)" };
	}

	const binary = join(runtimeDir, "ds4-server");
	const modelPath = join(runtimeDir, "ds4flash.gguf");
	try {
		await access(modelPath, constants.F_OK);
	} catch {
		throw new Error(`build smoke requires ${modelPath}; model missing`);
	}

	// High ephemeral port so we never collide with the managed :8000 server.
	const port = 18000 + (process.pid % 1000);
	const base = `http://127.0.0.1:${port}`;
	const args = [
		"--host", "127.0.0.1",
		"--port", String(port),
		"--ctx", "2048",
		"--tokens", "32",
		"-m", modelPath,
		"--vision", join(runtimeDir, VISION_ENCODER_REL),
	];

	onStatus?.("smoke-testing built ds4-server (generation quality)");
	await appendLog(
		`\n[${new Date().toISOString()}] build smoke\n$ ${[binary, ...args].map(shellQuote).join(" ")}\n`,
	);

	const logFd = openSync(LOG_FILE, "a");
	let child: ChildProcess;
	try {
		child = spawn(binary, args, {
			cwd: runtimeDir,
			detached: process.platform !== "win32",
			stdio: ["ignore", "pipe", "pipe"],
			env: process.env,
		});
	} catch (error) {
		closeSync(logFd);
		throw error;
	}

	const writeChunk = (chunk: Buffer) => {
		try {
			writeSync(logFd, chunk);
		} catch {}
	};
	child.stdout?.on("data", writeChunk);
	child.stderr?.on("data", writeChunk);

	const killSmoke = async () => {
		if (!child.pid) return;
		try {
			process.kill(process.platform === "win32" ? child.pid : -child.pid, "SIGTERM");
		} catch {}
		const deadline = Date.now() + 8_000;
		while (Date.now() < deadline) {
			if (child.exitCode !== null || !isPidAlive(child.pid)) break;
			await sleep(200);
		}
		if (child.pid && isPidAlive(child.pid)) {
			try {
				process.kill(process.platform === "win32" ? child.pid : -child.pid, "SIGKILL");
			} catch {}
		}
		try {
			closeSync(logFd);
		} catch {}
	};

	try {
		// Wait until /v1/models answers.
		const readyDeadline = Date.now() + 180_000;
		let ready = false;
		while (Date.now() < readyDeadline) {
			if (child.exitCode !== null) {
				throw new Error(`smoke ds4-server exited early code=${child.exitCode}; see ${LOG_FILE}`);
			}
			try {
				const controller = new AbortController();
				const t = setTimeout(() => controller.abort(), 2_000);
				const res = await fetch(`${base}/v1/models`, { signal: controller.signal });
				clearTimeout(t);
				if (res.ok) {
					ready = true;
					break;
				}
			} catch {
				// not ready yet
			}
			await sleep(1_000);
		}
		if (!ready) {
			throw new Error(`smoke ds4-server did not become ready on ${base}; see ${LOG_FILE}`);
		}

		const controller = new AbortController();
		const t = setTimeout(() => controller.abort(), 120_000);
		let body: unknown;
		try {
			const res = await fetch(`${base}/v1/chat/completions`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				signal: controller.signal,
				body: JSON.stringify({
					// deepseek-chat selects non-thinking mode so final text lands in message.content
					// (thinking mode can leave content empty while only reasoning fills — which is
					// exactly the failure signature we must not mistake for a good build).
					model: "deepseek-chat",
					messages: [
						{
							role: "user",
							content: "Reply with exactly these two words and nothing else: smoke ok",
						},
					],
					max_tokens: 32,
					temperature: 0,
					seed: 42,
					think: false,
				}),
			});
			if (!res.ok) {
				const text = await res.text().catch(() => "");
				throw new Error(`smoke chat/completions HTTP ${res.status}: ${text.slice(0, 400)}`);
			}
			body = await res.json();
		} finally {
			clearTimeout(t);
		}

		const content = extractChoiceContent(body);
		const finish = extractChoiceFinishReason(body);

		// Assertions on ACTUAL generated text — the failure mode that burned a night
		// returned HTTP-success choices with empty content / stuck thinking.
		if (!content) {
			throw new Error(
				`build smoke FAILED: empty choices[0].message.content (finish_reason=${finish}). ` +
					`This is the classic wrong-CUDA-arch failure mode: the binary starts and answers HTTP, ` +
					`but generation is degenerate. Rebuild with make cuda-spark (GB10/sm_121) or ` +
					`make cuda CUDA_ARCH=sm_XX matching nvidia-smi compute_cap. See ${LOG_FILE}`,
			);
		}
		if (content.length < 2) {
			throw new Error(
				`build smoke FAILED: content too short (${JSON.stringify(content)}). See ${LOG_FILE}`,
			);
		}
		// Detect pure-repetition sludge (ngram death) with no alphabetic substance.
		const alpha = content.replace(/[^\p{L}\p{N}]+/gu, "");
		if (alpha.length < 2) {
			throw new Error(
				`build smoke FAILED: content has no letters/digits (${JSON.stringify(content.slice(0, 80))}). See ${LOG_FILE}`,
			);
		}

		await appendLog(
			`[${new Date().toISOString()}] build smoke PASS content=${JSON.stringify(content.slice(0, 120))}\n`,
		);
		return { contentPreview: content.slice(0, 120) };
	} finally {
		await killSmoke();
	}
}

function extractChoiceContent(body: unknown): string {
	if (!body || typeof body !== "object") return "";
	if (!("choices" in body) || !Array.isArray(body.choices) || body.choices.length === 0) return "";
	const choice0 = body.choices[0];
	if (!choice0 || typeof choice0 !== "object") return "";
	if (!("message" in choice0) || !choice0.message || typeof choice0.message !== "object") return "";
	const message = choice0.message;
	if (!("content" in message)) return "";
	return typeof message.content === "string" ? message.content.trim() : "";
}

function extractChoiceFinishReason(body: unknown): string {
	if (!body || typeof body !== "object") return "n/a";
	if (!("choices" in body) || !Array.isArray(body.choices) || body.choices.length === 0) return "n/a";
	const choice0 = body.choices[0];
	if (!choice0 || typeof choice0 !== "object") return "n/a";
	if (!("finish_reason" in choice0)) return "n/a";
	return choice0.finish_reason == null ? "n/a" : String(choice0.finish_reason);
}

async function ensureBinariesBuilt(runtimeDir: string, wantAgent: boolean, onStatus?: StatusCallback): Promise<void> {
	const plan = await resolveBuildPlan();
	const record = await readBuildRecord();
	const serverOk = await binaryIsExecutable(runtimeDir, "ds4-server");
	const agentOk = !wantAgent || (await binaryIsExecutable(runtimeDir, "ds4-agent"));
	const pin = SUPPORT_PIN || "(unpinned)";
	const planMatches = record?.key === plan.key && record?.pin === pin;

	// Bring-your-own checkout: never clobber a user-supplied binary tree.
	if (process.env.DS4_RUNTIME_DIR) {
		if (serverOk && agentOk) return;
		// Fall through to build only the missing pieces with the selected plan.
	}

	// Existing Metal installs predate build.json — adopt without rebuild.
	if (serverOk && agentOk && plan.backend === "metal" && !record) {
		await writeBuildRecord({
			key: plan.key,
			makeArgs: plan.makeArgs,
			label: plan.label,
			backend: plan.backend,
			platform: process.platform,
			pin,
			builtAt: new Date().toISOString(),
			detail: "adopted pre-existing Metal binary",
		});
		return;
	}

	if (serverOk && agentOk && planMatches) {
		return;
	}

	// Metal: only agent missing, server already matches plan.
	if (
		serverOk &&
		planMatches &&
		wantAgent &&
		plan.backend === "metal" &&
		!(await binaryIsExecutable(runtimeDir, "ds4-agent"))
	) {
		onStatus?.("building Metal ds4-agent");
		await runLogged("make", ["ds4-agent"], runtimeDir, "build Metal ds4-agent", {
			onStatus,
			progressPrefix: "building Metal ds4-agent",
		});
		if (!(await binaryIsExecutable(runtimeDir, "ds4-agent"))) {
			throw new Error(`build finished but ${join(runtimeDir, "ds4-agent")} is missing or not executable`);
		}
		return;
	}

	// Force clean when retargeting or when a non-Metal binary has no trusted record
	// (legacy bare `make ds4-server` CUDA installs).
	const needsClean =
		Boolean(record && record.key !== plan.key) ||
		Boolean(record && record.pin !== pin) ||
		(serverOk && !record && plan.backend !== "metal") ||
		(serverOk && record && !planMatches);

	if (needsClean) {
		onStatus?.(`make clean (build plan changed: ${record?.key ?? "unknown/generic"} → ${plan.key})`);
		await runLogged("make", ["clean"], runtimeDir, "make clean before retarget", { onStatus });
		await Promise.all([
			rm(join(runtimeDir, "ds4-server"), { force: true }),
			rm(join(runtimeDir, "ds4-agent"), { force: true }),
		]);
	}

	const detail = plan.detail ? ` (${plan.detail})` : "";
	onStatus?.(`building ${plan.label}${detail}`);
	await runLogged("make", plan.makeArgs, runtimeDir, `build ${plan.label}`, {
		onStatus,
		progressPrefix: `building ${plan.label}`,
	});

	// Suite targets already build agent; single-target metal path may need a second invoke.
	if (wantAgent && plan.backend === "metal" && !(await binaryIsExecutable(runtimeDir, "ds4-agent"))) {
		onStatus?.("building Metal ds4-agent");
		await runLogged("make", ["ds4-agent"], runtimeDir, "build Metal ds4-agent", {
			onStatus,
			progressPrefix: "building Metal ds4-agent",
		});
	}

	if (!(await binaryIsExecutable(runtimeDir, "ds4-server"))) {
		throw new Error(`build finished but ${join(runtimeDir, "ds4-server")} is missing or not executable`);
	}
	if (wantAgent && !(await binaryIsExecutable(runtimeDir, "ds4-agent"))) {
		throw new Error(`build finished but ${join(runtimeDir, "ds4-agent")} is missing or not executable`);
	}

	// Smoke requires weights; ensureModel runs after ensureBuilt. Defer non-metal smoke to
	// ensureRuntimeReady once the GGUF is present (see ensureBuildSmokeAfterModel).
	await writeBuildRecord({
		key: plan.key,
		makeArgs: plan.makeArgs,
		label: plan.label,
		backend: plan.backend,
		platform: process.platform,
		pin,
		builtAt: new Date().toISOString(),
		detail: plan.detail,
	});
}

async function ensureBuilt(runtimeDir: string, onStatus?: StatusCallback): Promise<void> {
	await ensureBinariesBuilt(runtimeDir, false, onStatus);
}

async function ensureAgentBuilt(runtimeDir: string, onStatus?: StatusCallback): Promise<void> {
	await ensureBinariesBuilt(runtimeDir, true, onStatus);
}

/** Run generation smoke once weights exist; required for cuda/rocm/cpu new builds. */
async function ensureBuildSmokeAfterModel(runtimeDir: string, onStatus?: StatusCallback): Promise<void> {
	const record = await readBuildRecord();
	if (!record) return;
	if (record.backend === "metal") return; // Metal path is the long-validated primary; skip heavy reload.
	if (record.smoke?.passedAt && record.pin === (SUPPORT_PIN || "(unpinned)") && record.key) {
		// Already smoked this plan+pin.
		if (await binaryIsExecutable(runtimeDir, "ds4-server")) return;
	}
	try {
		const { contentPreview } = await smokeTestBuiltServer(runtimeDir, onStatus);
		await writeBuildRecord({
			...record,
			smoke: { passedAt: new Date().toISOString(), contentPreview },
		});
	} catch (error) {
		// Bad binary must not remain cached for the next launch to treat as success.
		await Promise.all([
			rm(join(runtimeDir, "ds4-server"), { force: true }),
			rm(join(runtimeDir, "ds4-agent"), { force: true }),
		]);
		await removeFile(BUILD_RECORD_FILE);
		throw error;
	}
}


function selectedAgentThinkingArgs(): string[] {
	const raw = process.env.DS4_AGENT_THINK?.trim().toLowerCase();
	if (!raw || raw === "on" || raw === "true" || raw === "think") return ["--think"];
	if (raw === "off" || raw === "false" || raw === "none" || raw === "nothink") return ["--nothink"];
	if (raw === "max" || raw === "think-max" || raw === "xhigh") return ["--think-max"];
	throw new Error("DS4_AGENT_THINK must be one of think, off, none, max, or think-max");
}

function selectedAgentTraceFile(): string | undefined {
	const raw = process.env.DS4_AGENT_TRACE?.trim();
	if (!raw || !envFlagEnabled(raw, false)) return undefined;
	if (/^(?:1|true|yes|on)$/i.test(raw)) return join(DS4_DIR, "agent-trace.jsonl");
	return resolve(raw);
}

function buildAgentArgs(initialPrompt: string): string[] {
	const args = [
		"--ctx", CTX_SIZE,
		"--tokens", AGENT_TOKENS,
		"--vision", VISION_ENCODER_REL,
		...selectedAgentThinkingArgs(),
		...STEERING_ARGS,
	];
	const traceFile = selectedAgentTraceFile();
	if (REPRODUCIBLE) args.push("--seed", String(REPRODUCIBLE_SEED));
	if (process.env.DS4_AGENT_SYSTEM) args.push("--system", process.env.DS4_AGENT_SYSTEM);
	if (traceFile) args.push("--trace", traceFile);
	if (initialPrompt.trim()) args.push("--prompt", initialPrompt.trim());
	return args;
}

async function ensureModel(runtimeDir: string, onStatus?: StatusCallback): Promise<void> {
	const quant = selectedModelQuant();
	onStatus?.(`ensuring ${quant} model (V4.1 Flash Maya-XS abliterated + vision sidecar)`);
	// audreyt/pi-ds4 fork: shadow the antirez/ds4 download_model.sh with our
	// own copy that fetches V4.1 Flash 1017 Maya-XS abliterated from
	// audreyt/DeepSeek-V4.1-Flash-Abliterated-GGUF and the 1017 vision sidecar
	// from audreyt/deepseek-v4.1-flash-1017-gguf. Idempotent.
	await runLogged(DOWNLOAD_SCRIPT, [quant], runtimeDir, `download ${quant} model`, {
		onStatus,
		progressPrefix: `downloading ${quant} model`,
	});
}

async function ensureRuntimeReadyLocked(onStatus?: StatusCallback): Promise<string> {
	const runtimeDir = await resolveRuntimeDirLocked(onStatus);
	if (runtimeDisposed || shuttingDown) return runtimeDir;
	await ensureBuilt(runtimeDir, onStatus);
	if (runtimeDisposed || shuttingDown) return runtimeDir;
	await ensureModel(runtimeDir, onStatus);
	if (runtimeDisposed || shuttingDown) return runtimeDir;
	await ensureBuildSmokeAfterModel(runtimeDir, onStatus);
	return runtimeDir;
}

async function ensureAgentRuntimeReady(onStatus?: StatusCallback): Promise<string> {
	return withLock(async () => {
		const runtimeDir = await resolveRuntimeDirLocked(onStatus);
		if (runtimeDisposed || shuttingDown) return runtimeDir;
		if (!process.env.DS4_AGENT_BINARY) await ensureAgentBuilt(runtimeDir, onStatus);
		if (runtimeDisposed || shuttingDown) return runtimeDir;
		await ensureModel(runtimeDir, onStatus);
		if (runtimeDisposed || shuttingDown) return runtimeDir;
		await ensureBuildSmokeAfterModel(runtimeDir, onStatus);
		return runtimeDir;
	}, STARTUP_LOCK_TIMEOUT_MS, true);
}

async function isLockStale(): Promise<boolean> {
	const owner = await readJson<{ pid?: number; processStart?: string }>(join(LOCK_DIR, "owner.json"));
	if (owner?.pid) {
		if (!isPidAlive(owner.pid)) return true;
		if (owner.processStart) {
			const currentStart = await processStart(owner.pid);
			if (currentStart && currentStart !== owner.processStart) return true;
		}
	}

	try {
		const info = await stat(LOCK_DIR);
		return Date.now() - info.mtimeMs > LOCK_STALE_MS;
	} catch {
		return true;
	}
}

async function withLock<T>(fn: () => Promise<T>, timeoutMs = LOCK_TIMEOUT_MS, abortOnDispose = false): Promise<T> {
	await mkdir(DS4_DIR, { recursive: true });
	const started = Date.now();

	while (true) {
		if (abortOnDispose && (runtimeDisposed || shuttingDown)) throw new Error("ds4 startup cancelled");
		try {
			await mkdir(LOCK_DIR);
			await writeJsonAtomic(join(LOCK_DIR, "owner.json"), {
				managedBy: MANAGED_BY,
				pid: process.pid,
				processStart: await getOwnProcessStart(),
				createdAt: Date.now(),
			});
			break;
		} catch (error: any) {
			if (error?.code !== "EEXIST") throw error;
			if (await isLockStale()) {
				await rm(LOCK_DIR, { recursive: true, force: true });
				continue;
			}
			if (timeoutMs > 0 && Date.now() - started > timeoutMs) {
				throw new Error(`Timed out waiting for ds4 lifecycle lock at ${LOCK_DIR}`);
			}
			await sleep(100 + Math.floor(Math.random() * 150));
		}
	}

	try {
		return await fn();
	} finally {
		await rm(LOCK_DIR, { recursive: true, force: true });
	}
}

async function touchLease(): Promise<void> {
	const now = Date.now();
	const lease: Lease = {
		managedBy: MANAGED_BY,
		usesDs4: true,
		pid: process.pid,
		processStart: await getOwnProcessStart(),
		cwd: process.cwd(),
		startedAt: leaseStartedAt,
		updatedAt: now,
		updatedAtIso: new Date(now).toISOString(),
	};
	await writeJsonAtomic(LEASE_FILE, lease);
}

function startHeartbeat(): void {
	if (heartbeat) clearInterval(heartbeat);
	heartbeat = setInterval(() => {
		void touchLease().catch(() => {});
	}, HEARTBEAT_MS);
	heartbeat.unref?.();
}

function stopHeartbeat(): void {
	if (heartbeat) {
		clearInterval(heartbeat);
		heartbeat = undefined;
	}
}

async function pruneLeases(): Promise<void> {
	await mkdir(CLIENT_DIR, { recursive: true });
	const entries = await readdir(CLIENT_DIR).catch(() => [] as string[]);
	const now = Date.now();

	for (const entry of entries) {
		if (!entry.endsWith(".json")) continue;
		const file = join(CLIENT_DIR, entry);
		const [lease, info] = await Promise.all([readJson<Lease>(file), stat(file).catch(() => undefined)]);
		const staleByAge = !info || now - info.mtimeMs > LEASE_TTL_MS;
		const staleByProcess = !(await isLeaseForLiveProcess(lease));
		if (staleByAge || staleByProcess) await removeFile(file);
	}
}

async function readActiveLeases(): Promise<Lease[]> {
	await mkdir(CLIENT_DIR, { recursive: true });
	const entries = await readdir(CLIENT_DIR).catch(() => [] as string[]);
	const leases: Lease[] = [];
	for (const entry of entries) {
		if (!entry.endsWith(".json")) continue;
		const lease = await readJson<Lease>(join(CLIENT_DIR, entry));
		if (lease && (await isLeaseForLiveProcess(lease))) leases.push(lease);
	}
	return leases;
}

async function activateLease(): Promise<void> {
	await ensureDirs();
	await touchLease();
	leaseActive = true;
	await pruneLeases();
	await ensureWatchdog();
	startHeartbeat();
}

async function removeOwnLease(): Promise<void> {
	await removeFile(LEASE_FILE);
	leaseActive = false;
}

async function readState(): Promise<ServerState | undefined> {
	return readJson<ServerState>(STATE_FILE);
}

async function clearState(): Promise<void> {
	await removeFile(STATE_FILE);
}

async function readActiveAgentState(): Promise<AgentRunState | undefined> {
	const state = await readJson<AgentRunState>(AGENT_FILE);
	if (!state || state.managedBy !== MANAGED_BY) {
		if (state) await removeFile(AGENT_FILE);
		return undefined;
	}
	if (!isPidAlive(state.pid)) {
		await removeFile(AGENT_FILE);
		return undefined;
	}
	const currentStart = await processStart(state.pid);
	if (!state.processStart || currentStart !== state.processStart) {
		await removeFile(AGENT_FILE);
		return undefined;
	}
	return state;
}

async function writeAgentRunState(): Promise<void> {
	const now = Date.now();
	await writeJsonAtomic(AGENT_FILE, {
		managedBy: MANAGED_BY,
		pid: process.pid,
		processStart: await getOwnProcessStart(),
		cwd: process.cwd(),
		startedAt: now,
		startedAtIso: new Date(now).toISOString(),
	} satisfies AgentRunState);
}

async function clearOwnAgentRunState(): Promise<void> {
	const state = await readJson<AgentRunState>(AGENT_FILE);
	if (!state) return;
	if (state.pid === process.pid && state.processStart === (await getOwnProcessStart())) {
		await removeFile(AGENT_FILE);
	}
}

async function checkHttpReady(): Promise<boolean> {
	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), HTTP_CHECK_TIMEOUT_MS);
	try {
		const response = await fetch(`${API_BASE_URL}/models`, {
			headers: { Connection: "close" },
			signal: controller.signal,
		});
		return response.ok;
	} catch {
		return false;
	} finally {
		clearTimeout(timeout);
	}
}

async function serverHasClients(pid: number): Promise<boolean> {
	const output = await execCapture("lsof", ["-nP", "-a", "-p", String(pid), "-iTCP", "-sTCP:ESTABLISHED"], 2_000);
	return (output ?? "").trim().split(/\r?\n/).length > 1;
}

async function waitForPidExit(pid: number, timeoutMs: number): Promise<boolean> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		if (!isPidAlive(pid)) return true;
		await sleep(500);
	}
	return !isPidAlive(pid);
}

async function waitForServerReady(onStatus?: StatusCallback): Promise<void> {
	const started = Date.now();
	let lastStatus = 0;

	while (Date.now() - started < READY_TIMEOUT_MS) {
		if (runtimeDisposed || shuttingDown) return;
		if (await checkHttpReady()) return;

		const state = await readState();
		if (state?.pid && !isPidAlive(state.pid)) {
			throw new Error(`ds4-server exited before becoming ready; see ${LOG_FILE}`);
		}

		if (Date.now() - lastStatus > 10_000) {
			const elapsed = Math.round((Date.now() - started) / 1000);
			onStatus?.(`ds4-server starting (${elapsed}s)`);
			lastStatus = Date.now();
		}
		await sleep(1_000);
	}

	throw new Error(`Timed out waiting for ds4-server at ${API_BASE_URL}; see ${LOG_FILE}`);
}

async function stopOwnedDs4ServerLocked(
	serverPid: number,
	state: ServerState | undefined,
	reason: string,
	onStatus?: StatusCallback,
): Promise<void> {
	onStatus?.(reason);
	stopHeartbeat();
	await removeOwnLease();

	const now = Date.now();
	await writeJsonAtomic(STATE_FILE, {
		managedBy: MANAGED_BY,
		pid: serverPid,
		baseUrl: API_BASE_URL,
		cwd: state?.cwd ?? SUPPORT_DIR,
		binary: state?.binary ?? "ds4-server",
		args: state?.args ?? [],
		startedAt: state?.startedAt ?? now,
		startedAtIso: state?.startedAtIso ?? new Date(now).toISOString(),
		stopping: true,
		stoppingAt: now,
		stoppingAtIso: new Date(now).toISOString(),
	} satisfies ServerState);
	await appendLog(`\n[${new Date().toISOString()}] ${reason} pid=${serverPid}\n`);

	try {
		process.kill(serverPid, "SIGTERM");
	} catch (error: any) {
		if (error?.code !== "ESRCH") throw error;
	}

	if (!(await waitForPidExit(serverPid, SHUTDOWN_GRACE_MS))) {
		await appendLog(`[${new Date().toISOString()}] ds4-server pid=${serverPid} still alive; sending SIGKILL\n`);
		try {
			process.kill(serverPid, "SIGKILL");
		} catch {}
		if (!(await waitForPidExit(serverPid, 5_000))) {
			throw new Error(`ds4-server pid ${serverPid} did not exit; see ${LOG_FILE}`);
		}
	}

	await clearState();
}

async function stopManagedServerForAgent(onStatus?: StatusCallback): Promise<void> {
	await withLock(async () => {
		await pruneLeases();

		const ownStart = await getOwnProcessStart();
		const activeAgent = await readActiveAgentState();
		if (activeAgent && (activeAgent.pid !== process.pid || activeAgent.processStart !== ownStart)) {
			throw new Error(`ds4-agent is already running in pi process ${activeAgent.pid}; wait for it to exit before starting another copy.`);
		}

		const state = await readState();
		const statePid = state?.pid && isPidAlive(state.pid) && (await looksLikeDs4Server(state.pid)) ? state.pid : undefined;
		const listeningPid = await findListeningDs4ServerPid();
		const httpReady = await checkHttpReady();
		const serverPid = statePid ?? listeningPid;

		if (!serverPid) {
			if (httpReady) {
				throw new Error(
					`Something is already answering at ${API_BASE_URL}, but pi-kami could not identify it as a managed ds4-server. ` +
						`Stop it before running /ds4-agent.`,
				);
			}
			if (state?.pid) await clearState();
			stopHeartbeat();
			await removeOwnLease();
			await writeAgentRunState();
			return;
		}

		if (listeningPid && (!statePid || listeningPid !== statePid)) {
			throw new Error(
				`A ds4-server is already listening on ${API_BASE_URL} as pid ${listeningPid}, but this pi session does not own it. ` +
					`Stop that server before running /ds4-agent so the native agent can load the model safely.`,
			);
		}

		const otherLeases = (await readActiveLeases()).filter(
			(lease) => lease.pid !== process.pid || lease.processStart !== ownStart,
		);
		if (otherLeases.length > 0) {
			throw new Error(
				`ds4-server is in use by ${otherLeases.length} other pi process${otherLeases.length === 1 ? "" : "es"}; ` +
					`close those sessions before running /ds4-agent.`,
			);
		}

		if (await serverHasClients(serverPid)) {
			throw new Error(`ds4-server pid ${serverPid} still has active HTTP clients; run /ds4-agent after those requests finish.`);
		}

		await stopOwnedDs4ServerLocked(serverPid, state, "stopping ds4-server before ds4-agent", onStatus);
		await writeAgentRunState();
	}, LOCK_TIMEOUT_MS);
}

async function startServerLocked(runtimeDir: string): Promise<void> {
	const binary = process.env.DS4_SERVER_BINARY ?? join(runtimeDir, "ds4-server");
	try {
		await access(binary, constants.X_OK);
	} catch {
		throw new Error(`Cannot execute ds4-server at ${binary}`);
	}

	const serverArgs = [...SERVER_ARGS];
	await appendLog(`\n[${new Date().toISOString()}] start ds4-server\n$ ${[binary, ...serverArgs].map(shellQuote).join(" ")}\n`);
	const logFd = openSync(LOG_FILE, "a");
	let childPid: number | undefined;
	try {
		const child = spawn(binary, serverArgs, {
			cwd: runtimeDir,
			detached: true,
			stdio: ["ignore", logFd, logFd],
			env: process.env,
		});
		child.unref();
		childPid = child.pid;
	} finally {
		closeSync(logFd);
	}

	if (!childPid) throw new Error("Failed to start ds4-server: no child PID");

	const now = Date.now();
	const state: ServerState = {
		managedBy: MANAGED_BY,
		pid: childPid,
		baseUrl: API_BASE_URL,
		cwd: runtimeDir,
		binary,
		args: serverArgs,
		startedAt: now,
		startedAtIso: new Date(now).toISOString(),
	};
	await writeJsonAtomic(STATE_FILE, state);
}

async function ensureServerManagedInner(onStatus?: StatusCallback): Promise<void> {
	if (runtimeDisposed || shuttingDown) return;
	// Validate host memory and wired limit before touching Kapitsa or acquiring locks.
	selectedModelQuant();
	let stoppingPid: number | undefined;

	// Lock order invariant: withKamiLock is always outer, withLock is always inner.
	await withKamiLock(async () => {
		await makeRoomForDs4(onStatus);
		await withLock(async () => {
			const activeAgent = await readActiveAgentState();
			if (activeAgent) {
				throw new Error(`ds4-agent is running in pi process ${activeAgent.pid}; wait for it to exit before starting ds4-server`);
			}
			let runtimeDir = await resolveRuntimeDirLocked(onStatus);
			await activateLease();
			if (runtimeDisposed || shuttingDown) return;
			await touchLease();
			await pruneLeases();

			const state = await readState();
			if (state?.pid && isPidAlive(state.pid) && (await looksLikeDs4Server(state.pid))) {
				if (state.stopping) stoppingPid = state.pid;
				return;
			}

			if (state?.pid) await clearState();
			if (await checkHttpReady()) {
				const pid = await findListeningDs4ServerPid();
				// Adopt only a ds4-server. Anything else here would answer the model
				// request with its own errors, and returning would skip the memory and
				// model checks in ensureRuntimeReadyLocked.
				if (!pid) {
					throw new Error(
						`Something is already answering at ${API_BASE_URL}, but pi-kami could not identify it as a ds4-server. ` +
							`Find it with \`lsof -nP -iTCP:${DS4_PORT} -sTCP:LISTEN\`, stop it, then retry.`,
					);
				}
				await writeAdoptedServerStateLocked(pid);
				return;
			}
			if (runtimeDisposed || shuttingDown) return;

			runtimeDir = await ensureRuntimeReadyLocked(onStatus);
			if (runtimeDisposed || shuttingDown) return;

			onStatus?.("starting ds4-server");
			await startServerLocked(runtimeDir);
		}, STARTUP_LOCK_TIMEOUT_MS, true);
	}, true);

	if (runtimeDisposed || shuttingDown) return;

	if (stoppingPid) {
		onStatus?.("waiting for previous ds4-server shutdown");
		if (!(await waitForPidExit(stoppingPid, SHUTDOWN_GRACE_MS))) {
			throw new Error(`Previous ds4-server pid ${stoppingPid} did not exit`);
		}
		await withLock(async () => {
			const state = await readState();
			if (state?.pid === stoppingPid && !isPidAlive(stoppingPid)) await clearState();
		}, LOCK_TIMEOUT_MS);
		return ensureServerManagedInner(onStatus);
	}

	await waitForServerReady(onStatus);
}

function ensureServerManaged(onStatus?: StatusCallback): Promise<void> {
	if (!startupPromise) {
		startupPromise = ensureServerManagedInner(onStatus).finally(() => {
			startupPromise = undefined;
		});
	}
	return startupPromise;
}

async function stopServerIfUnused(): Promise<void> {
	// Ensure a watchdog is running before dropping our lease: if an earlier
	// watchdog exited after /ds4-agent or an idle gap, quitting still tears down
	// the owned ds4-server once no leases remain.
	const state = await readState();
	if (state?.pid && isPidAlive(state.pid) && (await looksLikeDs4Server(state.pid))) {
		await ensureWatchdog().catch(() => {});
	}
	await removeOwnLease();
}

type AgentExit = { status: number | null; signal: NodeJS.Signals | null; error?: string };

function runAgentInForeground(tui: ForegroundTui, binary: string, args: string[], runtimeDir: string): AgentExit {
	tui.stop();
	try {
		process.stdout.write("\x1b[2J\x1b[H");
		process.stdout.write("ds4-agent is taking over this terminal. Type /quit inside ds4-agent to return to pi.\n\n");
		const result = spawnSync(binary, args, {
			cwd: runtimeDir,
			stdio: "inherit",
			env: process.env,
		});
		return {
			status: result.status,
			signal: result.signal,
			error: result.error ? describeError(result.error) : undefined,
		};
	} finally {
		tui.start();
		tui.requestRender(true);
	}
}

async function launchDs4Agent(args: string, ctx: ExtensionCommandContext): Promise<void> {
	if (!ctx.hasUI) {
		ctx.ui.notify("/ds4-agent requires an interactive terminal", "error");
		return;
	}

	await ctx.waitForIdle();

	let lastNotification: string | undefined;
	const notifyStatus: StatusCallback = (message) => {
		if (!message || message === lastNotification) return;
		lastNotification = message;
		ctx.ui.notify(message, "info");
	};

	let agentRunMarked = false;
	try {
		notifyStatus("preparing ds4-agent");
		selectedModelQuant();
		await withKamiLock(() => makeRoomForDs4(notifyStatus));
		const runtimeDir = await ensureAgentRuntimeReady(notifyStatus);
		const binary = process.env.DS4_AGENT_BINARY ? resolve(process.env.DS4_AGENT_BINARY) : join(runtimeDir, "ds4-agent");
		try {
			await access(binary, constants.X_OK);
		} catch {
			throw new Error(`Cannot execute ds4-agent at ${binary}`);
		}

		await withKamiLock(async () => {
			await makeRoomForDs4(notifyStatus);
			await stopManagedServerForAgent(notifyStatus);
		});
		agentRunMarked = true;
		const agentArgs = buildAgentArgs(args);

		const exit = await ctx.ui.custom<AgentExit>((tui, _theme, _keybindings, done) => {
			const result = runAgentInForeground(tui as ForegroundTui, binary, agentArgs, runtimeDir);
			done(result);
			return { render: () => [], invalidate: () => {} };
		});

		if (exit.error) {
			ctx.ui.notify(`ds4-agent failed: ${exit.error}`, "error");
		} else if (exit.signal) {
			ctx.ui.notify(`ds4-agent exited with signal ${exit.signal}`, "warning");
		} else if (exit.status && exit.status !== 0) {
			ctx.ui.notify(`ds4-agent exited with status ${exit.status}`, "warning");
		} else {
			ctx.ui.notify("returned from ds4-agent", "info");
		}
	} catch (error) {
		ctx.ui.notify(`ds4-agent launch failed: ${describeError(error)}`, "error");
	} finally {
		if (agentRunMarked) {
			try {
				await clearOwnAgentRunState();
			} catch (error) {
				ctx.ui.notify(`ds4-agent cleanup failed: ${describeError(error)}`, "warning");
			}
		}
	}
}

function registerDs4Command(pi: ExtensionAPI): void {
	pi.registerCommand("ds4", {
		description: "Show the live ds4-server log",
		handler: async (_args, ctx) => {
			if (!ctx.hasUI) {
				ctx.ui.notify(`ds4 log: ${LOG_FILE}`, "info");
				return;
			}

			let viewer: Ds4LogViewer | undefined;
			try {
				await ctx.ui.custom<void>(
					(tui, theme, _keybindings, done) => {
						viewer = new Ds4LogViewer(tui, theme, done);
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

function registerDs4AgentCommand(pi: ExtensionAPI): void {
	pi.registerCommand("ds4-agent", {
		description: "Launch the native ds4-agent in this terminal",
		handler: launchDs4Agent,
	});
}

type PiAiApiProvider = {
	streamSimple: (model: any, context: any, options?: any) => any;
};

type PiAiCompatModule = {
	getApiProvider?: (api: string) => PiAiApiProvider | undefined;
	streamSimple?: (model: any, context: any, options?: any) => any;
};

let piAiModulePromise: Promise<PiAiCompatModule> | undefined;
let ds4PendingStartupError: Error | undefined;
let kapitsaPendingStartupError: Error | undefined;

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

function registerDs4Provider(pi: ExtensionAPI): void {
	pi.registerProvider(PROVIDER_ID, {
		name: "ds4.c local",
		baseUrl: PROVIDER_BASE_URL,
		api: PROVIDER_API,
		apiKey: "dsv4-local",
		streamSimple: (async (model: any, context: any, options?: any) => {
			if (ds4PendingStartupError) {
				const err = ds4PendingStartupError;
				ds4PendingStartupError = undefined;
				throw err;
			}
			await ensureServerManaged();
			return delegatePiStreamSimple(model, context, options);
		}) as any,
		compat: {
			supportsStore: false,
			supportsDeveloperRole: false,
			supportsReasoningEffort: true,
			supportsUsageInStreaming: true,
			maxTokensField: "max_tokens",
			supportsStrictMode: false,
			thinkingFormat: "deepseek",
			requiresReasoningContentOnAssistantMessages: true,
			...(PROVIDER_API === "anthropic-messages" ? { supportsEagerToolInputStreaming: false } : {}),
		},
		models: [
			{
				id: MODEL_ID,
				name: "DeepSeek V4.1 Flash (ds4.c local)",
				reasoning: true,
				thinkingLevelMap: {
					// ds4-server exposes only NONE, HIGH, and MAX. Null keeps pi
					// from presenting intermediate labels that all collapse to HIGH.
					off: "none",
					minimal: null,
					low: null,
					medium: null,
					high: "high",
					xhigh: null,
					max: "max",
				},
				input: ["text", "image"],
				contextWindow: Number(CTX_SIZE) || 256000,
				maxTokens: advertisedMaxTokens(Number(CTX_SIZE) || 256000),
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
			},
		],
	} as any);
}

// pi-kami's engines beside ds4 share one state directory and one lock, so that
// starting one engine can make room by stopping another that pi-kami started.
const KAMI_DIR = join(homedir(), ".pi", "kami");
const KAMI_LOCK_DIR = join(KAMI_DIR, "lock");

type EngineServerState = { pid: number; processStart?: string; startedAt: number; startedAtIso: string };
type EngineLease = { pid: number; processStart: string; updatedAt: number };

function macChip(): string {
	try {
		return execSync("sysctl -n machdep.cpu.brand_string", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
	} catch {
		return "";
	}
}

function soldMemoryGb(): number {
	return Math.round(totalmem() / 2 ** 30);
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
		const created = await stat(KAMI_LOCK_DIR).then((info) => info.mtimeMs, () => 0);
		// A missing owner file is normal for the moment between mkdir and writeFile.
		const ownerGone = owner ? !isPidAlive(owner) : Date.now() - created > 10_000;
		if (ownerGone) {
			await rm(KAMI_LOCK_DIR, { recursive: true, force: true });
			continue;
		}
		if (cancellable && (runtimeDisposed || shuttingDown)) throw new Error("engine setup cancelled");
		await sleep(500);
	}
	await writeFile(ownerFile, String(process.pid), "utf8");
	try {
		return await fn();
	} finally {
		await rm(KAMI_LOCK_DIR, { recursive: true, force: true });
	}
}

async function writeEngineLease(file: string): Promise<void> {
	const lease: EngineLease = { pid: process.pid, processStart: await getOwnProcessStart(), updatedAt: Date.now() };
	await writeJsonAtomic(file, lease);
}

async function otherLiveLeases(clientDir: string): Promise<number> {
	let entries: string[] = [];
	try {
		entries = await readdir(clientDir);
	} catch {
		return 0;
	}
	let live = 0;
	for (const entry of entries) {
		if (!entry.endsWith(".json")) continue;
		const file = join(clientDir, entry);
		const lease = await readJson<EngineLease>(file);
		if (!lease || lease.pid === process.pid) continue;
		if (isPidAlive(lease.pid) && (await processStart(lease.pid)) === lease.processStart) live++;
		else await removeFile(file);
	}
	return live;
}

// The server pi-kami started, if it is still running; otherwise the stale record is removed.
async function ownedServer<T extends EngineServerState = EngineServerState>(stateFile: string): Promise<T | undefined> {
	const state = await readJson<T>(stateFile);
	if (!state) return undefined;
	if (isPidAlive(state.pid) && (await processStart(state.pid)) === state.processStart) return state;
	await removeFile(stateFile);
	return undefined;
}

async function recordStartedServer<T extends EngineServerState>(
	stateFile: string,
	child: ChildProcess,
	extra?: Omit<T, keyof EngineServerState>,
): Promise<void> {
	if (!child.pid) throw new Error("the engine server did not start");
	const state: EngineServerState = {
		pid: child.pid,
		processStart: await processStart(child.pid),
		startedAt: Date.now(),
		startedAtIso: new Date().toISOString(),
		...(extra as object),
	};
	await writeJsonAtomic(stateFile, state);
}

const KAPITSA_PROVIDER_ID = "kapitsa";
const KAPITSA_MODEL_ID = "arete-27b-pi";
const KAPITSA_VERSION = "0.2.37";
const KAPITSA_TARBALL_NAME = `kapitsa-${KAPITSA_VERSION}-darwin-arm64.tar.gz`;
const KAPITSA_TARBALL_URL = `https://github.com/nace-ai/kapitsa/releases/download/v${KAPITSA_VERSION}/${KAPITSA_TARBALL_NAME}`;
const KAPITSA_TARBALL_SHA256 = "a8fc2f85c98fe04276e9f80d4a356420054da4ab38fe7f393ed50bc4e5a98431";
const KAPITSA_MODEL_REPO = "audreyt/Arete-27B-pi-MLX-4bit";
const KAPITSA_MODEL_REV = "1e17dd1312614dbc21234fa19b5e6cc4bcc30b3c";
const KAPITSA_DFLASH_REPO = "nace-ai/Qwen3.8-27B-DFlash2-Kapitsa";
const KAPITSA_DFLASH_REV = "4f950469095a4c799ca2297b1f444b349e672b71";
const KAPITSA_DFLASH_CONFIG_SIZE = 1_240;
const KAPITSA_DFLASH_CONFIG_SHA256 = "20ba4168f8e4048db318359dab061ddde3e59636d44738840f6009420bd0a1b4";
const KAPITSA_DFLASH_WEIGHTS_SIZE = 3_848_817_920;
const KAPITSA_DFLASH_WEIGHTS_SHA256 = "d76cee298a985b9a58dfb1987c3b9ec30d3c3efd257356e0ed304492b03024ef";
const KAPITSA_VISION_REPO = "NousResearch/Arete-27B";
const KAPITSA_VISION_REV = "108f0afbdcfaa1ceeda4a635004304dfff6d4da2";
const KAPITSA_VISION_SHARD = "model-00001-of-00018.safetensors";
const KAPITSA_VISION_HEADER_LEN = 45_360;
const KAPITSA_VISION_HEADER_SHA256 = "e5a5668c237564782706ee714413007e7614d692f25dca9820fe6a98762e7927";
const KAPITSA_VISION_PAYLOAD_OFFSET = 3_045_224_960;
const KAPITSA_VISION_PAYLOAD_END = 3_966_685_152;
const KAPITSA_VISION_PAYLOAD_BYTES = 921_460_192;
const KAPITSA_VISION_PAYLOAD_SHA256 = "c623c5ec68429f48689a011872157782c85508517faaa66de38250e0ad4b145b";
const KAPITSA_VISION_PREPROC_SIZE = 443;
const KAPITSA_VISION_PREPROC_SHA256 = "3a159dfec9978a186a72ba085e0ad6a050f3968d8b364218d7bd13f5c89381f2";
const KAPITSA_VISION_CONFIG = {
	deepstack_visual_indexes: [],
	depth: 27,
	dtype: "bfloat16",
	hidden_act: "gelu_pytorch_tanh",
	hidden_size: 1152,
	in_channels: 3,
	initializer_range: 0.02,
	intermediate_size: 4304,
	model_type: "qwen3_5_vision",
	num_heads: 16,
	num_position_embeddings: 2304,
	out_hidden_size: 5120,
	patch_size: 16,
	spatial_merge_size: 2,
	temporal_patch_size: 2,
} as const;
const KAPITSA_PORT = Number(process.env.PI_KAMI_KAPITSA_PORT ?? 11505) || 11505;
const KAPITSA_HOST = "127.0.0.1";
const KAPITSA_BASE_URL = `http://${KAPITSA_HOST}:${KAPITSA_PORT}/v1`;
const KAPITSA_HEALTH_URL = `http://${KAPITSA_HOST}:${KAPITSA_PORT}/health`;
const KAPITSA_MAX_TOKENS = 8_192;
const KAPITSA_MIN_RAM_GB = 32;
const KAPITSA_MIN_MACOS_MAJOR = 14;
const KAPITSA_UNPINNED = envFlagEnabled(process.env.PI_KAMI_KAPITSA_UNPINNED, false);
const KAPITSA_ALLOW_EXTERNAL = envFlagEnabled(process.env.PI_KAMI_KAPITSA_EXTERNAL, false);
const KAPITSA_DIR = join(KAMI_DIR, "kapitsa");
const KAPITSA_HOME = join(KAPITSA_DIR, "home");
const KAPITSA_UNPACK_DIR = join(KAPITSA_DIR, `kapitsa-${KAPITSA_VERSION}-darwin-arm64`);
const KAPITSA_BIN = join(KAPITSA_UNPACK_DIR, "kapitsa");
const KAPITSA_DFLASH_DIR = join(
	KAPITSA_DIR,
	"drafters",
	`${KAPITSA_DFLASH_REPO.replace(/\//g, "--")}@${KAPITSA_DFLASH_REV}`,
);
const KAPITSA_VISION_DIR = join(
	KAPITSA_DIR,
	"vision",
	`${KAPITSA_VISION_REPO.replace(/\//g, "--")}@${KAPITSA_VISION_REV}`,
);
const KAPITSA_OVERLAY_DIR = join(
	KAPITSA_DIR,
	"models",
	`arete-27b-pi-complete@${KAPITSA_MODEL_REV.slice(0, 8)}-${KAPITSA_VISION_REV.slice(0, 8)}`,
);
const KAPITSA_CLIENT_DIR = join(KAPITSA_DIR, "clients");
const KAPITSA_STATE_FILE = join(KAPITSA_DIR, "server.json");
const KAPITSA_LOG_FILE = join(KAPITSA_DIR, "server.log");
const KAPITSA_LEASE_FILE = join(KAPITSA_CLIENT_DIR, `${process.pid}.json`);

type KapitsaServerState = EngineServerState & {
	version?: string;
	modelDir?: string;
	dflashDir?: string;
	context?: number;
};

type KapitsaModelInfo = {
	id?: string;
	display_name?: string;
	owned_by?: string;
	active?: boolean;
	context_length?: number;
	context_fit?: number;
};

type KapitsaProbe = {
	ok: boolean;
	model?: KapitsaModelInfo;
	summary?: string;
};

let kapitsaLeaseHeld = false;
let kapitsaUsingExternal = false;

function isKapitsaModel(model: { provider?: string; id?: string } | undefined): boolean {
	return model?.provider === KAPITSA_PROVIDER_ID && model?.id === KAPITSA_MODEL_ID;
}

function kapitsaModelSpec(): string {
	return KAPITSA_MODEL_REV ? `${KAPITSA_MODEL_REPO}@${KAPITSA_MODEL_REV}` : KAPITSA_MODEL_REPO;
}

function macOsVersion(): { full: string; major: number } | undefined {
	if (process.platform !== "darwin") return undefined;
	try {
		const full = execSync("/usr/bin/sw_vers -productVersion", {
			encoding: "utf8",
			stdio: ["ignore", "pipe", "ignore"],
		}).trim();
		const major = Number.parseInt(full.split(".")[0] ?? "", 10);
		if (Number.isFinite(major)) return { full, major };
	} catch {}
	return undefined;
}

function kapitsaDefaultContext(): number {
	const rawOverride = process.env.PI_KAMI_KAPITSA_CONTEXT?.trim();
	if (rawOverride && /^\d+$/.test(rawOverride)) {
		const parsed = Number(rawOverride);
		if (parsed >= 8_192 && parsed <= 262_144) return parsed;
	}
	const soldGb = soldMemoryGb();
	if (soldGb >= 48) return 262_144;
	if (soldGb >= 36) return 131_072;
	return 65_536;
}

function kapitsaHardwareProblem(): string | undefined {
	if (process.platform !== "darwin" || process.arch !== "arm64") {
		return "Arete-27B-pi through Kapitsa runs only on Apple Silicon Macs.";
	}
	const osVer = macOsVersion();
	if (osVer && osVer.major < KAPITSA_MIN_MACOS_MAJOR) {
		return `Arete-27B-pi through Kapitsa ${KAPITSA_VERSION} requires macOS ${KAPITSA_MIN_MACOS_MAJOR}.0 or later; this Mac is running macOS ${osVer.full}.`;
	}
	const soldGb = soldMemoryGb();
	if (soldGb < KAPITSA_MIN_RAM_GB) {
		return `Arete-27B-pi (4-bit) with DFlash2 and vision needs at least ${KAPITSA_MIN_RAM_GB} GB of unified memory; this Mac has ${soldGb} GB.`;
	}
	return undefined;
}

async function looksLikeKapitsaServer(pid: number): Promise<boolean> {
	const args = await processArgs(pid);
	return !!args && /(?:^|[/\s])kapitsa\s+serve(?:\s|$)/.test(args);
}

async function anyListeningKapitsaPid(pids: number[]): Promise<number | undefined> {
	for (const pid of pids) {
		if (await looksLikeKapitsaServer(pid)) return pid;
	}
	return undefined;
}

async function probeKapitsaEndpoint(): Promise<KapitsaProbe> {
	try {
		const health = await fetch(KAPITSA_HEALTH_URL, {
			headers: { Connection: "close" },
			signal: AbortSignal.timeout(2_000),
		});
		if (!health.ok) return { ok: false };
	} catch {
		return { ok: false };
	}
	try {
		const modelsRes = await fetch(`${KAPITSA_BASE_URL}/models`, {
			headers: { Connection: "close" },
			signal: AbortSignal.timeout(2_000),
		});
		if (!modelsRes.ok) return { ok: false };
		const body = (await modelsRes.json()) as { data?: unknown };
		if (!Array.isArray(body?.data)) return { ok: false };
		const activeModels = body.data.filter(
			(item): item is KapitsaModelInfo =>
				typeof item === "object" && item !== null && (item as KapitsaModelInfo).active === true,
		);
		const matched = activeModels.find(
			(item) => item.id === KAPITSA_MODEL_ID && item.owned_by === "nace",
		);
		const summary = activeModels.map((item) => item.id ?? "unknown").join(", ") || "none";
		return { ok: true, model: matched ?? activeModels[0], summary };
	} catch {
		return { ok: false };
	}
}

function isVerifiedKapitsaModel(probe: KapitsaProbe): boolean {
	return (
		probe.ok &&
		probe.model?.active === true &&
		probe.model.id === KAPITSA_MODEL_ID &&
		probe.model.owned_by === "nace"
	);
}

async function sha256OfFile(filePath: string, start = 0): Promise<string> {
	const hash = createHash("sha256");
	await new Promise<void>((resolvePromise, reject) => {
		const stream = createReadStream(filePath, start > 0 ? { start } : undefined);
		stream.on("data", (chunk) => hash.update(chunk));
		stream.on("error", reject);
		stream.on("end", () => resolvePromise());
	});
	return hash.digest("hex");
}

async function resolvePathSafe(targetPath: string): Promise<string> {
	return realpath(targetPath).catch(() => resolve(targetPath));
}

async function modelDisplayMatchesDir(displayName: string | undefined, expectedDir: string): Promise<boolean> {
	if (!displayName) return true;
	return (await resolvePathSafe(displayName)) === (await resolvePathSafe(expectedDir));
}

async function downloadPinnedFile(options: {
	url: string;
	dest: string;
	size: number;
	sha256: string;
	label: string;
	cwd: string;
	resume?: boolean;
	onStatus?: StatusCallback;
}): Promise<void> {
	const { url, dest, size, sha256, label, cwd, resume = true, onStatus } = options;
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
	const curlArgs = ["-fL", "--retry", "3", ...(resume ? ["-C", "-"] : []), "-o", part, url];
	await runLogged("/usr/bin/curl", curlArgs, cwd, `download ${label}`, {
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

function hfResolveUrl(repo: string, rev: string, filename: string): string {
	return `https://huggingface.co/${repo}/resolve/${rev}/${filename}`;
}

async function resolveKapitsaBinary(onStatus?: StatusCallback): Promise<string> {
	if (KAPITSA_UNPINNED) {
		const onPath = (await execCapture("kapitsa", ["--version"], 5_000))?.trim();
		if (onPath) return "kapitsa";
	}
	const reported = (await execCapture(KAPITSA_BIN, ["--version"], 5_000))?.trim();
	if (reported?.startsWith(`kapitsa ${KAPITSA_VERSION}`)) return KAPITSA_BIN;

	await mkdir(KAPITSA_DIR, { recursive: true });
	const tarball = join(KAPITSA_DIR, `${KAPITSA_TARBALL_NAME}.partial`);
	onStatus?.(`downloading Kapitsa ${KAPITSA_VERSION}`);
	await runLogged(
		"/usr/bin/curl",
		["-fsSL", "--retry", "3", "-o", tarball, KAPITSA_TARBALL_URL],
		KAPITSA_DIR,
		`download Kapitsa ${KAPITSA_VERSION}`,
		{ onStatus },
	);
	const digest = await sha256OfFile(tarball);
	if (digest !== KAPITSA_TARBALL_SHA256) {
		await removeFile(tarball);
		throw new Error(
			`Kapitsa ${KAPITSA_VERSION} tarball SHA-256 mismatch: expected ${KAPITSA_TARBALL_SHA256}, got ${digest}`,
		);
	}
	await rm(KAPITSA_UNPACK_DIR, { recursive: true, force: true });
	await mkdir(KAPITSA_UNPACK_DIR, { recursive: true });
	onStatus?.(`unpacking Kapitsa ${KAPITSA_VERSION}`);
	await runLogged("/usr/bin/tar", ["-xzf", tarball, "-C", KAPITSA_UNPACK_DIR, "--strip-components=1"], KAPITSA_DIR, "unpack Kapitsa", {
		onStatus,
	});
	await removeFile(tarball);
	const installed = (await execCapture(KAPITSA_BIN, ["--version"], 5_000))?.trim();
	if (!installed?.startsWith(`kapitsa ${KAPITSA_VERSION}`)) {
		throw new Error(`Kapitsa install finished, but ${KAPITSA_BIN} reports "${installed ?? "nothing"}"; see ${LOG_FILE}`);
	}
	return KAPITSA_BIN;
}

async function ensureKapitsaDFlash(onStatus?: StatusCallback): Promise<string> {
	await mkdir(KAPITSA_DFLASH_DIR, { recursive: true });
	await downloadPinnedFile({
		url: hfResolveUrl(KAPITSA_DFLASH_REPO, KAPITSA_DFLASH_REV, "config.json"),
		dest: join(KAPITSA_DFLASH_DIR, "config.json"),
		size: KAPITSA_DFLASH_CONFIG_SIZE,
		sha256: KAPITSA_DFLASH_CONFIG_SHA256,
		label: "Arete DFlash2 config",
		cwd: KAPITSA_DFLASH_DIR,
		resume: false,
		onStatus,
	});
	await downloadPinnedFile({
		url: hfResolveUrl(KAPITSA_DFLASH_REPO, KAPITSA_DFLASH_REV, "model.safetensors"),
		dest: join(KAPITSA_DFLASH_DIR, "model.safetensors"),
		size: KAPITSA_DFLASH_WEIGHTS_SIZE,
		sha256: KAPITSA_DFLASH_WEIGHTS_SHA256,
		label: "Arete DFlash2 drafter (3.85 GB)",
		cwd: KAPITSA_DFLASH_DIR,
		resume: true,
		onStatus,
	});
	return KAPITSA_DFLASH_DIR;
}

type SafetensorHeaderEntry = {
	dtype?: string;
	shape?: number[];
	data_offsets?: [number, number];
};

async function readSafetensorHeader(filePath: string): Promise<{ headerLen: number; entries: Record<string, SafetensorHeaderEntry> }> {
	const handle = await openFile(filePath, "r");
	try {
		const lenBuf = Buffer.alloc(8);
		const lenRead = await handle.read(lenBuf, 0, 8, 0);
		if (lenRead.bytesRead !== 8) throw new Error(`Truncated safetensors header in ${filePath}`);
		const headerLen = Number(lenBuf.readBigUInt64LE(0));
		if (!Number.isSafeInteger(headerLen) || headerLen <= 2 || headerLen > 16 * 1024 * 1024) {
			throw new Error(`Invalid safetensors header length ${headerLen} in ${filePath}`);
		}
		const hdrBuf = Buffer.alloc(headerLen);
		const hdrRead = await handle.read(hdrBuf, 0, headerLen, 8);
		if (hdrRead.bytesRead !== headerLen) throw new Error(`Truncated safetensors metadata in ${filePath}`);
		const parsed = JSON.parse(hdrBuf.toString("utf8")) as Record<string, SafetensorHeaderEntry>;
		return { headerLen, entries: parsed };
	} finally {
		await handle.close();
	}
}

async function verifyExistingVisionSafetensors(visionPath: string): Promise<string[] | undefined> {
	const info = await stat(visionPath).catch(() => undefined);
	if (!info || info.size <= 8 + KAPITSA_VISION_PAYLOAD_BYTES) return undefined;
	try {
		const { headerLen, entries } = await readSafetensorHeader(visionPath);
		if (info.size !== 8 + headerLen + KAPITSA_VISION_PAYLOAD_BYTES) return undefined;
		const visualEntries = Object.entries(entries)
			.filter(([key, val]) => key.startsWith("model.visual.") && Array.isArray(val?.data_offsets))
			.sort((a, b) => (a[1].data_offsets![0] - b[1].data_offsets![0]) || a[0].localeCompare(b[0]));
		if (visualEntries.length === 0) return undefined;
		let expectedOffset = 0;
		for (const [, val] of visualEntries) {
			const [start, end] = val.data_offsets!;
			if (start !== expectedOffset || end < start) return undefined;
			expectedOffset = end;
		}
		if (expectedOffset !== KAPITSA_VISION_PAYLOAD_BYTES) return undefined;
		const payloadOffset = 8 + headerLen;
		const stampFile = `${visionPath}.sha256`;
		const stamped = await readJson<{ size?: number; mtimeMs?: number; payloadSha256?: string }>(stampFile);
		if (
			stamped?.size !== info.size ||
			stamped.mtimeMs !== info.mtimeMs ||
			stamped.payloadSha256 !== KAPITSA_VISION_PAYLOAD_SHA256
		) {
			if ((await sha256OfFile(visionPath, payloadOffset)) !== KAPITSA_VISION_PAYLOAD_SHA256) return undefined;
			await writeJsonAtomic(stampFile, {
				size: info.size,
				mtimeMs: info.mtimeMs,
				payloadSha256: KAPITSA_VISION_PAYLOAD_SHA256,
			});
		}
		return visualEntries.map(([key]) => key);
	} catch {
		return undefined;
	}
}

async function ensureKapitsaVision(onStatus?: StatusCallback): Promise<{ dir: string; visualKeys: string[] }> {
	await mkdir(KAPITSA_VISION_DIR, { recursive: true });
	await downloadPinnedFile({
		url: hfResolveUrl(KAPITSA_VISION_REPO, KAPITSA_VISION_REV, "preprocessor_config.json"),
		dest: join(KAPITSA_VISION_DIR, "preprocessor_config.json"),
		size: KAPITSA_VISION_PREPROC_SIZE,
		sha256: KAPITSA_VISION_PREPROC_SHA256,
		label: "Arete vision preprocessor",
		cwd: KAPITSA_VISION_DIR,
		resume: false,
		onStatus,
	});

	const visionPath = join(KAPITSA_VISION_DIR, "vision.safetensors");
	const existingKeys = await verifyExistingVisionSafetensors(visionPath);
	if (existingKeys) return { dir: KAPITSA_VISION_DIR, visualKeys: existingKeys };

	const shardUrl = hfResolveUrl(KAPITSA_VISION_REPO, KAPITSA_VISION_REV, KAPITSA_VISION_SHARD);
	const headerFile = join(KAPITSA_VISION_DIR, "shard-header.bin");
	const expectedHdrEnd = 8 + KAPITSA_VISION_HEADER_LEN - 1;
	onStatus?.("reading Arete vision header");
	await runLogged(
		"/usr/bin/curl",
		["-fL", "--retry", "3", "--range", `0-${expectedHdrEnd}`, "-o", headerFile, shardUrl],
		KAPITSA_VISION_DIR,
		"fetch Arete vision header",
		{ onStatus },
	);
	const headerBytes = await stat(headerFile).catch(() => undefined);
	if (!headerBytes || headerBytes.size !== 8 + KAPITSA_VISION_HEADER_LEN) {
		await removeFile(headerFile);
		throw new Error(`Unexpected Arete vision header size: ${headerBytes?.size ?? 0}`);
	}
	if ((await sha256OfFile(headerFile)) !== KAPITSA_VISION_HEADER_SHA256) {
		await removeFile(headerFile);
		throw new Error(`Arete vision header SHA-256 mismatch (expected ${KAPITSA_VISION_HEADER_SHA256})`);
	}

	const { headerLen, entries } = await readSafetensorHeader(headerFile);
	if (headerLen !== KAPITSA_VISION_HEADER_LEN) {
		await removeFile(headerFile);
		throw new Error(`Unexpected Arete vision header length: ${headerLen}`);
	}
	const visualEntries = Object.entries(entries)
		.filter(([key, val]) => key.startsWith("model.visual.") && Array.isArray(val?.data_offsets))
		.sort((a, b) => (a[1].data_offsets![0] - b[1].data_offsets![0]) || a[0].localeCompare(b[0]));

	let cursor = KAPITSA_VISION_PAYLOAD_OFFSET;
	const rebasedHeader: Record<string, SafetensorHeaderEntry> = {};
	for (const [key, val] of visualEntries) {
		const [start, end] = val.data_offsets!;
		if (start !== cursor || end < start) {
			throw new Error(`Arete vision tensor ${key} is not contiguous at ${cursor} (got [${start}, ${end}))`);
		}
		cursor = end;
		rebasedHeader[key] = {
			...val,
			data_offsets: [start - KAPITSA_VISION_PAYLOAD_OFFSET, end - KAPITSA_VISION_PAYLOAD_OFFSET],
		};
	}
	if (cursor !== KAPITSA_VISION_PAYLOAD_END) {
		throw new Error(`Arete vision span mismatch: ended at ${cursor}, expected ${KAPITSA_VISION_PAYLOAD_END}`);
	}

	const absStart = 8 + headerLen + KAPITSA_VISION_PAYLOAD_OFFSET;
	const absEnd = 8 + headerLen + KAPITSA_VISION_PAYLOAD_END - 1;
	const payloadPart = join(KAPITSA_VISION_DIR, "vision.payload.part");
	let have = (await stat(payloadPart).catch(() => undefined))?.size ?? 0;
	if (have > KAPITSA_VISION_PAYLOAD_BYTES) {
		await removeFile(payloadPart);
		have = 0;
	}
	if (have < KAPITSA_VISION_PAYLOAD_BYTES) {
		onStatus?.("downloading Arete vision encoder (921 MB)");
		if (have === 0) {
			await runLogged(
				"/usr/bin/curl",
				["-fL", "--retry", "3", "--range", `${absStart}-${absEnd}`, "-o", payloadPart, shardUrl],
				KAPITSA_VISION_DIR,
				"download Arete vision payload",
				{ onStatus, progressPrefix: "downloading Arete vision encoder" },
			);
		} else {
			// curl rejects -C - paired with --range; fetch the remaining suffix cleanly and append.
			const resumeChunk = join(KAPITSA_VISION_DIR, "vision.payload.resume");
			await removeFile(resumeChunk);
			await runLogged(
				"/usr/bin/curl",
				["-fL", "--retry", "3", "--range", `${absStart + have}-${absEnd}`, "-o", resumeChunk, shardUrl],
				KAPITSA_VISION_DIR,
				"resume Arete vision payload",
				{ onStatus, progressPrefix: "downloading Arete vision encoder" },
			);
			await pipeline(createReadStream(resumeChunk), createWriteStream(payloadPart, { flags: "a" }));
			await removeFile(resumeChunk);
		}
	}

	const payloadStat = await stat(payloadPart).catch(() => undefined);
	if (!payloadStat || payloadStat.size !== KAPITSA_VISION_PAYLOAD_BYTES) {
		await removeFile(payloadPart);
		throw new Error(`Arete vision payload size mismatch: expected ${KAPITSA_VISION_PAYLOAD_BYTES}, got ${payloadStat?.size ?? 0}`);
	}
	if ((await sha256OfFile(payloadPart)) !== KAPITSA_VISION_PAYLOAD_SHA256) {
		await removeFile(payloadPart);
		throw new Error(`Arete vision payload SHA-256 mismatch (expected ${KAPITSA_VISION_PAYLOAD_SHA256})`);
	}

	const rawJson = Buffer.from(JSON.stringify(rebasedHeader), "utf8");
	const pad = (8 - (rawJson.length % 8)) % 8;
	const paddedHeader = Buffer.concat([rawJson, Buffer.alloc(pad, 0x20)]);
	const lenPrefix = Buffer.alloc(8);
	lenPrefix.writeBigUInt64LE(BigInt(paddedHeader.length), 0);

	const visionPart = join(KAPITSA_VISION_DIR, "vision.safetensors.part");
	await removeFile(visionPart);
	await writeFile(visionPart, Buffer.concat([lenPrefix, paddedHeader]));
	await pipeline(createReadStream(payloadPart), createWriteStream(visionPart, { flags: "a" }));
	await rename(visionPart, visionPath);
	await removeFile(payloadPart);
	await removeFile(headerFile);

	const finalStat = await stat(visionPath);
	await writeJsonAtomic(`${visionPath}.sha256`, {
		size: finalStat.size,
		mtimeMs: finalStat.mtimeMs,
		payloadSha256: KAPITSA_VISION_PAYLOAD_SHA256,
	});
	return { dir: KAPITSA_VISION_DIR, visualKeys: visualEntries.map(([key]) => key) };
}

function kapitsaBaseModelDir(): string {
	return join(KAPITSA_HOME, "models", `${KAPITSA_MODEL_REPO.replace(/\//g, "--")}@${KAPITSA_MODEL_REV}`);
}

async function isBaseModelComplete(baseDir: string): Promise<boolean> {
	const manifest = await readJson<{
		commit?: string;
		completed_at?: string;
		files?: Array<{ path?: string; size?: number }>;
	}>(join(baseDir, ".kapitsa", "manifest.json"));
	if (!manifest || manifest.commit !== KAPITSA_MODEL_REV || !manifest.completed_at || !Array.isArray(manifest.files) || manifest.files.length === 0) {
		return false;
	}
	for (const entry of manifest.files) {
		if (!entry.path || typeof entry.size !== "number") return false;
		const info = await stat(join(baseDir, entry.path)).catch(() => undefined);
		if (!info || info.size !== entry.size) return false;
	}
	return true;
}

async function ensureKapitsaBaseModel(bin: string, onStatus?: StatusCallback): Promise<string> {
	const baseDir = kapitsaBaseModelDir();
	if (await isBaseModelComplete(baseDir)) return baseDir;
	await mkdir(KAPITSA_HOME, { recursive: true });
	onStatus?.("downloading Arete-27B-pi weights (15.15 GB)");
	await runLogged(bin, ["pull", kapitsaModelSpec()], KAPITSA_DIR, "pull Arete-27B-pi", {
		onStatus,
		progressPrefix: "downloading Arete-27B-pi",
		env: { ...process.env, KAPITSA_HOME, KAPITSA_NO_PROMPT: "1", NO_COLOR: "1" },
	});
	if (!(await isBaseModelComplete(baseDir))) {
		throw new Error(`Kapitsa finished pulling ${kapitsaModelSpec()}, but model files are incomplete in ${baseDir}`);
	}
	return baseDir;
}

async function ensureSymlinkTarget(target: string, linkPath: string): Promise<void> {
	const resolvedTarget = resolve(target);
	const current = await readlink(linkPath).catch(() => undefined);
	if (current && resolve(current) === resolvedTarget) return;
	await rm(linkPath, { recursive: true, force: true });
	await symlink(resolvedTarget, linkPath);
}

async function writeTextIfChanged(filePath: string, nextContent: string): Promise<void> {
	const current = await readFile(filePath, "utf8").catch(() => undefined);
	if (current === nextContent) return;
	await rm(filePath, { recursive: true, force: true });
	const tmp = `${filePath}.${process.pid}.${writeSeq++}.tmp`;
	await writeFile(tmp, nextContent, "utf8");
	await rename(tmp, filePath);
}

async function ensureKapitsaOverlayModel(baseDir: string, visionDir: string, visualKeys: string[]): Promise<string> {
	await mkdir(KAPITSA_OVERLAY_DIR, { recursive: true });
	const expectedEntries = new Set<string>(["config.json", "model.safetensors.index.json", "vision.safetensors", "preprocessor_config.json"]);

	for (const entry of await readdir(baseDir)) {
		if (entry === ".kapitsa" || entry === "config.json" || entry === "model.safetensors.index.json") continue;
		expectedEntries.add(entry);
		await ensureSymlinkTarget(join(baseDir, entry), join(KAPITSA_OVERLAY_DIR, entry));
	}
	await ensureSymlinkTarget(join(visionDir, "vision.safetensors"), join(KAPITSA_OVERLAY_DIR, "vision.safetensors"));
	await ensureSymlinkTarget(join(visionDir, "preprocessor_config.json"), join(KAPITSA_OVERLAY_DIR, "preprocessor_config.json"));

	for (const existing of await readdir(KAPITSA_OVERLAY_DIR)) {
		if (!expectedEntries.has(existing)) {
			await rm(join(KAPITSA_OVERLAY_DIR, existing), { recursive: true, force: true });
		}
	}

	const baseCfg = JSON.parse(await readFile(join(baseDir, "config.json"), "utf8")) as Record<string, unknown>;
	baseCfg.vision_config = KAPITSA_VISION_CONFIG;
	await writeTextIfChanged(join(KAPITSA_OVERLAY_DIR, "config.json"), `${JSON.stringify(baseCfg, null, 4)}\n`);

	const baseIndex = JSON.parse(await readFile(join(baseDir, "model.safetensors.index.json"), "utf8")) as {
		metadata?: Record<string, unknown>;
		weight_map?: Record<string, string>;
	};
	const weightMap: Record<string, string> = { ...(baseIndex.weight_map ?? {}) };
	for (const key of visualKeys) weightMap[key] = "vision.safetensors";
	await writeTextIfChanged(
		join(KAPITSA_OVERLAY_DIR, "model.safetensors.index.json"),
		`${JSON.stringify({ ...baseIndex, weight_map: weightMap }, null, 2)}\n`,
	);

	return KAPITSA_OVERLAY_DIR;
}

async function waitForKapitsaReady(child: ChildProcess, logOffset: number): Promise<void> {
	const deadline = Date.now() + READY_TIMEOUT_MS;
	while (Date.now() < deadline) {
		if (child.exitCode !== null || child.signalCode !== null) {
			throw new Error(`kapitsa serve exited before it was ready; see ${KAPITSA_LOG_FILE}`);
		}
		if (runtimeDisposed || shuttingDown) throw new Error("kapitsa startup cancelled");
		const probe = await probeKapitsaEndpoint();
		if (isVerifiedKapitsaModel(probe)) {
			const raw = await readFile(KAPITSA_LOG_FILE).catch(() => Buffer.alloc(0));
			const logSlice = raw.subarray(logOffset).toString("utf8");
			if (logSlice.includes("engine ready:")) {
				if (/DFlash2:[^\n]*(?:left out:|does not fit|no drafter found)/i.test(logSlice)) {
					await stopOwnedKapitsa();
					throw new Error(`Kapitsa started without DFlash2 speculative decoding; see ${KAPITSA_LOG_FILE}`);
				}
				if (!/DFlash2:[^\n]*allocated at load|KFlash \(DFlash2\)/.test(logSlice)) {
					await stopOwnedKapitsa();
					throw new Error(`Kapitsa startup log did not confirm DFlash2 drafter load; see ${KAPITSA_LOG_FILE}`);
				}
				if (!/engine ready:[^\n]*images on/.test(logSlice)) {
					await stopOwnedKapitsa();
					throw new Error(`Kapitsa startup log did not confirm Qwen3.5 ViT image encoder; see ${KAPITSA_LOG_FILE}`);
				}
				return;
			}
		}
		await sleep(LOG_POLL_MS);
	}
	await stopOwnedKapitsa();
	throw new Error(`kapitsa serve was not ready after ${Math.round(READY_TIMEOUT_MS / 1000)}s; see ${KAPITSA_LOG_FILE}`);
}

async function startKapitsaServer(bin: string, modelDir: string, dflashDir: string, onStatus?: StatusCallback): Promise<void> {
	await mkdir(KAPITSA_HOME, { recursive: true });
	const env: NodeJS.ProcessEnv = {
		...process.env,
		KAPITSA_HOME,
		KAPITSA_NO_PROMPT: "1",
		NO_COLOR: "1",
	};
	const contextSize = kapitsaDefaultContext();
	onStatus?.(`starting Kapitsa (${KAPITSA_MODEL_ID}, ${(contextSize / 1024).toFixed(0)}K ctx)`);
	const logOffset = (await stat(KAPITSA_LOG_FILE).catch(() => undefined))?.size ?? 0;
	const logFd = openSync(KAPITSA_LOG_FILE, "a");
	let child: ChildProcess;
	try {
		child = spawn(
			bin,
			[
				"serve",
				"--model",
				modelDir,
				"--model-id",
				KAPITSA_MODEL_ID,
				"--private",
				"--local",
				"--host",
				KAPITSA_HOST,
				"--port",
				String(KAPITSA_PORT),
				"--context",
				String(contextSize),
				"--slots",
				"1",
				"--dflash",
				dflashDir,
				"--profile",
				"fast",
				"--disk-cache",
				"0",
				"--idle-unload",
				"auto",
			],
			{ cwd: KAPITSA_DIR, detached: true, stdio: ["ignore", logFd, logFd], env },
		);
	} finally {
		closeSync(logFd);
	}
	child.unref();
	await recordStartedServer<KapitsaServerState>(KAPITSA_STATE_FILE, child, {
		version: KAPITSA_VERSION,
		modelDir,
		dflashDir,
		context: contextSize,
	});
	await waitForKapitsaReady(child, logOffset);
}

async function stopOwnedKapitsa(): Promise<void> {
	const state = await ownedServer<KapitsaServerState>(KAPITSA_STATE_FILE);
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
	await removeFile(KAPITSA_STATE_FILE);
}

async function makeRoomForDs4(onStatus?: StatusCallback): Promise<void> {
	if (soldMemoryGb() >= 192) return;
	const state = await ownedServer<KapitsaServerState>(KAPITSA_STATE_FILE);
	const listeningPids = await findListeningPidsOnPort(KAPITSA_PORT);
	const kapitsaPid = await anyListeningKapitsaPid(listeningPids);
	if (!state && !kapitsaPid) return;

	const otherLeases = await otherLiveLeases(KAPITSA_CLIENT_DIR);
	if (otherLeases > 0) {
		throw new Error(
			"Arete-27B-pi (Kapitsa) is running in another pi session and keeps ~19 GB resident, so DeepSeek V4.1 (~107 GiB) would not fit beside it. Close the other pi windows using kapitsa/arete-27b-pi, then try again.",
		);
	}
	if (state && kapitsaPid && state.pid !== kapitsaPid) {
		throw new Error(
			`An external Kapitsa server (pid ${kapitsaPid}) is running on ${KAPITSA_HOST}:${KAPITSA_PORT}, so DeepSeek V4.1 (~107 GiB) would not fit beside it. Stop that Kapitsa process, then try again.`,
		);
	}
	if (!state && kapitsaPid) {
		throw new Error(
			`An external Kapitsa server (pid ${kapitsaPid}) is running on ${KAPITSA_HOST}:${KAPITSA_PORT}, so DeepSeek V4.1 (~107 GiB) would not fit beside it. Stop that Kapitsa process, then try again.`,
		);
	}
	if (state && (!kapitsaPid || state.pid === kapitsaPid)) {
		onStatus?.("stopping idle Kapitsa server before DeepSeek V4.1");
		await removeFile(KAPITSA_LEASE_FILE);
		kapitsaLeaseHeld = false;
		await stopOwnedKapitsa();
	}
}

async function makeRoomForKapitsa(onStatus?: StatusCallback): Promise<void> {
	if (soldMemoryGb() >= 192) return;
	// Lock order invariant: withKamiLock is already held; withLock is acquired inner.
	await withLock(async () => {
		const activeAgent = await readActiveAgentState();
		if (activeAgent) {
			throw new Error(
				`ds4-agent is running in pi process ${activeAgent.pid} (~107 GiB resident), so Arete-27B-pi would not fit beside it. Exit ds4-agent, then try again.`,
			);
		}
		await pruneLeases();
		const ownStart = await getOwnProcessStart();
		const otherLeases = (await readActiveLeases()).filter(
			(lease) => lease.pid !== process.pid || lease.processStart !== ownStart,
		);
		const state = await readState();
		const statePid = state?.pid && isPidAlive(state.pid) && (await looksLikeDs4Server(state.pid)) ? state.pid : undefined;
		const listeningPid = await findListeningDs4ServerPid();
		const serverPid = statePid ?? listeningPid;
		if (!serverPid) {
			if (state?.pid) await clearState();
			return;
		}
		if (otherLeases.length > 0) {
			throw new Error(
				"ds4-server is in use by another pi session, and DeepSeek V4.1 keeps about 107 GiB resident, so Arete-27B-pi would not fit beside it. Quit the other pi windows using ds4/deepseek-v4-flash, then try again.",
			);
		}
		if (listeningPid && (!statePid || listeningPid !== statePid)) {
			throw new Error(
				`An external ds4-server (pid ${listeningPid}) is running on ${API_BASE_URL}, and DeepSeek V4.1 keeps about 107 GiB resident, so Arete-27B-pi would not fit beside it. Stop that ds4-server, then try again.`,
			);
		}
		if (await serverHasClients(serverPid)) {
			throw new Error(`ds4-server pid ${serverPid} still has active HTTP clients; try again once those requests finish.`);
		}
		await stopOwnedDs4ServerLocked(serverPid, state, "stopping idle ds4-server for Arete-27B-pi", onStatus);
	}, LOCK_TIMEOUT_MS);
}

async function kapitsaSessionHealthy(): Promise<boolean> {
	const probe = await probeKapitsaEndpoint();
	if (!isVerifiedKapitsaModel(probe)) return false;
	if (kapitsaUsingExternal) return KAPITSA_ALLOW_EXTERNAL;
	if (!kapitsaLeaseHeld) return false;
	const state = await ownedServer<KapitsaServerState>(KAPITSA_STATE_FILE);
	if (!state) return false;
	const listening = await findListeningPidsOnPort(KAPITSA_PORT);
	return listening.includes(state.pid) && (await looksLikeKapitsaServer(state.pid));
}

async function ensureKapitsaReady(onStatus?: StatusCallback): Promise<void> {
	const problem = KAPITSA_UNPINNED ? undefined : kapitsaHardwareProblem();
	if (problem) throw new Error(problem);

	await withKamiLock(async () => {
		const state = await ownedServer<KapitsaServerState>(KAPITSA_STATE_FILE);
		const listeningPids = await findListeningPidsOnPort(KAPITSA_PORT);
		const probe = listeningPids.length > 0 || !state ? await probeKapitsaEndpoint() : { ok: false };

		// Explicit external opt-in: validate endpoint serves arete-27b-pi via Kapitsa and never own/stop it.
		if (KAPITSA_ALLOW_EXTERNAL) {
			const isManagedState = !!(state && listeningPids.includes(state.pid) && (await looksLikeKapitsaServer(state.pid)));
			if (!isManagedState) {
				if (listeningPids.length === 0 && !probe.ok) {
					throw new Error(
						`PI_KAMI_KAPITSA_EXTERNAL=1 is set, but nothing is reachable on http://${KAPITSA_HOST}:${KAPITSA_PORT}. ` +
							`Start your external Kapitsa server with \`--model-id ${KAPITSA_MODEL_ID} --host ${KAPITSA_HOST} --port ${KAPITSA_PORT}\`, or unset PI_KAMI_KAPITSA_EXTERNAL.`,
					);
				}
				if (!isVerifiedKapitsaModel(probe)) {
					throw new Error(
						`PI_KAMI_KAPITSA_EXTERNAL=1 is set, but http://${KAPITSA_HOST}:${KAPITSA_PORT}/v1/models does not report an active Kapitsa model with id "${KAPITSA_MODEL_ID}" (found ${probe.summary ?? "none"}).`,
					);
				}
				kapitsaUsingExternal = true;
				kapitsaLeaseHeld = false;
				return;
			}
		}

		// Refuse any unowned / unverified listener on port 11505 when PI_KAMI_KAPITSA_EXTERNAL is unset.
		if (!state && (listeningPids.length > 0 || probe.ok)) {
			const pidNote = listeningPids.length > 0 ? ` (pid ${listeningPids.join(", ")})` : "";
			if (isVerifiedKapitsaModel(probe) || (await anyListeningKapitsaPid(listeningPids))) {
				throw new Error(
					`An unowned Kapitsa server is already listening on http://${KAPITSA_HOST}:${KAPITSA_PORT}${pidNote}${probe.model?.id ? ` serving "${probe.model.id}"` : ""}. ` +
						`Stop it, or set PI_KAMI_KAPITSA_EXTERNAL=1 to intentionally reuse an external ${KAPITSA_MODEL_ID} server.`,
				);
			}
			throw new Error(
				`Port ${KAPITSA_HOST}:${KAPITSA_PORT} is already in use${pidNote}, and it is not a verified pi-kami Kapitsa instance. ` +
					`Stop it with \`lsof -nP -iTCP:${KAPITSA_PORT} -sTCP:LISTEN\`, then retry.`,
			);
		}

		const bin = await resolveKapitsaBinary(onStatus);
		const dflashDir = await ensureKapitsaDFlash(onStatus);
		const baseDir = await ensureKapitsaBaseModel(bin, onStatus);
		const { dir: visionDir, visualKeys } = await ensureKapitsaVision(onStatus);
		const overlayDir = await ensureKapitsaOverlayModel(baseDir, visionDir, visualKeys);

		if (state) {
			const expectedContext = kapitsaDefaultContext();
			const matchesOwned =
				listeningPids.includes(state.pid) &&
				(await looksLikeKapitsaServer(state.pid)) &&
				isVerifiedKapitsaModel(probe) &&
				state.version === KAPITSA_VERSION &&
				state.dflashDir === dflashDir &&
				state.modelDir === overlayDir &&
				state.context === expectedContext &&
				(await modelDisplayMatchesDir(probe.model?.display_name, overlayDir));
			if (matchesOwned) {
				await writeEngineLease(KAPITSA_LEASE_FILE);
				kapitsaLeaseHeld = true;
				kapitsaUsingExternal = false;
				return;
			}
			const otherLeases = await otherLiveLeases(KAPITSA_CLIENT_DIR);
			if (otherLeases > 0) {
				throw new Error(
					`Existing Kapitsa server pid ${state.pid} is out of date or serving a different configuration while ${otherLeases} other pi session(s) still hold a lease. Quit those sessions and retry.`,
				);
			}
			onStatus?.("restarting outdated Kapitsa server");
			await stopOwnedKapitsa();
			const remainingPids = await findListeningPidsOnPort(KAPITSA_PORT);
			if (remainingPids.length > 0) {
				throw new Error(
					`Port ${KAPITSA_HOST}:${KAPITSA_PORT} is still in use (pid ${remainingPids.join(", ")}) after stopping outdated Kapitsa pid ${state.pid}. Stop it with \`lsof -nP -iTCP:${KAPITSA_PORT} -sTCP:LISTEN\`, then retry.`,
				);
			}
		}

		await makeRoomForKapitsa(onStatus);
		await startKapitsaServer(bin, overlayDir, dflashDir, onStatus);
		await writeEngineLease(KAPITSA_LEASE_FILE);
		kapitsaLeaseHeld = true;
		kapitsaUsingExternal = false;
	});
}

function kapitsaPayload(payload: unknown): unknown | undefined {
	if (!isProviderPayload(payload)) return undefined;
	return withReproducibleSeed(payload);
}

async function releaseKapitsa(): Promise<void> {
	if (!kapitsaLeaseHeld || kapitsaUsingExternal) {
		kapitsaLeaseHeld = false;
		kapitsaUsingExternal = false;
		return;
	}
	kapitsaLeaseHeld = false;
	await withKamiLock(async () => {
		await removeFile(KAPITSA_LEASE_FILE);
		if ((await otherLiveLeases(KAPITSA_CLIENT_DIR)) > 0) return;
		await stopOwnedKapitsa();
	}, false);
}

// Suggest the default 32 GB+ Arete-27B-pi tier when a smaller Mac tries the 128 GB ds4 tier.
function smallMacAlternative(): string {
	if (!kapitsaHardwareProblem()) return "Use the default kapitsa/arete-27b-pi model to run Arete-27B-pi through Kapitsa instead, or use";
	return "";
}

function registerKapitsaProvider(pi: ExtensionAPI): void {
	if (process.platform !== "darwin" || (!KAPITSA_UNPINNED && kapitsaHardwareProblem())) return;
	const contextWindow = kapitsaDefaultContext();
	pi.registerProvider(KAPITSA_PROVIDER_ID, {
		name: "Arete-27B-pi (Kapitsa local)",
		baseUrl: KAPITSA_BASE_URL,
		api: "openai-completions",
		apiKey: "local",
		streamSimple: (async (model: any, context: any, options?: any) => {
			if (kapitsaPendingStartupError) {
				const err = kapitsaPendingStartupError;
				kapitsaPendingStartupError = undefined;
				throw err;
			}
			if (!(await kapitsaSessionHealthy())) {
				await ensureKapitsaReady();
			}
			return delegatePiStreamSimple(model, context, options);
		}) as any,
		models: [
			{
				id: KAPITSA_MODEL_ID,
				name: "Arete-27B-pi (Kapitsa local)",
				reasoning: true,
				thinkingLevelMap: {
					minimal: "low",
					low: "low",
					medium: "medium",
					high: "xhigh",
					xhigh: "xhigh",
					max: null,
				},
				input: ["text", "image"],
				contextWindow,
				maxTokens: KAPITSA_MAX_TOKENS,
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
				compat: {
					supportsStore: false,
					supportsReasoningEffort: true,
					supportsForcedToolChoice: false,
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

// pi identifies git packages by URL, so installing from both the old pi-ds4
// URL and the pi-kami URL loads two copies. The first copy stays active; a copy
// from another directory only explains how to remove the duplicate. /reload
// loads the same directory again, so it is not affected.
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
	leaseActive = false;
	watchdogPid = undefined;
	legacyWatchdogsCleaned = false;
	kapitsaLeaseHeld = false;
	kapitsaUsingExternal = false;
	ds4PendingStartupError = undefined;
	kapitsaPendingStartupError = undefined;
	startupPromise = undefined;
	activeSetupChild = undefined;
	resolvedRuntimeDir = undefined;

	// Register Arete-27B-pi (Kapitsa, 32 GB+ Apple Silicon / macOS 14.0+) first as the default tier,
	// keeping DeepSeek V4.1 Flash (ds4, 128 GB Apple Silicon) intact as the heavy tier.
	registerKapitsaProvider(pi);
	registerDs4Provider(pi);
	registerDs4Command(pi);
	registerDs4AgentCommand(pi);

	const runDs4StartupWithNotify = async (notifyUi: (message: string, level: "info" | "error") => void) => {
		const alreadyReady = await checkHttpReady();
		let lastNotification: string | undefined;
		const notifyStatus: StatusCallback | undefined = alreadyReady
			? undefined
			: (message) => {
					if (!message || message === lastNotification) return;
					if (/^ds4-server starting \(\d+s\)$/.test(message)) return;
					lastNotification = message;
					notifyUi(message, "info");
				};

		try {
			notifyStatus?.("preparing ds4-server");
			await ensureServerManaged(notifyStatus);
			if (!alreadyReady) notifyUi("ds4-server ready", "info");
		} catch (error) {
			notifyUi(`ds4-server startup failed: ${describeError(error)}`, "error");
			throw error;
		}
	};

	pi.on("before_agent_start", async (_event, ctx) => {
		const notify = (message: string | undefined) => {
			if (message) ctx.ui.notify(message, "info");
		};
		if (isKapitsaModel(ctx.model)) {
			kapitsaPendingStartupError = undefined;
			if (await kapitsaSessionHealthy()) return;
			try {
				await ensureKapitsaReady(notify);
				ctx.ui.notify("Arete-27B-pi ready", "info");
			} catch (error) {
				const err = error instanceof Error ? error : new Error(describeError(error));
				kapitsaPendingStartupError = err;
				ctx.ui.notify(`Arete-27B-pi startup failed: ${describeError(err)}`, "error");
				throw err;
			}
			return;
		}
		if (ctx.model?.provider === PROVIDER_ID && ctx.model?.id === MODEL_ID) {
			ds4PendingStartupError = undefined;
			try {
				await runDs4StartupWithNotify((msg, level) => ctx.ui.notify(msg, level));
			} catch (error) {
				const err = error instanceof Error ? error : new Error(describeError(error));
				ds4PendingStartupError = err;
				throw err;
			}
		}
	});

	pi.on("before_provider_request", (event, ctx) => {
		if (isKapitsaModel(ctx.model)) return kapitsaPayload(event.payload);
	});

	pi.on("before_provider_request", async (event, ctx) => {
		if (ctx.model?.provider !== PROVIDER_ID || ctx.model?.id !== MODEL_ID) return;
		const seededPayload = withReproducibleSeed(event.payload);
		await runDs4StartupWithNotify((msg, level) => ctx.ui.notify(msg, level));
		return seededPayload;
	});

	pi.on("session_shutdown", async (event, ctx) => {
		runtimeDisposed = true;
		stopHeartbeat();
		killActiveSetupChild();

		try {
			if (startupPromise) await Promise.race([startupPromise.catch(() => {}), sleep(5_000)]);
		} catch {}

		// Session switches and /reload immediately create another extension instance
		// in the same pi process. Keep the lease for those hand-offs.
		if (event.reason !== "quit") return;

		shuttingDown = true;
		try {
			await stopServerIfUnused();
		} catch (error) {
			if (!isLockTimeout(error)) ctx.ui.notify(`ds4-server shutdown failed: ${describeError(error)}`, "error");
		}
		try {
			await releaseKapitsa();
		} catch (error) {
			ctx.ui.notify(`kapitsa shutdown failed: ${describeError(error)}`, "error");
		}
	});
}
