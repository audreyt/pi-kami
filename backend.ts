// not Bend: pi's TypeScript host resolves release coordinates and runs local launcher probes; CLI option token-boundary matching lives in policy/kernel.bend.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import policyKernel, { type OptionMatch } from "./policy/kernel.mjs";

export type KamiBackend = "yasakani" | "splash" | "ds4" | "basalt";

export const SPLASH_VERSION = process.env.PI_KAMI_SPLASH_VERSION?.trim() || "1.9.3-cast";
const splashArchive = `splash-${SPLASH_VERSION}-arm64-macos26`;
export const SPLASH_UNPACK_DIR = join(homedir(), ".pi", "kami", "splash", "runtime", splashArchive);
export const SPLASH_TARBALL_NAME = `${splashArchive}.tar.gz`;
export const SPLASH_TARBALL_URL = process.env.PI_KAMI_SPLASH_TARBALL_URL?.trim() ||
	`https://github.com/audreyt/splash/releases/download/${SPLASH_VERSION}/${SPLASH_TARBALL_NAME}`;
export const SPLASH_TARBALL_SHA256 = (process.env.PI_KAMI_SPLASH_TARBALL_SHA256 ??
	"fe487cb5e9b23566984675c0982a63ad3f1a15802b39d4cece6516c0685fb727").trim();

function inspect(command: string, args: string[]): string {
	try {
		return execFileSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 3000 });
	} catch {
		return "";
	}
}

export function helpHasOption(help: string, option: string): boolean {
	const escaped = option.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const tokenRe = new RegExp(`(?:^|[\\s,\\[\\(\\|])${escaped}(?:$|[\\s,=:\\]\\)\\|])`);
	let match: OptionMatch;
	if (tokenRe.test(help)) match = { $: "OmExactToken" };
	else if (help.includes(option)) match = { $: "OmSubstringOnly" };
	else match = { $: "OmNone" };
	return policyKernel.cli_option_matches(match);
}

export function splashOnPath(): boolean {
	const help = inspect("splash", ["serve", "--help"]);
	return ["--model-dir", "--mmproj", "--draft-model", "--steer", "--verify-rows", "--opencc", "--default-seed", "--served-model-name",
		"--announce-served-name"].every((option) => helpHasOption(help, option));
}

export function preferredBackend(host: Pick<NodeJS.Process, "platform" | "arch">, splashSupported: boolean): KamiBackend {
	if (host.platform === "darwin" && host.arch === "arm64" && splashSupported) {
		const mask = process.env.PI_KAMI_SUPPRESS_TOKENS?.trim();
		const rows = process.env.PI_KAMI_VERIFY_ROWS?.trim();
		if ((mask && !/^(0|false|no|off|none)$/i.test(mask)) || (rows && rows !== "all" && rows !== "auto")) return "ds4";
		const installed = existsSync(join(SPLASH_UNPACK_DIR, "bin", "splash")) ||
			(existsSync(join(SPLASH_UNPACK_DIR, "python", "bin", "python3")) &&
				existsSync(join(SPLASH_UNPACK_DIR, "install", "launcher.py")));
		if (process.env.PI_KAMI_SPLASH_BIN?.trim() || installed || splashOnPath()) return "splash";
	}
	if ((host.platform === "win32" || host.platform === "linux") && (host.arch === "x64" || host.arch === "arm64")) {
		if (process.env.PI_KAMI_YASAKANI_BIN?.trim() || process.env.YASAKANI_DLL?.trim() ||
			/^(1|true|yes|on)$/i.test(process.env.PI_KAMI_YASAKANI_EXTERNAL?.trim() ?? "")) return "yasakani";
		const capability = inspect("nvidia-smi", ["--query-gpu=compute_cap", "--format=csv,noheader"]);
		if (/^(7\.0|8\.[069]|9\.0|12\.[01])$/m.test(capability.trim())) return "yasakani";
	}
	return "ds4";
}

export function parseBackend(rawValue: string | undefined, preferred: KamiBackend): KamiBackend {
	switch (rawValue?.trim().toLowerCase()) {
		case undefined:
		case "":
		case "auto":
			return preferred;
		case "yskn":
		case "yasakani":
			return "yasakani";
		case "basalt":
			return "basalt";
		case "splash":
		case "mlx":
			return "splash";
		case "ds4":
		case "ds4-server":
			return "ds4";
		default:
			throw new Error(`Invalid PI_KAMI_BACKEND=${rawValue}; expected auto, yasakani, splash, ds4 or basalt`);
	}
}

export function yasakaniHostExpertLayers(): "auto" | "off" {
	// Spark shares system RAM. Its driver reports [N/A], which the offload planner cannot budget.
	const gpu = inspect("nvidia-smi", ["--query-gpu=compute_cap,memory.free", "--format=csv,noheader,nounits"]);
	return /^12\.1,\s*\[?N\/A\]?$/i.test(gpu.trim().split(/\r?\n/)[0]) ? "off" : "auto";
}

export function yasakaniCommand() {
	const binary = process.env.PI_KAMI_YASAKANI_BIN?.trim();
	const command = binary || "yasakani";
	const prefixArgs = binary && /(?:^|[\\/])python(?:3(?:\.\d+)?)?(?:\.exe)?$/i.test(binary) ? ["-m", "yasakani"] : [];
	const help = inspect(command, [...prefixArgs, "serve", "--help"]);
	if (!["--model-dir", "--dflash2", "--opencc", "--steer"].every((option) => helpHasOption(help, option))) {
		throw new Error("Install YASAKANI 0.7.5 with its Qwen4 library and set PI_KAMI_YASAKANI_BIN to the yasakani or Python executable. For an existing server set PI_KAMI_YASAKANI_EXTERNAL=1 and PI_KAMI_YASAKANI_PORT.");
	}
	return { command, prefixArgs, version: `yasakani:${command}:${process.env.YASAKANI_DLL ?? ""}` };
}
