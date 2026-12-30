// not Bend: existing pi-kami TypeScript HTTP/extension adapter; port-selection, URL-port/response-success/span-source/extract-result/decide-shape validation, confidence-holding and shorthand-spec decisions live in systemone/kernel.bend.
/**
 * Local System One sampling (kami_decide -> POST /v1/systemone) and typed
 * extraction (kami_extract -> POST /v1/clairic) for pi-kami v0.9.0.
 *
 * Works against any System One–enabled Splash (Apple Silicon, :11508 / :11531)
 * or YASAKANI (NVIDIA DGX Spark :18088, RTX 5090/4090 :8767, or custom URL via
 * PI_KAMI_BASE_URL), with graceful HTTP 404/501 diagnostics when pointing at an
 * unpatched Splash 1.7.7 server.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { readFile } from "node:fs/promises";
import { extname, isAbsolute, resolve } from "node:path";
import SystemOneKernel, { type ConfState, type DecideAnswerShape, type PortBackend, type PortSlot, type SuccessFlag, type UrlPortState } from "./systemone/kernel.mjs";

export const KAMI_DECIDE_TOOL_NAME = "kami_decide";
export const KAMI_EXTRACT_TOOL_NAME = "kami_extract";
export const KAMI_DECIDE_COMMAND_NAME = "kami-decide";
export const KAMI_EXTRACT_COMMAND_NAME = "kami-extract";

export const KAMI_ENDPOINT_PRESETS = {
	max: "http://127.0.0.1:11508",
	"max-alt": "http://127.0.0.1:11531",
	dgx: "http://127.0.0.1:18088",
	msi: "http://127.0.0.1:8767",
} as const;

export type KamiEndpointPreset = keyof typeof KAMI_ENDPOINT_PRESETS;
export type SystemOneDebias = "none" | "reverse" | "independent";

const DEBIAS_MODES = new Set<SystemOneDebias>(["none", "reverse", "independent"]);
const SCALAR_TYPES = new Set(["text", "number", "date", "time", "datetime", "duration"]);
const TIMEOUT_MS = 120_000;
const MAX_RETRIES = 2;
const MAX_QUESTIONS_PER_REQUEST = 16;
const DEFAULT_MIN_CONFIDENCE = 0.8;
const MAX_IMAGES = 4;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_TOTAL_IMAGE_BYTES = 8 * 1024 * 1024;
const MEDIA_TYPES: Record<string, string> = {
	".png": "image/png",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".webp": "image/webp",
};

const retryBaseMs = (env: NodeJS.ProcessEnv = process.env) => Number(env.PI_KAMI_RETRY_BASE_MS) || 300;

/**
 * Normalize a PI_KAMI_BASE_URL value into a clean server base URL without trailing
 * slashes or /v1[/systemone|/clairic|/extract] path suffixes.
 *
 * Accepts:
 * - Named presets: "max" (:11508), "max-alt" (:11531), "dgx" (:18088), "msi" (:8767)
 * - Port shorthand: ":18088" or "18088" -> "http://127.0.0.1:18088"
 * - Host:port without scheme: "192.168.1.71:8767" -> "http://192.168.1.71:8767"
 * - Full URLs: "http://127.0.0.1:18088", "http://127.0.0.1:18088/v1", "https://host/prefix/"
 */
export function normalizeKamiBaseUrl(raw: string): string {
	const trimmed = raw.trim();
	if (!trimmed) {
		throw new Error("PI_KAMI_BASE_URL must not be empty");
	}
	const lower = trimmed.toLowerCase();
	if (lower in KAMI_ENDPOINT_PRESETS) {
		return KAMI_ENDPOINT_PRESETS[lower as KamiEndpointPreset];
	}

	let candidate = trimmed;
	if (/^:?\d{1,5}$/.test(candidate)) {
		const port = Number(candidate.replace(/^:/, ""));
		if (!Number.isInteger(port) || port < 1 || port > 65535) {
			throw new Error(`Invalid port in PI_KAMI_BASE_URL: "${raw}"`);
		}
		candidate = `http://127.0.0.1:${port}`;
	} else if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(candidate)) {
		candidate = `http://${candidate}`;
	}

	let parsed: URL;
	try {
		parsed = new URL(candidate);
	} catch {
		throw new Error(`Invalid PI_KAMI_BASE_URL: "${raw}"`);
	}
	if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
		throw new Error(`Unsupported scheme in PI_KAMI_BASE_URL ("${parsed.protocol}"); use http:// or https://`);
	}
	let portState: UrlPortState;
	if (parsed.port === "") {
		portState = { $: "UpImplicit" };
	} else {
		const portNum = Number(parsed.port);
		portState =
			Number.isInteger(portNum) && portNum >= 1 && portNum <= 65535
				? { $: "UpValid" }
				: { $: "UpInvalid" };
	}
	if (!SystemOneKernel.url_port_allowed(portState)) {
		throw new Error(`Invalid port in PI_KAMI_BASE_URL: "${raw}"`);
	}

	let pathname = parsed.pathname.replace(/\/+$/, "");
	pathname = pathname.replace(/\/v1(?:\/(?:systemone|clairic|extract|chat\/completions|responses|messages|models))?$/i, "");
	return `${parsed.origin}${pathname}`;
}

function parsePortSlot(raw: string | undefined): { slot: PortSlot; port: number } {
	const trimmed = raw?.trim() ?? "";
	if (!trimmed) return { slot: { $: "PsUnset" }, port: 0 };
	if (!/^\d{1,5}$/.test(trimmed)) return { slot: { $: "PsInvalid" }, port: 0 };
	const port = Number(trimmed);
	if (!Number.isInteger(port) || port < 1 || port > 65535) return { slot: { $: "PsInvalid" }, port: 0 };
	return { slot: { $: "PsValid" }, port };
}

function portBackendTag(raw: string | undefined): PortBackend {
	switch (raw?.trim().toLowerCase()) {
		case "basalt":
			return { $: "PbBasalt" };
		case "yasakani":
		case "yskn":
			return { $: "PbYasakani" };
		case "ds4":
		case "ds4-server":
			return { $: "PbDs4" };
		case "splash":
		case "mlx":
			return { $: "PbSplash" };
		default:
			return { $: "PbAuto" };
	}
}

