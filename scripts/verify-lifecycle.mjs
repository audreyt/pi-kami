// not Bend: Bun drives the real pi extension in an isolated HOME with a local archive and server.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import {
	access,
	copyFile,
	lstat,
	mkdir,
	mkdtemp,
	readdir,
	readFile,
	readlink,
	rm,
	stat,
	truncate,
	writeFile,
} from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const installScript = join(root, "install-pi-extension-local.sh");
const watchdogScript = join(root, "kami-watchdog.sh");

await access(installScript, constants.X_OK);
await access(watchdogScript, constants.X_OK);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function freePort() {
	return await new Promise((resolve, reject) => {
		const srv = createServer();
		srv.once("error", reject);
		srv.listen(0, "127.0.0.1", () => {
			const addr = srv.address();
			const port = typeof addr === "object" && addr ? addr.port : 0;
			srv.close(() => resolve(port));
		});
	});
}

async function runCmd(cmd, args, env = {}) {
	const cleanEnv = { ...process.env };
	delete cleanEnv.PI_CODING_AGENT_DIR;
	for (const key of Object.keys(cleanEnv)) {
		if (/^(?:PI_KAMI_|DS4_)/.test(key)) delete cleanEnv[key];
	}
	const child = Bun.spawn([cmd, ...args], {
		cwd: root,
		env: { ...cleanEnv, ...env },
		stdout: "pipe",
		stderr: "pipe",
	});
	const [status, stdout, stderr] = await Promise.all([
		child.exited,
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
	]);
	return { status, stdout, stderr };
}

function pidAlive(pid) {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
}

async function waitFor(predicate, timeoutMs = 8000, stepMs = 100) {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		if (await predicate()) return true;
		await sleep(stepMs);
	}
	return false;
}

// 1. Test install-pi-extension-local.sh (clean symlink, collision refusal, --force backup)
async function testLocalInstaller() {
	const home = await mkdtemp(join(tmpdir(), "pi-kami-install-"));
	try {
		let res = await runCmd(installScript, [], { HOME: home });
		assert.equal(res.status, 0, res.stderr);
		const linkPath = join(home, ".pi", "agent", "extensions", "pi-kami");
		assert.equal((await lstat(linkPath)).isSymbolicLink(), true);
		assert.equal(await readlink(linkPath), root);

		// Replace symlink with real directory -> must refuse without --force
		await rm(linkPath, { force: true });
		await mkdir(linkPath, { recursive: true });
		await writeFile(join(linkPath, "marker.txt"), "keep-me");
		res = await runCmd(installScript, [], { HOME: home });
		assert.notEqual(res.status, 0, "real directory must fail without --force");

		// With --force -> backs up real directory outside extensions/ and links checkout
		res = await runCmd(installScript, ["--force"], { HOME: home });
		assert.equal(res.status, 0, res.stderr);
		assert.equal((await lstat(linkPath)).isSymbolicLink(), true);
		assert.deepEqual(await readdir(join(home, ".pi", "agent", "extensions")), ["pi-kami"]);
		const backupDir = join(home, ".pi", "agent", "extensions-backups");
		const backups = await readdir(backupDir);
		const backupName = backups.find((e) => e.startsWith("pi-kami.backup."));
		assert.ok(backupName, "expected backup directory outside extensions/");
		assert.equal(await readFile(join(backupDir, backupName, "marker.txt"), "utf8"), "keep-me");
	} finally {
		await rm(home, { recursive: true, force: true });
	}

	// In-place real checkout directly at ~/.pi/agent/extensions/pi-kami must succeed without --force or self-moving on --force
	const inPlaceHome = await mkdtemp(join(tmpdir(), "pi-kami-inplace-"));
	try {
		const inPlaceDir = join(inPlaceHome, ".pi", "agent", "extensions", "pi-kami");
		await mkdir(inPlaceDir, { recursive: true });
		for (const f of ["index.ts", "kami-watchdog.sh", "download_assets.sh", "install-pi-extension-local.sh"]) {
			await copyFile(join(root, f), join(inPlaceDir, f));
		}
		await writeFile(join(inPlaceDir, "marker.txt"), "in-place");

		for (const args of [[], ["--force"]]) {
			const res = await runCmd(join(inPlaceDir, "install-pi-extension-local.sh"), args, { HOME: inPlaceHome });
			assert.equal(res.status, 0, res.stderr);
			const st = await lstat(inPlaceDir);
			assert.equal(st.isDirectory(), true, "in-place checkout must stay a real directory");
			assert.equal(st.isSymbolicLink(), false, "in-place checkout must not become a self-symlink");
			assert.equal(await readFile(join(inPlaceDir, "marker.txt"), "utf8"), "in-place");
			await assert.rejects(stat(join(inPlaceHome, ".pi", "agent", "extensions-backups")));
		}
	} finally {
		await rm(inPlaceHome, { recursive: true, force: true });
	}
}