export function localProviderPort(env: NodeJS.ProcessEnv = process.env): number {
	const basalt = parsePortSlot(env.PI_KAMI_BASALT_PORT);
	const yasakani = parsePortSlot(env.PI_KAMI_YASAKANI_PORT);
	const ds4 = parsePortSlot(env.PI_KAMI_DS4_PORT);
	const splash = parsePortSlot(env.PI_KAMI_SPLASH_PORT);
	const choice = SystemOneKernel.pick_port(
		portBackendTag(env.PI_KAMI_BACKEND),
		basalt.slot,
		yasakani.slot,
		ds4.slot,
		splash.slot,
	);
	switch (choice.$) {
		case "PcUseBasalt":
			return basalt.port;
		case "PcUseYasakani":
			return yasakani.port;
		case "PcUseDs4":
			return ds4.port;
		case "PcUseSplash":
			return splash.port;
		case "PcDefaultBasalt":
			return 28100;
		case "PcDefaultMain":
			return 11508;
		case "PcRejectBasalt":
			throw new Error("Invalid PI_KAMI_BASALT_PORT");
		case "PcRejectYasakani":
			throw new Error("Invalid PI_KAMI_YASAKANI_PORT");
		case "PcRejectDs4":
			throw new Error("Invalid PI_KAMI_DS4_PORT");
		case "PcRejectSplash":
			throw new Error("Invalid PI_KAMI_SPLASH_PORT");
	}
}

/**
 * Resolve the effective base URL for pi-kami System One calls.
 * Precedence: explicit override -> env.PI_KAMI_BASE_URL -> local provider port.
 */
export function resolveKamiBaseUrl(env: NodeJS.ProcessEnv = process.env, explicitBaseUrl?: string): string {
	const raw = explicitBaseUrl?.trim() || env.PI_KAMI_BASE_URL?.trim();
	if (raw) {
		return normalizeKamiBaseUrl(raw);
	}
	return `http://127.0.0.1:${localProviderPort(env)}`;
}

export function hasExplicitKamiBaseUrl(env: NodeJS.ProcessEnv = process.env): boolean {
	return Boolean(env.PI_KAMI_BASE_URL?.trim());
}

export function resolveSystemOneEndpoint(env: NodeJS.ProcessEnv = process.env, explicitBaseUrl?: string): string {
	return `${resolveKamiBaseUrl(env, explicitBaseUrl)}/v1/systemone`;
}

export function resolveClairicEndpoint(env: NodeJS.ProcessEnv = process.env, explicitBaseUrl?: string): string {
	return `${resolveKamiBaseUrl(env, explicitBaseUrl)}/v1/clairic`;
}

function authHeaders(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
	const headers: Record<string, string> = { "Content-Type": "application/json" };
	const token = env.PI_KAMI_API_KEY?.trim() || env.CLAIRIC_API_TOKEN?.trim() || env.SUBQ_API_KEY?.trim();
	if (token) headers.Authorization = `Bearer ${token}`;
	return headers;
}

export const KAMI_DECIDE_DESCRIPTION =
	"Fast local System One typed judgments via POST /v1/systemone (Clef / SubQ Snap contract): returns structured answers with exact slot probabilities and zero generated text. " +
	"Give it a `state` (string or JSON) and named `questions`; each is a `noul` (yes/no gate, returns P(yes) 0..1), " +
	"a `choice` (pick one of 2-255 named options in `criteria`, returns probabilities per option), or a `score` (an array of 2-10 ordered level descriptions in `criteria`, lowest first; returns a weighted score and probabilities). " +
	'Supports `debias`: "none" (default single pass), "reverse" (forward + reversed option orders with `order_delta`), or "independent" (order-invariant per-option binary scoring + softmax, |dp| == 0.0 across criteria permutations). ' +
	"Routes to PI_KAMI_BASE_URL (Max Splash :11508/:11531, DGX YASAKANI :18088, MSI YASAKANI :8767, or custom URL). Optionally attach up to 4 local images by path.";

// Plain JSON Schema compatible with pi/TypeBox tool registration and plain `bun test`.
export const SNAP_PARAMETERS = {
	type: "object",
	properties: {
		state: {
			description: "The material to judge: a string or any JSON (object/array). Up to ~384K tokens.",
		},
		questions: {
			type: "object",
			description:
				"Named questions (name up to 100 chars); each needs `type` and `instructions`. More than 16 are sent as several requests over the same state and merged.",
			additionalProperties: {
				type: "object",
				properties: {
					type: {
						type: "string",
						enum: ["noul", "choice", "score"],
						description: "noul = yes/no gate, choice = pick one named option, score = ordered level",
					},
					instructions: {
						anyOf: [{ type: "string" }, { type: "object" }],
						description: "What to judge, in natural language (or structured JSON).",
					},
					criteria: {
						description:
							'noul: optional object {"true": ..., "false": ...}. choice: object of 2-255 named options, each name -> description (or null). score: ARRAY of 2-10 level descriptions, lowest first (the API rejects an object here).',
					},
				},
				required: ["type", "instructions"],
			},
		},
		debias: {
			type: "string",
			enum: ["none", "reverse", "independent"],
			description:
				'Order-bias mitigation: "none" (default), "reverse" (averages forward + reversed option orders and reports order_delta), or "independent" (order-invariant per-option binary scoring + softmax, |dp| == 0.0).',
		},
		images: {
			type: "array",
			maxItems: MAX_IMAGES,
			items: {
				type: "object",
				properties: { path: { type: "string", description: "Local png/jpg/jpeg/webp file" } },
				required: ["path"],
			},
			description: "Up to 4 local image files, read and base64-encoded by the tool.",
		},
		model: {
			type: "string",
			description: "Optional model id override (omit to use the server's loaded model).",
		},
	},
	required: ["state", "questions"],
} as any;

export const KAMI_DECIDE_PARAMETERS = SNAP_PARAMETERS;

export const KAMI_EXTRACT_DESCRIPTION =
	"Local typed value extraction via POST /v1/clairic (Clairic System One contract): pulls typed values out of text or images with confidence, p_null and exact Unicode code-point spans. " +
	"Give it a `state` string and named typed `fields`; each answer is a value of the declared type or null, with confidence and p_null. " +
	"text answers are verbatim spans of `state` with Unicode code-point offsets (`[...state].slice(start, end).join('')`); numbers, dates and durations are normalized from the text; estimate/forecast return a median and an 80% interval (p10..p90). " +
	"Pass `reference_date` for dates without a year. Low-confidence answers come back HELD (`min_confidence`, default 0.8; 0 disables). " +
	"Routes to PI_KAMI_BASE_URL (Max Splash :11508/:11531, DGX YASAKANI :18088, MSI YASAKANI :8767, or custom URL).";

// Plain JSON Schema matching CLAIRIC_PARAMETERS.
export const CLAIRIC_PARAMETERS = {
	type: "object",
	properties: {
		state: {
			type: "string",
			description:
				"The text to read (max ~65K tokens including the field schema). Text answers are spans of this exact string. May be empty when images are sent.",
		},
		fields: {
			type: "object",
			description:
				"Named fields (name matches ^[A-Za-z_][A-Za-z0-9_.-]{0,63}$), answered over the shared state prefix. Each needs `type`: " +
				"text (span of state) | number (decimals, integer, unit) | date | time | datetime | duration (unit: seconds..years) | " +
				"list (items: text|number|date, required) | estimate (min, max required; step, scale linear|log) | forecast (min, max, horizon 1-64, interval). " +
				"Add plain-language `instructions` (or `description`) and, for role-bound fields, a strict `null_threshold` such as 0.05 (API default 0.5).",
			additionalProperties: {
				type: "object",
				properties: {
					type: {
						type: "string",
						enum: ["text", "number", "date", "time", "datetime", "duration", "list", "estimate", "forecast"],
					},
					instructions: { type: "string" },
				},
				required: ["type"],
			},
		},
		images: {
			type: "array",
			maxItems: MAX_IMAGES,
			items: {
				type: "object",
				properties: { path: { type: "string", description: "Local png/jpg/jpeg/webp file" } },
				required: ["path"],
			},
			description: "Up to 4 local images (receipts, screenshots, posters), read and base64-encoded by the tool; placed before the state.",
		},
		reference_date: {
			type: "string",
			description: "ISO date that anchors dates written without a year (pass today or the document date).",
		},
		min_confidence: {
			type: "number",
			description: `Scalar and list answers whose confidence is below this are reported as HELD (shown as null; the raw answer stays in details). Default ${DEFAULT_MIN_CONFIDENCE}; 0 disables.`,
		},
		include_quantiles: { type: "boolean", description: "Add 99 percentiles to estimates." },
		return_state_text: { type: "boolean", description: "Return the text that spans index into." },
	},
	required: ["state", "fields"],
} as any;

export const KAMI_EXTRACT_PARAMETERS = CLAIRIC_PARAMETERS;

export type ToolResult = {
	content: { type: "text"; text: string }[];
	details: Record<string, unknown>;
	isError?: boolean;
};

export type RunKamiOptions = {
	cwd?: string;
	signal?: AbortSignal;
	env?: NodeJS.ProcessEnv;
	baseUrl?: string;
	fetchImpl?: typeof fetch;
	ensureReady?: () => Promise<void>;
};

function fail(text: string, details: Record<string, unknown> = {}): ToolResult {
	return { content: [{ type: "text", text }], details, isError: true };
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
	return new Promise((done) => {
		if (signal.aborted) return done();
		const timer = setTimeout(done, ms);
		signal.addEventListener(
			"abort",
			() => {
				clearTimeout(timer);
				done();
			},
			{ once: true },
		);
	});
}

async function awaitWithAbort<T>(
	promise: Promise<T>,
	signal?: AbortSignal,
): Promise<{ aborted: true } | { aborted: false; value: T }> {
	if (signal?.aborted) {
		promise.catch(() => {});
		return { aborted: true };
	}
	if (!signal) {
		return { aborted: false, value: await promise };
	}
	return await new Promise((resolve, reject) => {
		let settled = false;
		const onAbort = () => {
			if (settled) return;
			settled = true;
			promise.catch(() => {});
			resolve({ aborted: true });
		};
		signal.addEventListener("abort", onAbort, { once: true });
		promise.then(
			(value) => {
				if (settled) return;
				settled = true;
				signal.removeEventListener("abort", onAbort);
				resolve({ aborted: false, value });
			},
			(err) => {
				if (settled) return;
				settled = true;
				signal.removeEventListener("abort", onAbort);
				reject(err);
			},
		);
	});
}

function extractErrorMessage(body: any, raw: string): string {
	const errObj = body?.error;
	if (typeof errObj?.message === "string" && errObj.message) {
		return errObj.code ? `${errObj.code}: ${errObj.message}` : errObj.message;
	}
	const errors = Array.isArray(body?.errors) ? body.errors : [];
	if (errors.length) {
		return errors.map((e: any) => (e?.code ? `${e.code}: ${e.message}` : (e?.message ?? JSON.stringify(e)))).join("; ");
	}
	const detail = body?.detail;
	const detailMsg = detail?.message ?? (typeof detail === "string" ? detail : undefined);
	if (typeof detailMsg === "string" && detailMsg) {
		return detail?.error_type ? `${detail.error_type}: ${detailMsg}` : detailMsg;
	}
	if (detail !== undefined) return JSON.stringify(detail);
	if (typeof body?.message === "string" && body.message) return body.message;
	return raw.slice(0, 300) || "empty response body";
}

/**
 * Distinguish a missing / unimplemented System One endpoint (unpatched Splash 1.7.7
 * returning 404 Not Found or 501 Not Implemented) from an explicit model_not_found 404
 * returned by a System One–capable server.
 */
export function isUnsupportedSystemOneResponse(status: number, body: any, raw: string): boolean {
	if (status === 501) return true;
	if (status !== 404) return false;
	const code = body?.error?.code ?? body?.detail?.error_type ?? "";
	if (code === "model_not_found") return false;
	const msg = extractErrorMessage(body, raw);
	if (/model\b.*\bnot found/i.test(msg)) return false;
	return true;
}

export function unsupportedEndpointDiagnostic(
	routePath: "/v1/systemone" | "/v1/clairic",
	baseUrl: string,
	status: number,
): string {
	const endpoint = `${baseUrl}${routePath}`;
	const tool = routePath === "/v1/systemone" ? KAMI_DECIDE_TOOL_NAME : KAMI_EXTRACT_TOOL_NAME;
	return (
		`${tool}: ${endpoint} returned HTTP ${status} — the server at ${baseUrl} does not implement ${routePath} ` +
		`(expected on unpatched Splash 1.7.7). ` +
		`Set PI_KAMI_BASE_URL to a System One–enabled backend: patched Splash (http://127.0.0.1:11508 or :11531), ` +
		`DGX YASAKANI v0.6.7+ (http://127.0.0.1:18088), or MSI YASAKANI v0.6.7+ (http://127.0.0.1:8767); ` +
		`or fall back to standard chat/structured prompting.`
	);
}

const fmt = (n: unknown) =>
	typeof n === "number" ? (Number.isInteger(n) ? String(n) : Math.abs(n) < 1e-3 && n !== 0 ? n.toExponential(1) : n.toFixed(3)) : String(n);
const val = (v: unknown) => JSON.stringify(v);
const probs = (p: Record<string, number> | undefined) =>
	p
		? Object.entries(p)
				.map(([k, v]) => `${k}=${fmt(v)}`)
				.join(", ")
		: "";

// Clairic spans count Unicode code points (a leading U+1F4A7 shifts UTF-16 offsets by one).
function verifyCodePointSpan(chars: string[], span: unknown, expected: unknown): boolean {
	const valueIsString = typeof expected === "string";
	const pairShape = Array.isArray(span) && span.length === 2;
	const hasNums = Array.isArray(span) && typeof span[0] === "number" && typeof span[1] === "number";
	const intsOk = hasNums && Number.isSafeInteger(span[0]) && Number.isSafeInteger(span[1]);
	const nonNeg = hasNums && span[0] >= 0 && span[1] >= 0;
	const ordered = hasNums && span[0] <= span[1];
	const inBounds = hasNums && span[1] <= chars.length;
	const textEq = valueIsString && hasNums && chars.slice(span[0], span[1]).join("") === expected;
	return SystemOneKernel.scalar_span_ok(valueIsString, pairShape, intsOk, nonNeg, ordered, inBounds, textEq);
}