// 2. Test full managed Splash lifecycle via child Bun harness with isolated HOME & mock Splash
const childMode = process.argv.includes("--lifecycle-child");
if (childMode) {
	const action = process.env.LIFECYCLE_ACTION;
	const mod = await import("../index.ts");
	const providers = new Map();
	const handlers = new Map();
	const notifications = [];
	const statuses = [];
	mod.default({
		registerProvider(id, cfg) {
			providers.set(id, cfg);
		},
		registerCommand() {},
		on(event, fn) {
			handlers.set(event, [...(handlers.get(event) ?? []), fn]);
		},
	});
	const backend = mod.BACKEND;
	const ctx = {
		model: { provider: mod.PROVIDER_ID, id: mod.MODEL_ID },
		ui: {
			setStatus(key, text) {
				assert.equal(key, "pi-kami");
				statuses.push(text);
			},
			notify(msg, level) {
				notifications.push({ msg, level });
			},
		},
	};
	const provider = providers.get(mod.PROVIDER_ID);
	assert.ok(provider, `${mod.PROVIDER_ID} provider must register in child harness`);

	if (action === "refuse-unknown") {
		let threw = "";
		for (const fn of handlers.get("before_agent_start") ?? []) {
			try {
				await fn({}, ctx);
			} catch (err) {
				threw = err instanceof Error ? err.message : String(err);
			}
		}
		// Verify streamSimple fails closed with the startup error
		let streamErr = "";
		try {
			await provider.streamSimple(
				{ provider: mod.PROVIDER_ID, id: mod.MODEL_ID, api: "openai-completions", baseUrl: provider.baseUrl },
				{ messages: [] },
				{},
			);
		} catch (err) {
			streamErr = err instanceof Error ? err.message : String(err);
		}
		assert.ok(statuses.length > 0);
		assert.equal(statuses.at(-1), undefined, "failure must clear startup status");
		process.stdout.write(JSON.stringify({ threw, streamErr }));
		process.exit(0);
	}

	if (action === "external-reuse") {
		for (const fn of handlers.get("before_agent_start") ?? []) {
			await fn({}, ctx);
		}
		for (const fn of handlers.get("session_shutdown") ?? []) {
			await fn({ reason: "quit" }, ctx);
		}
		process.stdout.write(JSON.stringify({ ok: true, notifications }));
		process.exit(0);
	}

	if (action === "managed-roundtrip") {
		for (const fn of handlers.get("before_agent_start") ?? []) {
			await fn({}, ctx);
		}
		assert.ok(statuses.some((s) => s?.startsWith("starting ")));
		assert.equal(statuses.at(-1), undefined, "success must clear startup status");
		const stateDir = join(process.env.HOME, ".pi", "kami", backend);
		const statePath = join(stateDir, "server.json");
		const state = JSON.parse(await readFile(statePath, "utf8"));
		const leaseDir = join(stateDir, "clients");
		const leasesDuring = await readdir(leaseDir);

		for (const fn of handlers.get("session_shutdown") ?? []) {
			await fn({ reason: "quit" }, ctx);
		}
		const leasesAfter = await readdir(leaseDir);
		process.stdout.write(JSON.stringify({ backend, state, leasesDuring, leasesAfter, notifications }));
		process.exit(0);
	}

	process.exit(2);
}