function shouldHoldConfidence(confidence: unknown, minConfidence: number): boolean {
	let conf: ConfState;
	if (typeof confidence !== "number") conf = { $: "CsMissing" };
	else if (!Number.isFinite(confidence)) conf = { $: "CsNonFinite" };
	else if (confidence < minConfidence) conf = { $: "CsBelow" };
	else conf = { $: "CsAtOrAbove" };
	return SystemOneKernel.should_hold(minConfidence > 0, conf);
}

export function renderDecideAnswer(name: string, a: any): string {
	const delta = typeof a?.order_delta === "number" ? ` (order_delta ${fmt(a.order_delta)})` : "";
	switch (a?.type) {
		case "noul":
			return `${name}: noul P(yes)=${fmt(a.noul)}${delta}`;
		case "choice":
			return `${name}: choice=${a.choice} (confidence ${fmt(a.confidence)}) probabilities: ${probs(a.probabilities)}${delta}`;
		case "score": {
			const legend = a.legend ? ` legend: ${JSON.stringify(a.legend)}` : "";
			return `${name}: score=${fmt(a.score)} (confidence ${fmt(a.confidence)}) probabilities: ${probs(a.probabilities)}${legend}${delta}`;
		}
		default:
			return `${name}: ${JSON.stringify(a)}`;
	}
}

export function renderExtractAnswer(name: string, a: any, minConfidence: number, state: string, _stateText?: string): string {
	// Always verify spans against the caller's own state text, never a server-supplied state_text override.
	const chars = [...state];
	if (a?.type === "estimate") {
		return `${name}: estimate ${val(a.value)} (median ${val(a.median)}, 80% ${val(a.p10)}..${val(a.p90)}, p_below ${fmt(a.p_below)}, p_above ${fmt(a.p_above)})`;
	}
	if (a?.type === "forecast") {
		return `${name}: forecast ${JSON.stringify(a.value)} (median ${JSON.stringify(a.median)}, p10 ${JSON.stringify(a.p10)}, p90 ${JSON.stringify(a.p90)})`;
	}
	if (a?.type === "list") {
		if (Array.isArray(a.value) && shouldHoldConfidence(a.confidence, minConfidence)) {
			a.held = true;
			return `${name}: HELD null (list confidence ${fmt(a.confidence)} < min_confidence ${minConfidence}; guess ${val(a.value)})`;
		}
		const spans: unknown[] | undefined = a.spans;
		if (Array.isArray(spans) && Array.isArray(a.value)) {
			const hasAny = spans.some((s) => s !== null && s !== undefined);
			const arityMatch = spans.length === a.value.length;
			const allPresent =
				arityMatch &&
				spans.every((s, i) => (a.value[i] === null ? s === null : s !== null && s !== undefined));
			const allItemsOk =
				arityMatch &&
				spans.every((s, i) => (a.value[i] === null ? s === null : verifyCodePointSpan(chars, s, a.value[i])));
			const outcome = SystemOneKernel.list_span_outcome(hasAny, arityMatch, allPresent, allItemsOk);
			if (outcome.$ === "LsoOk") a.span_ok = true;
			else if (outcome.$ === "LsoMismatch") a.span_ok = false;
		}
		const where = a.span_ok === undefined ? "" : ` spans ${JSON.stringify(spans)}${a.span_ok ? "" : " SPAN MISMATCH"}`;
		return `${name}: list ${JSON.stringify(a.value)}${a.confidence === undefined ? "" : ` (confidence ${fmt(a.confidence)})`}${where}`;
	}
	if (SCALAR_TYPES.has(a?.type)) {
		const stats = `confidence ${fmt(a.confidence)}, p_null ${fmt(a.p_null)}`;
		if (a.value === null) return `${name}: null (${stats}; guess ${val(a.guess)})`;
		if (shouldHoldConfidence(a.confidence, minConfidence)) {
			a.held = true;
			return `${name}: HELD null (${stats} < min_confidence ${minConfidence}; guess ${val(a.value)})`;
		}
		let where = "";
		if (Array.isArray(a.span)) {
			a.span_ok = verifyCodePointSpan(chars, a.span, a.value);
			where = `, span [${a.span.join(",")}]${a.span_ok ? "" : " SPAN MISMATCH"}`;
		}
		const unit = a.unit ? ` ${a.unit}` : "";
		return `${name}: ${val(a.value)}${unit} (${stats}${where})`;
	}
	return `${name}: ${JSON.stringify(a)}`;
}

async function loadImagesAsObjects(paths: string[], cwd: string) {
	if (paths.length > MAX_IMAGES) throw new Error(`At most ${MAX_IMAGES} images are allowed, got ${paths.length}`);
	let total = 0;
	const images: { mediaType: string; base64: string }[] = [];
	for (const raw of paths) {
		const path = raw.replace(/^@/, "");
		const mediaType = MEDIA_TYPES[extname(path).toLowerCase()];
		if (!mediaType) throw new Error(`Unsupported image type for ${path} (use png, jpg, jpeg or webp)`);
		const bytes = await readFile(isAbsolute(path) ? path : resolve(cwd, path));
		if (bytes.length > MAX_IMAGE_BYTES) throw new Error(`Image ${path} exceeds 4 MiB`);
		total += bytes.length;
		if (total > MAX_TOTAL_IMAGE_BYTES) throw new Error("Images exceed 8 MiB in total");
		images.push({ mediaType, base64: bytes.toString("base64") });
	}
	return images;
}

async function loadImagesAsDataUrls(paths: string[], cwd: string) {
	const objs = await loadImagesAsObjects(paths, cwd);
	return objs.map((i) => `data:${i.mediaType};base64,${i.base64}`);
}

function isResponseSuccessOk(value: unknown): boolean {
	let flag: SuccessFlag;
	if (value === undefined) flag = { $: "SfAbsent" };
	else if (value === true) flag = { $: "SfTrue" };
	else if (value === false) flag = { $: "SfFalse" };
	else flag = { $: "SfOther" };
	return SystemOneKernel.response_success_ok(flag);
}

function isValidServerStateText(callerState: string, stateText: unknown, truncated: boolean): boolean {
	const hasStateText = stateText !== undefined;
	const matchesCaller =
		typeof stateText === "string" &&
		(truncated ? (stateText.length > 0 || callerState.length === 0) && callerState.startsWith(stateText) : stateText === callerState);
	return SystemOneKernel.span_source_valid(hasStateText, matchesCaller);
}

function classifyDecideAnswer(question: any, answers: Record<string, unknown>, qid: string): DecideAnswerShape {
	if (!Object.prototype.hasOwnProperty.call(answers, qid)) return { $: "DasMissingKey" };
	const a = answers[qid] as any;
	if (!a || typeof a !== "object" || Array.isArray(a)) return { $: "DasBadType" };
	const expectedType = typeof question?.type === "string" ? question.type : undefined;
	if (expectedType && a.type !== expectedType) return { $: "DasBadType" };
	const confOk =
		a.confidence === undefined ||
		(typeof a.confidence === "number" && Number.isFinite(a.confidence) && a.confidence >= 0 && a.confidence <= 1);
	switch (a.type) {
		case "noul":
			return typeof a.noul === "number" && Number.isFinite(a.noul) && a.noul >= 0 && a.noul <= 1
				? { $: "DasValid" }
				: { $: "DasBadNoul" };
		case "choice": {
			if (typeof a.choice !== "string" || !a.choice.length || !confOk) return { $: "DasBadChoice" };
			if (question?.criteria && typeof question.criteria === "object" && !Array.isArray(question.criteria)) {
				if (!Object.prototype.hasOwnProperty.call(question.criteria, a.choice)) return { $: "DasBadChoice" };
			}
			return { $: "DasValid" };
		}
		case "score":
			return typeof a.score === "number" && Number.isFinite(a.score) && confOk
				? { $: "DasValid" }
				: { $: "DasBadScore" };
		default:
			return { $: "DasBadType" };
	}
}

export async function runKamiDecide(params: any, opts: RunKamiOptions = {}): Promise<ToolResult> {
	const env = opts.env ?? process.env;
	const signal = opts.signal;
	const fetchFn = opts.fetchImpl ?? fetch;

	let baseUrl: string;
	try {
		baseUrl = resolveKamiBaseUrl(env, opts.baseUrl);
	} catch (err) {
		return fail(`${KAMI_DECIDE_TOOL_NAME}: ${(err as Error).message}`, { kind: "invalid_config" });
	}
	const endpoint = `${baseUrl}/v1/systemone`;

	if (!params || typeof params !== "object") {
		return fail(`${KAMI_DECIDE_TOOL_NAME}: params must be an object with state and questions.`, { kind: "invalid_params" });
	}
	if (params.state === undefined) {
		return fail(`${KAMI_DECIDE_TOOL_NAME}: state is required.`, { kind: "invalid_params" });
	}
	if (!params.questions || typeof params.questions !== "object" || Array.isArray(params.questions) || !Object.keys(params.questions).length) {
		return fail(`${KAMI_DECIDE_TOOL_NAME}: questions must be a non-empty object.`, { kind: "invalid_params" });
	}

	const debias: SystemOneDebias = params.debias ?? "none";
	if (!DEBIAS_MODES.has(debias)) {
		return fail(`${KAMI_DECIDE_TOOL_NAME}: debias must be one of "none", "reverse", or "independent" (got ${JSON.stringify(debias)}).`, {
			kind: "invalid_params",
		});
	}

	if (signal?.aborted) {
		return fail(`${KAMI_DECIDE_TOOL_NAME} cancelled.`, { kind: "aborted", endpoint });
	}
	if (opts.ensureReady && !opts.baseUrl && !hasExplicitKamiBaseUrl(env)) {
		try {
			const ready = await awaitWithAbort(opts.ensureReady(), signal);
			if (ready.aborted) {
				return fail(`${KAMI_DECIDE_TOOL_NAME} cancelled.`, { kind: "aborted", endpoint });
			}
		} catch (err) {
			return fail(`${KAMI_DECIDE_TOOL_NAME}: backend startup failed: ${(err as Error).message}`, {
				kind: "startup_error",
				baseUrl,
			});
		}
	}

	let images: { mediaType: string; base64: string }[] | undefined;
	if (params.images?.length) {
		try {
			images = await loadImagesAsObjects(
				params.images.map((i: { path: string }) => i.path),
				opts.cwd ?? process.cwd(),
			);
		} catch (err) {
			return fail(`${KAMI_DECIDE_TOOL_NAME} image error: ${(err as Error).message}`, { kind: "image_error" });
		}
	}

	const deadline = AbortSignal.timeout(TIMEOUT_MS);
	const abort = signal ? AbortSignal.any([signal, deadline]) : deadline;
	const started = Date.now();
	const headers = authHeaders(env);

	const names = Object.keys(params.questions);
	const chunks: Record<string, unknown>[] = [];
	for (let i = 0; i < names.length; i += MAX_QUESTIONS_PER_REQUEST) {
		chunks.push(Object.fromEntries(names.slice(i, i + MAX_QUESTIONS_PER_REQUEST).map((n) => [n, params.questions[n]])));
	}

	const merged: { answers: Record<string, unknown>; input_tokens: number; output_tokens: number; model?: string; requestId?: string } = {
		answers: {},
		input_tokens: 0,
		output_tokens: 0,
	};

	for (const questions of chunks) {
		const body: Record<string, unknown> = { state: params.state, questions, debias };
		if (typeof params.model === "string" && params.model.trim()) body.model = params.model.trim();
		if (images) body.images = images;
		const one = await postChunk(JSON.stringify(body), questions);
		if ("content" in one) return one;
		Object.assign(merged.answers, one.answers);
		merged.input_tokens += Number(one.usage?.input_tokens ?? 0);
		merged.output_tokens += Number(one.usage?.output_tokens ?? 0);
		merged.model ??= one.model;
		merged.requestId ??= one.requestId;
	}

	const latencyMs = Date.now() - started;
	const lines = Object.entries(merged.answers).map(([name, a]) => renderDecideAnswer(name, a));
	lines.push(
		`usage.input_tokens=${merged.input_tokens} output_tokens=${merged.output_tokens} debias=${debias} latency=${(latencyMs / 1000).toFixed(2)}s` +
			(chunks.length > 1 ? ` requests=${chunks.length}` : "") +
			` endpoint=${endpoint}`,
	);
	return {
		content: [{ type: "text", text: lines.join("\n") }],
		details: {
			endpoint,
			baseUrl,
			model: merged.model,
			debias,
			answers: merged.answers,
			usage: { input_tokens: merged.input_tokens, output_tokens: merged.output_tokens },
			requests: chunks.length,
			latencyMs,
			requestId: merged.requestId,
		},
	};

	async function postChunk(
		payload: string,
		askedQuestions: Record<string, unknown>,
	): Promise<ToolResult | { model?: string; answers: Record<string, unknown>; usage?: { input_tokens?: number; output_tokens?: number }; requestId?: string }> {
		let lastError = "";
		let lastStatus: number | undefined;

		for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
			if (attempt > 0) await sleep(retryBaseMs(env) * 2 ** (attempt - 1), abort);
			if (abort.aborted) break;
			let retryable = false;
			try {
				const res = await fetchFn(endpoint, {
					method: "POST",
					headers,
					body: payload,
					signal: abort,
				});
				const raw = await res.text();
				let json: any;
				let parsed = true;
				try {
					json = JSON.parse(raw);
				} catch {
					parsed = false;
				}
				if (res.ok) {
					if (!parsed) {
						return fail(`${KAMI_DECIDE_TOOL_NAME} returned invalid JSON (no \`answers\` object).`, {
							kind: "invalid_response",
							status: res.status,
							endpoint,
							body: raw.slice(0, 500),
						});
					}
					if (!isResponseSuccessOk(json?.success)) {
						return fail(`${KAMI_DECIDE_TOOL_NAME} error (${endpoint}). HTTP ${res.status}: ${extractErrorMessage(json, raw)}`, {
							kind: "api_error",
							status: res.status,
							endpoint,
							baseUrl,
						});
					}
					if (typeof json?.answers !== "object" || json.answers === null || Array.isArray(json.answers)) {
						return fail(`${KAMI_DECIDE_TOOL_NAME} returned invalid JSON (no \`answers\` object).`, {
							kind: "invalid_response",
							status: res.status,
							endpoint,
							body: raw.slice(0, 500),
						});
					}
					for (const [qid, q] of Object.entries(askedQuestions)) {
						const shape = classifyDecideAnswer(q, json.answers, qid);
						if (!SystemOneKernel.decide_answer_ok(shape)) {
							return fail(`${KAMI_DECIDE_TOOL_NAME} returned an invalid or missing answer for "${qid}" (${shape.$}).`, {
								kind: "invalid_response",
								status: res.status,
								endpoint,
								question: qid,
								reason: shape.$,
							});
						}
					}
					return {
						model: json.model,
						answers: json.answers,
						usage: json.usage,
						requestId: res.headers.get("x-typesafe-request-id") ?? undefined,
					};
				}
				if (isUnsupportedSystemOneResponse(res.status, json, raw)) {
					return fail(unsupportedEndpointDiagnostic("/v1/systemone", baseUrl, res.status), {
						kind: "endpoint_unsupported",
						status: res.status,
						endpoint,
						baseUrl,
						fallback: "chat_or_patched_backend",
					});
				}
				lastStatus = res.status;
				lastError = extractErrorMessage(json, raw);
				retryable = res.status === 429 || (res.status >= 500 && res.status !== 501);
			} catch (err) {
				if (abort.aborted) break;
				lastStatus = undefined;
				lastError = `network error: ${(err as Error).message}`;
				retryable = true;
			}
			if (!retryable) break;
		}

		if (signal?.aborted) return fail(`${KAMI_DECIDE_TOOL_NAME} cancelled.`, { kind: "aborted", endpoint });
		if (deadline.aborted) return fail(`${KAMI_DECIDE_TOOL_NAME} timed out after ${TIMEOUT_MS / 1000}s.`, { kind: "timeout", endpoint });
		const status = lastStatus === undefined ? "" : `HTTP ${lastStatus}: `;
		return fail(`${KAMI_DECIDE_TOOL_NAME} error (${endpoint}). ${status}${lastError}`, {
			kind: "api_error",
			status: lastStatus,
			endpoint,
			baseUrl,
		});
	}
}