async function seedCachedPinnedAssets(home, backend = "ds4", withCast = false) {
	const { PINNED_ASSETS } = await import("../index.ts");
	const assetsDir = join(home, ".pi", "kami", backend, "assets");
	await mkdir(assetsDir, { recursive: true });
	const assets = [PINNED_ASSETS.refusalSteer];
	if (withCast) assets.push(PINNED_ASSETS.castSteer);
	for (const asset of assets) {
		const dest = join(assetsDir, asset.file);
		await writeFile(dest, "");
		await truncate(dest, asset.size);
		const st = await stat(dest);
		await writeFile(
			`${dest}.sha256`,
			JSON.stringify({ size: st.size, mtimeMs: st.mtimeMs, sha256: asset.sha256 }),
		);
	}
	if (backend === "ds4" || backend === "splash") {
		const modelsDir = join(home, ".pi", "kami", "ds4", "models");
		const draftDir = join(modelsDir, "Qwen4-35B-A3B-Dflash2");
		await mkdir(draftDir, { recursive: true });
		await writeFile(join(modelsDir, "mock-model.gguf"), "gguf");
		await writeFile(join(modelsDir, "mock-mmproj.gguf"), "mmproj");
		await writeFile(join(draftDir, "config.json"), "{}");
		await writeFile(join(draftDir, "model.safetensors"), "st");
		return {
			modelPath: join(modelsDir, "mock-model.gguf"),
			visionPath: join(modelsDir, "mock-mmproj.gguf"),
			draftDir,
		};
	}
	return {};
}

async function writeMockServer(binPath, argsLogPath, servedId = "qwen4-35b-a3b") {
	const script = `#!/usr/bin/env bun
import { writeFileSync } from "node:fs";
import { createServer } from "node:http";

const args = process.argv.slice(2);
if (args.includes("--help")) {
  console.log("serve --model-dir --dflash2 --steer --opencc");
  process.exit(0);
}
writeFileSync(${JSON.stringify(argsLogPath)}, JSON.stringify(args));
const portIdx = args.indexOf("--port");
const port = portIdx >= 0 ? Number(args[portIdx + 1]) : 11508;

const server = createServer((req, res) => {
  if (req.url === "/health" || (!${servedId.endsWith("-yskn")} && (req.url === "/ready" || req.url === "/status"))) {
    res.writeHead(200, { "Content-Type": "application/json", Connection: "close" });
    res.end(JSON.stringify({ status: "ok", ready: true, loaded: true }));
    return;
  }
  if (req.url === "/v1/models") {
    res.writeHead(200, { "Content-Type": "application/json", Connection: "close" });
    res.end(JSON.stringify({ data: [{ id: ${JSON.stringify(servedId)} }] }));
    return;
  }
  res.writeHead(404);
  res.end();
});
server.listen(port, "127.0.0.1");
const stop = () => server.close(() => process.exit(0));
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
`;
	await writeFile(binPath, script, { mode: 0o755 });
}