export async function runKamiExtract(params: any, opts: RunKamiOptions = {}): Promise<ToolResult> {
	const env = opts.env ?? process.env;
	const signal = opts.signal;
	const fetchFn = opts.fetchImpl ?? fetch;

	let baseUrl: string;
	try {
		baseUrl = resolveKamiBaseUrl(env, opts.baseUrl);
	} catch (err) {
		return fail(`${KAMI_EXTRACT_TOOL_NAME}: ${(err as Error).message}`, { kind: "invalid_config" });
	}
	const endpoint = `${baseUrl}/v1/clairic`;

	if (!params || typeof params !== "object") {
		return fail(`${KAMI_EXTRACT_TOOL_NAME}: params must be an object with state and fields.`, { kind: "invalid_params" });
	}
	if (!params.fields || typeof params.fields !== "object" || Array.isArray(params.fields) || !Object.keys(params.fields).length) {
		return fail(`${KAMI_EXTRACT_TOOL_NAME}: fields must be a non-empty object.`, { kind: "invalid_params" });
	}
	if (
		params.min_confidence !== undefined &&
		(typeof params.min_confidence !== "number" || !Number.isFinite(params.min_confidence) || params.min_confidence < 0 || params.min_confidence > 1)
	) {
		return fail(`${KAMI_EXTRACT_TOOL_NAME}: min_confidence must be a finite number between 0 and 1.`, { kind: "invalid_params" });
	}

	if (signal?.aborted) {
		return fail(`${KAMI_EXTRACT_TOOL_NAME} cancelled.`, { kind: "aborted", endpoint });
	}
	if (opts.ensureReady && !opts.baseUrl && !hasExplicitKamiBaseUrl(env)) {
		try {
			const ready = await awaitWithAbort(opts.ensureReady(), signal);
			if (ready.aborted) {
				return fail(`${KAMI_EXTRACT_TOOL_NAME} cancelled.`, { kind: "aborted", endpoint });
			}
		} catch (err) {
			return fail(`${KAMI_EXTRACT_TOOL_NAME}: backend startup failed: ${(err as Error).message}`, {
				kind: "startup_error",
				baseUrl,
			});
		}
	}

	const body: Record<string, unknown> = {
		model: typeof params.model === "string" && params.model.trim() ? params.model.trim() : "clairic",
		state: params.state ?? "",
		fields: params.fields,
	};
	if (params.reference_date) body.reference_date = params.reference_date;
	const options: Record<string, boolean> = {};
	if (params.include_quantiles) options.include_quantiles = true;
	if (params.return_state_text) options.return_state_text = true;
	if (Object.keys(options).length) body.options = options;

	if (params.images?.length) {
		try {
			body.images = await loadImagesAsDataUrls(
				params.images.map((i: { path: string }) => i.path),
				opts.cwd ?? process.cwd(),
			);
		} catch (err) {
			return fail(`${KAMI_EXTRACT_TOOL_NAME} image error: ${(err as Error).message}`, { kind: "image_error" });
		}
	}

	const deadline = AbortSignal.timeout(TIMEOUT_MS);
	const abort = signal ? AbortSignal.any([signal, deadline]) : deadline;
	const started = Date.now();
	const payload = JSON.stringify(body);
	const headers = authHeaders(env);

	let lastError = "";
	let lastStatus: number | undefined;
	let result: any;

	for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
		if (attempt > 0) await sleep(retryBaseMs(env) * 2 ** (attempt - 1), abort);
		if (abort.aborted) break;
		let retryable = false;
		try {
			const res = await fetchFn(endpoint, {
				method: "POST",
				headers,
				body: payload,
				signal: abort,
			});
			const raw = await res.text();
			let json: any;
			try {
				json = JSON.parse(raw);
			} catch {}
			const successOk =
				json !== undefined &&
				isResponseSuccessOk(json?.success) &&
				(json?.result === undefined || typeof json.result !== "object" || json.result === null || isResponseSuccessOk(json.result.success));
			if (res.ok && successOk) {
				result = json?.result ?? json;
				if (typeof result?.answers !== "object" || result.answers === null || Array.isArray(result.answers)) {
					return fail(`${KAMI_EXTRACT_TOOL_NAME} returned invalid JSON (no \`answers\` object).`, {
						kind: "invalid_response",
						status: res.status,
						endpoint,
						body: raw.slice(0, 500),
					});
				}
				break;
			}
			if (isUnsupportedSystemOneResponse(res.status, json, raw)) {
				return fail(unsupportedEndpointDiagnostic("/v1/clairic", baseUrl, res.status), {
					kind: "endpoint_unsupported",
					status: res.status,
					endpoint,
					baseUrl,
					fallback: "chat_or_patched_backend",
				});
			}
			lastStatus = res.status;
			lastError = extractErrorMessage(json, raw);
			retryable = res.status === 429 || (res.status >= 500 && res.status !== 501);
		} catch (err) {
			if (abort.aborted) break;
			lastStatus = undefined;
			lastError = `network error: ${(err as Error).message}`;
			retryable = true;
		}
		if (!retryable) break;
	}

	if (!result) {
		if (signal?.aborted) return fail(`${KAMI_EXTRACT_TOOL_NAME} cancelled.`, { kind: "aborted", endpoint });
		if (deadline.aborted) return fail(`${KAMI_EXTRACT_TOOL_NAME} timed out after ${TIMEOUT_MS / 1000}s.`, { kind: "timeout", endpoint });
		const status = lastStatus === undefined ? "" : `HTTP ${lastStatus}: `;
		return fail(`${KAMI_EXTRACT_TOOL_NAME} error (${endpoint}). ${status}${lastError}`, {
			kind: "api_error",
			status: lastStatus,
			endpoint,
			baseUrl,
		});
	}

	const minConfidence = typeof params.min_confidence === "number" ? params.min_confidence : DEFAULT_MIN_CONFIDENCE;
	const latencyMs = Date.now() - started;
	const callerState = typeof body.state === "string" ? body.state : JSON.stringify(body.state);
	const lines = Object.entries(result.answers).map(([name, a]) =>
		renderExtractAnswer(name, a, minConfidence, callerState),
	);
	if (result.truncated) {
		lines.unshift("WARNING: state was truncated to fit the context window; answers cover only the start of the input.");
	}
	const usage = result.usage ?? {};
	lines.push(
		`usage.input_tokens=${usage.input_tokens ?? "?"} passes=${usage.passes ?? "?"} latency=${(latencyMs / 1000).toFixed(2)}s endpoint=${endpoint}`,
	);
	const missingFields = Object.keys(params.fields).filter(
		(name) => !Object.prototype.hasOwnProperty.call(result.answers, name),
	);
	const allFieldsPresent = missingFields.length === 0;
	const allSpansOk = Object.values(result.answers).every((a: any) => a?.span_ok !== false);
	const stateTextOk = isValidServerStateText(callerState, result.state_text, Boolean(result.truncated));
	const details = {
		endpoint,
		baseUrl,
		model: result.model,
		answers: result.answers,
		truncated: !!result.truncated,
		usage,
		latencyMs,
		minConfidence,
		state_text: result.state_text,
	};
	if (!SystemOneKernel.extract_result_ok(allSpansOk, allFieldsPresent, stateTextOk)) {
		const reasons: string[] = [];
		if (!stateTextOk) reasons.push("server state_text did not match caller state");
		if (!allFieldsPresent) reasons.push(`missing requested field(s): ${missingFields.join(", ")}`);
		if (!allSpansOk) reasons.push("span verification failed (SPAN MISMATCH)");
		return fail(`${KAMI_EXTRACT_TOOL_NAME} verification failed (${reasons.join("; ")}).\n${lines.join("\n")}`, {
			...details,
			kind: !allSpansOk || !stateTextOk ? "span_mismatch" : "invalid_response",
			missingFields,
			stateTextOk,
		});
	}
	return {
		content: [{ type: "text", text: lines.join("\n") }],
		details,
	};
}