async function testPortProtectionAndExternal() {
	const home = await mkdtemp(join(tmpdir(), "pi-kami-ext-"));
	const port = await freePort();
	let models = [{ id: "qwen4-35b-a3b" }];
	const rogue = createServer((req, res) => {
		if (req.url === "/health" || (req.url === "/ready" && !models[0].status)) {
			res.writeHead(200, { "Content-Type": "application/json", Connection: "close" });
			res.end(JSON.stringify({ status: "ok", loaded: true }));
			return;
		}
		if (req.url === "/v1/models") {
			res.writeHead(200, { "Content-Type": "application/json", Connection: "close" });
			res.end(JSON.stringify({ data: models }));
			return;
		}
		res.writeHead(404);
		res.end();
	});
	await new Promise((r) => rogue.listen(port, "127.0.0.1", r));

	try {
		// Without PI_KAMI_DS4_EXTERNAL=1 -> refuses unknown listener and streamSimple fails closed
		let res = await runCmd(process.execPath, [fileURLToPath(import.meta.url), "--lifecycle-child"], {
			HOME: home,
			PI_KAMI_BACKEND: "ds4",
			PI_KAMI_DS4_UNPINNED: "1",
			PI_KAMI_DS4_PORT: String(port),
			LIFECYCLE_ACTION: "refuse-unknown",
		});
		assert.equal(res.status, 0, res.stderr);
		const refused = JSON.parse(res.stdout.trim());
		assert.match(refused.threw, /PI_KAMI_DS4_EXTERNAL=1/);
		assert.match(refused.streamErr, /PI_KAMI_DS4_EXTERNAL=1/);

		// A live PID alone does not establish ownership after PID reuse.
		const lock = join(home, ".pi", "kami", "lock");
		await mkdir(lock);
		await writeFile(join(lock, "pid"), String(process.pid));
		const busy = await runCmd(process.execPath, [fileURLToPath(import.meta.url), "--lifecycle-child"], {
			HOME: home,
			PI_KAMI_BACKEND: "ds4",
			PI_KAMI_DS4_UNPINNED: "1",
			PI_KAMI_DS4_PORT: String(port),
			PI_KAMI_READY_TIMEOUT_MS: "100",
			LIFECYCLE_ACTION: "refuse-unknown",
		});
		assert.equal(busy.status, 0, busy.stderr);
		assert.match(JSON.parse(busy.stdout).threw, /Timed out waiting for pi-kami startup lock/);
		assert.equal(await readFile(join(lock, "pid"), "utf8"), String(process.pid));
		await writeFile(join(lock, "processStart"), "a previous process");

		// With PI_KAMI_DS4_EXTERNAL=1 -> connects cleanly and leaves external listener alive on quit
		res = await runCmd(process.execPath, [fileURLToPath(import.meta.url), "--lifecycle-child"], {
			HOME: home,
			PI_KAMI_BACKEND: "ds4",
			PI_KAMI_DS4_UNPINNED: "1",
			PI_KAMI_DS4_PORT: String(port),
			PI_KAMI_DS4_EXTERNAL: "1",
			PI_KAMI_READY_TIMEOUT_MS: "2000",
			LIFECYCLE_ACTION: "external-reuse",
		});
		assert.equal(res.status, 0, res.stderr);
		const reused = JSON.parse(res.stdout.trim());
		assert.equal(reused.ok, true);
		await assert.rejects(stat(lock), { code: "ENOENT" });
		const stillUp = await fetch(`http://127.0.0.1:${port}/ready`);
		assert.equal(stillUp.ok, true, "external server listener must remain running after pi quits");

		// Basalt's /health describes the last active model, not necessarily the requested one.
		const basalt = (action) => runCmd(process.execPath, [fileURLToPath(import.meta.url), "--lifecycle-child"], {
			HOME: home, PI_KAMI_BACKEND: "basalt", PI_KAMI_BASALT_PORT: String(port), LIFECYCLE_ACTION: action,
		});
		models = [{ id: "qwen4-35b-a3b-yskn", status: { value: "loaded" } }];
		for (const status of ["missing", "failed", "loaded"]) {
			if (status !== "missing") models[1] = { id: "qwen4-max-astra-35b", status: { value: status } };
			const result = await basalt(status === "loaded" ? "external-reuse" : "refuse-unknown");
			assert.equal(result.status, 0, result.stderr);
			const outcome = JSON.parse(result.stdout);
			if (status === "loaded") assert.equal(outcome.ok, true);
			else assert.match(outcome.streamErr, /not ready with qwen4-max-astra-35b/);
		}
		assert.equal((await fetch(`http://127.0.0.1:${port}/health`)).ok, true);
	} finally {
		await new Promise((r) => rogue.close(r));
		await rm(home, { recursive: true, force: true });
	}
}