export async function probeKamiDecide(opts: RunKamiOptions = {}): Promise<ToolResult> {
	return runKamiDecide(
		{
			state: "Invoice INV-7 was paid in full on 2026-10-15.",
			questions: {
				paid: { type: "noul", instructions: "Was the invoice paid in full?" },
			},
			debias: "reverse",
		},
		opts,
	);
}

export async function probeKamiExtract(opts: RunKamiOptions = {}): Promise<ToolResult> {
	return runKamiExtract(
		{
			state: "Invoice INV-7 due 2026-11-02, total $12.50.",
			fields: { due: { type: "date" } },
			min_confidence: 0,
		},
		opts,
	);
}

/**
 * Parse `/kami-decide` command arguments:
 * - "" / "probe" / "status" -> run probe
 * - "{ ... }" -> JSON payload for runKamiDecide
 * - "[--debias=none|reverse|independent] <question> :: <state>" -> quick noul question
 */
export function parseDecideCommandArgs(rawArgs: string | undefined): { mode: "probe" | "help" | "run"; params?: any; error?: string } {
	const trimmed = (rawArgs ?? "").trim();
	if (!trimmed || trimmed === "probe" || trimmed === "status") return { mode: "probe" };
	if (trimmed === "help" || trimmed === "-h" || trimmed === "--help") return { mode: "help" };
	if (trimmed.startsWith("{")) {
		try {
			return { mode: "run", params: JSON.parse(trimmed) };
		} catch (err) {
			return { mode: "run", error: `Invalid JSON for /kami-decide: ${(err as Error).message}` };
		}
	}
	let rest = trimmed;
	let debias: SystemOneDebias = "reverse";
	const debiasMatch = rest.match(/^--debias=(none|reverse|independent)\s+/i);
	if (debiasMatch) {
		debias = debiasMatch[1].toLowerCase() as SystemOneDebias;
		rest = rest.slice(debiasMatch[0].length);
	}
	const sep = rest.indexOf("::");
	if (sep === -1) {
		return {
			mode: "run",
			error: 'Usage: /kami-decide [probe | JSON | [--debias=none|reverse|independent] <question> :: <state>]',
		};
	}
	const question = rest.slice(0, sep).trim();
	const state = rest.slice(sep + 2).trim();
	if (!question || !state) {
		return { mode: "run", error: "Both <question> and <state> are required around '::'." };
	}
	return {
		mode: "run",
		params: {
			state,
			debias,
			questions: { decision: { type: "noul", instructions: question } },
		},
	};
}

/**
 * Parse `/kami-extract` command arguments:
 * - "" / "probe" / "status" -> run probe
 * - "{ ... }" -> JSON payload for runKamiExtract
 * - "<name:type[,name2:type]> :: <state>" -> quick typed extraction
 */