async function testSplashRelease() {
	const home = await mkdtemp(join(tmpdir(), "pi-kami-release-"));
	try {
		const version = "1.9.3-cast";
		const folder = `splash-${version}-arm64-macos26`;
		const target = join(home, folder, "bin");
		const archive = join(home, `${folder}.tar.gz`);
		const argsLog = join(home, "release-args.json");
		await mkdir(target, { recursive: true });
		await writeMockServer(join(target, "splash"), argsLog);
		const packed = await runCmd("tar", ["-czf", archive, "-C", home, folder]);
		assert.equal(packed.status, 0, packed.stderr);
		// No network or installed launcher: serve only the fork's exact release path.
		await writeFile(join(home, "splash"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
		await writeFile(join(home, "curl"), `#!/bin/sh
set -eu
while [ "$1" != "-o" ]; do shift; done
test "$3" = "https://github.com/audreyt/splash/releases/download/${version}/${folder}.tar.gz"
cp "$HOME/${folder}.tar.gz" "$2"
`, { mode: 0o755 });
		const seeded = await seedCachedPinnedAssets(home, "splash", true);
		const port = await freePort();
		const launch = (digest) => runCmd(process.execPath, [fileURLToPath(import.meta.url), "--lifecycle-child"], {
			HOME: home, PATH: `${home}:${process.env.PATH}`,
			PI_KAMI_BACKEND: "splash", PI_KAMI_SPLASH_UNPINNED: "1",
			...(digest === undefined ? {} : { PI_KAMI_SPLASH_TARBALL_SHA256: digest }),
			PI_KAMI_DS4_MODEL: seeded.modelPath, PI_KAMI_DS4_VISION: seeded.visionPath,
			PI_KAMI_DS4_DFLASH2: seeded.draftDir, PI_KAMI_WITH_CAST: "1",
			PI_KAMI_SPLASH_PORT: String(port), LIFECYCLE_ACTION: "managed-roundtrip",
		});
		// The fixture has the right release name and shape but is not the pinned binary.
		const bad = await launch();
		assert.notEqual(bad.status, 0);
		assert.match(bad.stderr, /tarball SHA-256 mismatch/);
		await assert.rejects(stat(argsLog), { code: "ENOENT" });
		const good = await launch(createHash("sha256").update(await readFile(archive)).digest("hex"));
		assert.equal(good.status, 0, good.stderr);
		const { state } = JSON.parse(good.stdout);
		assert.equal(await waitFor(() => !pidAlive(state.pid), 6000), true);
		assert.equal(state.version, version);
		await access(join(home, ".pi", "kami", "splash", "runtime", folder, "bin", "splash"), constants.X_OK);
		const args = JSON.parse(await readFile(argsLog, "utf8"));
		assert.deepEqual(args.filter((_, i) => args[i - 1] === "--steer"), [
			join(home, ".pi", "kami", "splash", "assets", "dongfangshuo-qwen4-abliterated.steer.safetensors"),
			join(home, ".pi", "kami", "splash", "assets", "arete-cast-only-L16_39.steer.safetensors:alpha=0.50,norm=0"),
		]);
	} finally {
		await rm(home, { recursive: true, force: true });
	}
}

async function testManagedLaunchAndShutdown() {
	// 1. ds4 fallback
	{
		const home = await mkdtemp(join(tmpdir(), "pi-kami-ds4-"));
		const port = await freePort();
		const mockBin = join(home, "mock-ds4-server");
		const argsLog = join(home, "ds4-args.json");
		const seeded = await seedCachedPinnedAssets(home, "ds4", true);
		await writeMockServer(mockBin, argsLog, "qwen4-35b-a3b");

		try {
			const res = await runCmd(process.execPath, [fileURLToPath(import.meta.url), "--lifecycle-child"], {
				HOME: home,
				PI_KAMI_BACKEND: "ds4",
				PI_KAMI_DS4_UNPINNED: "1",
				PI_KAMI_DS4_BIN: mockBin,
				PI_KAMI_WITH_CAST: "1",
				PI_KAMI_DS4_MODEL: seeded.modelPath,
				PI_KAMI_DS4_VISION: seeded.visionPath,
				PI_KAMI_DS4_DFLASH2: seeded.draftDir,
				PI_KAMI_DS4_PORT: String(port),
				PI_KAMI_MAX_CONTEXT: "128K",
				LIFECYCLE_ACTION: "managed-roundtrip",
			});
			assert.equal(res.status, 0, res.stderr || res.stdout);
			const out = JSON.parse(res.stdout.trim());
			assert.equal(out.backend, "ds4");
			assert.equal(out.state.managedBy, "pi-kami-ds4");
			assert.equal(out.leasesDuring.length, 1, "active lease must exist while running");
			assert.equal(out.leasesAfter.length, 0, "lease must be cleaned up on quit");

			const argv = JSON.parse(await readFile(argsLog, "utf8"));
			assert.ok(argv.includes("-m") && argv.includes(seeded.modelPath));
			assert.ok(argv.includes("--vision") && argv.includes(seeded.visionPath));
			assert.ok(argv.includes("--dflash2") && argv.includes(seeded.draftDir));
			assert.ok(argv.includes("-c") && argv.includes("131072"));
			assert.ok(argv.includes("--default-seed") && argv.includes("42"));
			assert.ok(argv.includes("--verify-rows") && argv.includes("all"));
			assert.ok(argv.some((a) => a.endsWith("/dongfangshuo-qwen4-abliterated.steer.safetensors")));
			assert.ok(argv.some((a) => a.endsWith("/arete-cast-only-L16_39.steer.safetensors:alpha=0.50,norm=0")));
			const openccIdx = argv.indexOf("--opencc");
			assert.ok(openccIdx >= 0 && argv[openccIdx + 1] === "off");
			assert.equal(argv.includes("--suppress-tokens"), false);

			const exited = await waitFor(() => !pidAlive(out.state.pid), 6000);
			assert.equal(exited, true, "managed mock ds4 server must shut down cleanly after quit");
		} finally {
			await rm(home, { recursive: true, force: true });
		}
	}

	// 2. Splash must reuse the local GGUF and R12 instead of downloading MLX weights.
	{
		const home = await mkdtemp(join(tmpdir(), "pi-kami-splash-"));
		const port = await freePort();
		const mockBin = join(home, "mock-splash");
		const argsLog = join(home, "splash-args.json");
		const seeded = await seedCachedPinnedAssets(home, "splash");
		await writeMockServer(mockBin, argsLog);

		try {
			const res = await runCmd(process.execPath, [fileURLToPath(import.meta.url), "--lifecycle-child"], {
				HOME: home,
				PI_KAMI_BACKEND: "splash",
				PI_KAMI_SPLASH_UNPINNED: "1",
				PI_KAMI_SPLASH_BIN: mockBin,
				PI_KAMI_DS4_MODEL: seeded.modelPath,
				PI_KAMI_DS4_VISION: seeded.visionPath,
				PI_KAMI_DS4_DFLASH2: seeded.draftDir,
				PI_KAMI_SPLASH_PORT: String(port),
				PI_KAMI_MAX_CONTEXT: "256K",
				LIFECYCLE_ACTION: "managed-roundtrip",
			});
			assert.equal(res.status, 0, res.stderr || res.stdout);
			const out = JSON.parse(res.stdout.trim());
			assert.equal(out.backend, "splash");
			assert.equal(out.state.managedBy, "pi-kami-splash");
			assert.equal(out.leasesDuring.length, 1);
			assert.equal(out.leasesAfter.length, 0);

			const argv = JSON.parse(await readFile(argsLog, "utf8"));
			assert.equal(argv[0], "serve");
			assert.equal(argv[argv.indexOf("--model-dir") + 1], seeded.modelPath);
			assert.equal(argv[argv.indexOf("--mmproj") + 1], seeded.visionPath);
			assert.equal(argv[argv.indexOf("--draft-model") + 1], seeded.draftDir);
			assert.ok(argv.includes("--default-seed") && argv.includes("42"));
			assert.ok(argv.includes("--verify-rows") && argv.includes("all"));
			assert.ok(argv.includes("--max-context") && argv.includes("262144"));

			const exited = await waitFor(() => !pidAlive(out.state.pid), 6000);
			assert.equal(exited, true, "managed mock Splash server must shut down cleanly after quit");
		} finally {
			await rm(home, { recursive: true, force: true });
		}
	}
	// GB10 shares system memory; discrete cards can plan offload from free VRAM.
	for (const [gpu, offload] of [["12.1, [N/A]", "off"], ["12.0, 24576", "auto"]]) {
		const home = await mkdtemp(join(tmpdir(), "pi-kami-yskn-"));
		try {
			await writeFile(join(home, "nvidia-smi"), `#!/bin/sh\necho '${gpu}'\n`, { mode: 0o755 });
			const bin = join(home, "yasakani");
			const argsLog = join(home, "yskn-args.json");
			const draft = join(home, "r12.yskn");
			await writeFile(draft, "draft");
			await seedCachedPinnedAssets(home, "yasakani");
			await writeMockServer(bin, argsLog, "qwen4-35b-a3b-yskn");
			const res = await runCmd(process.execPath, [fileURLToPath(import.meta.url), "--lifecycle-child"], {
				HOME: home,
				PATH: `${home}:${process.env.PATH}`,
				PI_KAMI_BACKEND: "yasakani",
				PI_KAMI_YASAKANI_BIN: bin,
				PI_KAMI_YASAKANI_MODEL_DIR: home,
				PI_KAMI_YASAKANI_DFLASH2: draft,
				PI_KAMI_YASAKANI_PORT: String(await freePort()),
				PI_KAMI_READY_TIMEOUT_MS: "6000",
				LIFECYCLE_ACTION: "managed-roundtrip",
			});
			assert.equal(res.status, 0, res.stderr);
			const out = JSON.parse(res.stdout);
			// The watchdog needs server.json until shutdown, even if an argv assertion fails.
			assert.equal(await waitFor(() => !pidAlive(out.state.pid), 6000), true);
			assert.equal(out.state.managedBy, "pi-kami-yasakani");
			assert.equal(out.leasesDuring.length, 1);
			assert.equal(out.leasesAfter.length, 0);
			const argv = JSON.parse(await readFile(argsLog, "utf8"));
			assert.equal(argv[argv.indexOf("--model-dir") + 1], home);
			assert.equal(argv[argv.indexOf("--dflash2") + 1], draft);
			assert.equal(argv[argv.indexOf("--host-expert-layers") + 1], offload, gpu);
			assert.deepEqual(argv.filter((_, i) => argv[i - 1] === "--steer"), [
				join(home, ".pi", "kami", "yasakani", "assets", "dongfangshuo-qwen4-abliterated.steer.safetensors"),
			]);
			assert.equal(argv[argv.indexOf("--opencc") + 1], "off");
			assert.equal(argv.includes("--suppress-tokens"), false);
		} finally {
			await rm(home, { recursive: true, force: true });
		}
	}
}

await testLocalInstaller();
await testPortProtectionAndExternal();
await testSplashRelease();
await testManagedLaunchAndShutdown();
console.log(
	"Lifecycle verified: installer, unknown-port refusal, external reuse, YASAKANI/Splash/ds4 launch, leases and watchdog shutdown",
);