export function parseExtractCommandArgs(rawArgs: string | undefined): { mode: "probe" | "help" | "run"; params?: any; error?: string } {
	const trimmed = (rawArgs ?? "").trim();
	if (!trimmed || trimmed === "probe" || trimmed === "status") return { mode: "probe" };
	if (trimmed === "help" || trimmed === "-h" || trimmed === "--help") return { mode: "help" };
	if (trimmed.startsWith("{")) {
		try {
			return { mode: "run", params: JSON.parse(trimmed) };
		} catch (err) {
			return { mode: "run", error: `Invalid JSON for /kami-extract: ${(err as Error).message}` };
		}
	}
	const sep = trimmed.indexOf("::");
	if (sep === -1) {
		return {
			mode: "run",
			error: "Usage: /kami-extract [probe | JSON | <field:type[,field2:type]> :: <state>]",
		};
	}
	const specPart = trimmed.slice(0, sep).trim();
	const state = trimmed.slice(sep + 2).trim();
	if (!specPart || !state) {
		return { mode: "run", error: "Both <field:type> specs and <state> are required around '::'." };
	}
	const fields: Record<string, { type: string }> = {};
	for (const token of specPart.split(",").map((s) => s.trim()).filter(Boolean)) {
		const parts = token.split(":").map((s) => s.trim());
		const [name, rawType] = parts;
		const colonOk = parts.length <= 2;
		const nameOk = Boolean(name) && /^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/.test(name);
		const ftype = rawType || "text";
		const typeOk = SCALAR_TYPES.has(ftype);
		const duplicate = Boolean(name) && Object.hasOwn(fields, name);
		const verdict = SystemOneKernel.check_field_spec(colonOk, nameOk, typeOk, duplicate);
		if (verdict.$ === "FsrRejectSyntax") {
			return { mode: "run", error: `Invalid field name "${token}". Expected name:type (e.g. due:date,total:number).` };
		}
		if (verdict.$ === "FsrRejectType") {
			return {
				mode: "run",
				error: `Unsupported shorthand field type "${ftype}" for "${name}". Use JSON payload for list/estimate/forecast, or scalar types: ${[...SCALAR_TYPES].join(", ")}.`,
			};
		}
		if (verdict.$ === "FsrRejectDuplicate") {
			return { mode: "run", error: `Duplicate field name "${name}" in /kami-extract shorthand.` };
		}
		fields[name] = { type: ftype };
	}
	if (!Object.keys(fields).length) {
		return { mode: "run", error: "Provide at least one field:type specification before '::'." };
	}
	return { mode: "run", params: { state, fields } };
}

export type RegisterSystemOneOptions = {
	ensureReady?: () => Promise<void>;
	env?: NodeJS.ProcessEnv;
};

export function registerSystemOne(pi: ExtensionAPI, opts: RegisterSystemOneOptions = {}) {
	const env = opts.env ?? process.env;

	if (typeof (pi as any).registerTool === "function") {
		pi.registerTool({
			name: KAMI_DECIDE_TOOL_NAME,
			label: "Kami Decide (System One)",
			description: KAMI_DECIDE_DESCRIPTION,
			promptSnippet: "Fast local System One yes/no, choice and score judgments with calibrated probabilities (no prose)",
			promptGuidelines: [
				'Use kami_decide for local zero-token routing, triage, guardrails or claim verification via POST /v1/systemone. Pass debias="reverse" for order-debiased choices/scores or debias="independent" when bitwise permutation invariance is required.',
			],
			parameters: SNAP_PARAMETERS,
			async execute(_toolCallId, params: any, signal, _onUpdate, ctx) {
				return runKamiDecide(params, {
					cwd: ctx?.cwd ?? process.cwd(),
					signal,
					env,
					ensureReady: opts.ensureReady,
				});
			},
		});

		pi.registerTool({
			name: KAMI_EXTRACT_TOOL_NAME,
			label: "Kami Extract (Clairic)",
			description: KAMI_EXTRACT_DESCRIPTION,
			promptSnippet: "Local typed extraction (verbatim spans, numbers, dates, lists, estimates) with confidence and p_null",
			promptGuidelines: [
				"Use kami_extract to pull typed names, dates, amounts, lists or numeric estimates via local POST /v1/clairic with exact Unicode code-point spans and p_null gating; use kami_decide for decisions over those values.",
			],
			parameters: CLAIRIC_PARAMETERS,
			async execute(_toolCallId, params: any, signal, _onUpdate, ctx) {
				return runKamiExtract(params, {
					cwd: ctx?.cwd ?? process.cwd(),
					signal,
					env,
					ensureReady: opts.ensureReady,
				});
			},
		});
	}

	if (typeof (pi as any).registerCommand === "function") {
		pi.registerCommand(KAMI_DECIDE_COMMAND_NAME, {
			description: "Run or probe local System One decisions (POST /v1/systemone)",
			handler: async (args, ctx) => {
				const parsed = parseDecideCommandArgs(args);
				if (parsed.mode === "help") {
					ctx.ui.notify(
						`Base URL: ${resolveKamiBaseUrl(env)} (override with PI_KAMI_BASE_URL=max|max-alt|dgx|msi|URL)\n` +
							`Usage: /kami-decide [probe | JSON | [--debias=none|reverse|independent] <question> :: <state>]`,
						"info",
					);
					return;
				}
				if (parsed.error) {
					ctx.ui.notify(parsed.error, "error");
					return;
				}
				const result =
					parsed.mode === "probe"
						? await probeKamiDecide({ cwd: ctx?.cwd ?? process.cwd(), env, ensureReady: opts.ensureReady })
						: await runKamiDecide(parsed.params, { cwd: ctx?.cwd ?? process.cwd(), env, ensureReady: opts.ensureReady });
				const level = result.isError ? (result.details.kind === "endpoint_unsupported" ? "warning" : "error") : "info";
				ctx.ui.notify(result.content.map((c) => c.text).join("\n"), level);
			},
		});

		pi.registerCommand(KAMI_EXTRACT_COMMAND_NAME, {
			description: "Run or probe local Clairic typed extraction (POST /v1/clairic)",
			handler: async (args, ctx) => {
				const parsed = parseExtractCommandArgs(args);
				if (parsed.mode === "help") {
					ctx.ui.notify(
						`Base URL: ${resolveKamiBaseUrl(env)} (override with PI_KAMI_BASE_URL=max|max-alt|dgx|msi|URL)\n` +
							`Usage: /kami-extract [probe | JSON | <field:type[,field2:type]> :: <state>]`,
						"info",
					);
					return;
				}
				if (parsed.error) {
					ctx.ui.notify(parsed.error, "error");
					return;
				}
				const result =
					parsed.mode === "probe"
						? await probeKamiExtract({ cwd: ctx?.cwd ?? process.cwd(), env, ensureReady: opts.ensureReady })
						: await runKamiExtract(parsed.params, { cwd: ctx?.cwd ?? process.cwd(), env, ensureReady: opts.ensureReady });
				const level = result.isError ? (result.details.kind === "endpoint_unsupported" ? "warning" : "error") : "info";
				ctx.ui.notify(result.content.map((c) => c.text).join("\n"), level);
			},
		});
	}
}
