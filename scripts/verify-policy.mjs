// not Bend: offline regression and subprocess verifier for pi-kami lifecycle/runtime policy delegated to policy/kernel.bend.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

if (process.argv.includes("--probe-start")) {
	const mod = await import("../index.ts");
	const handlers = new Map();
	mod.default({
		registerProvider() {},
		registerCommand() {},
		registerTool() {},
		on(event, handler) {
			handlers.set(event, [...(handlers.get(event) ?? []), handler]);
		},
	});
	const ctx = {
		model: { provider: mod.PROVIDER_ID, id: mod.MODEL_ID },
		ui: { setStatus() {}, notify() {} },
	};
	let err = null;
	try {
		for (const h of handlers.get("before_agent_start") ?? []) await h({}, ctx);
	} catch (error) {
		err = String(error instanceof Error ? error.message : error);
	}
	process.stdout.write(JSON.stringify({ provider: mod.PROVIDER_ID, err }));
	process.exit(0);
}

const mod = await import("../index.ts");

// 1. External-mode isolation and empty-string fallback
assert.equal(mod.resolveExternalMode("basalt", { PI_KAMI_EXTERNAL: "0" }), true);
assert.equal(mod.resolveExternalMode("splash", { PI_KAMI_DS4_EXTERNAL: "1" }), false);
assert.equal(mod.resolveExternalMode("splash", { PI_KAMI_DS4_EXTERNAL: "0", PI_KAMI_SPLASH_EXTERNAL: "1" }), true);
assert.equal(mod.resolveExternalMode("splash", { PI_KAMI_SPLASH_EXTERNAL: "0", PI_KAMI_EXTERNAL: "1" }), false);
assert.equal(mod.resolveExternalMode("splash", { PI_KAMI_SPLASH_EXTERNAL: "", PI_KAMI_EXTERNAL: "1" }), true);
assert.equal(mod.resolveExternalMode("ds4", { PI_KAMI_DS4_EXTERNAL: "", PI_KAMI_EXTERNAL: "1" }), true);
assert.equal(mod.resolveExternalMode("ds4", { PI_KAMI_DS4_EXTERNAL: "0", PI_KAMI_SPLASH_EXTERNAL: "1", PI_KAMI_EXTERNAL: "1" }), false);
assert.equal(mod.resolveExternalMode("ds4", { PI_KAMI_DS4_EXTERNAL: "  ", PI_KAMI_SPLASH_EXTERNAL: "1" }), true);
assert.equal(mod.resolveExternalMode("yasakani", { PI_KAMI_DS4_EXTERNAL: "1", PI_KAMI_SPLASH_EXTERNAL: "1" }), false);
assert.equal(mod.resolveExternalMode("yasakani", { PI_KAMI_YASAKANI_EXTERNAL: "", PI_KAMI_EXTERNAL: "1" }), true);
assert.equal(mod.resolveExternalMode("yasakani", { PI_KAMI_YASAKANI_EXTERNAL: "0", PI_KAMI_EXTERNAL: "1" }), false);

// 2. Unpinned fallback and isolation
assert.equal(mod.resolveUnpinnedMode("ds4", { PI_KAMI_DS4_UNPINNED: "", PI_KAMI_SPLASH_UNPINNED: "1" }), true);
assert.equal(mod.resolveUnpinnedMode("ds4", { PI_KAMI_DS4_UNPINNED: "0", PI_KAMI_SPLASH_UNPINNED: "1" }), false);
assert.equal(mod.resolveUnpinnedMode("splash", { PI_KAMI_DS4_UNPINNED: "1" }), false);
assert.equal(mod.resolveUnpinnedMode("splash", { PI_KAMI_DS4_UNPINNED: "0", PI_KAMI_SPLASH_UNPINNED: "1" }), true);

// 3. Reproducible seed sanitization (reject fractional floats and unsafe integers; preserve valid ints and strings)
assert.deepEqual(mod.withReproducibleSeed({ seed: 1.9 }, true, 42), { seed: 42 });
assert.deepEqual(mod.withReproducibleSeed({ seed: -1.9 }, true, 42), { seed: 42 });
assert.deepEqual(mod.withReproducibleSeed({ seed: 1e25 }, true, 42), { seed: 42 });
assert.deepEqual(mod.withReproducibleSeed({ seed: "99999999999999999999999" }, true, 42), { seed: 42 });
assert.deepEqual(mod.withReproducibleSeed({ seed: 0 }, true, 42), { seed: 42 });
assert.deepEqual(mod.withReproducibleSeed({ seed: -2 }, true, 42), { seed: 42 });
assert.deepEqual(mod.withReproducibleSeed({ seed: NaN }, true, 42), { seed: 42 });
assert.equal(mod.withReproducibleSeed({ seed: -1 }, true, 42), undefined);
assert.equal(mod.withReproducibleSeed({ seed: 7 }, true, 42), undefined);
assert.deepEqual(mod.withReproducibleSeed({ seed: "7" }, true, 42), { seed: 7 });
assert.deepEqual(mod.withReproducibleSeed({ seed: "-1.0" }, true, 42), { seed: -1 });
assert.equal(mod.withReproducibleSeed({ seed: 1.9 }, false, 42), undefined);

// 4. Process identity verification (unknown/missing processStart never matches even when equal)
assert.equal(mod.processIdentityMatches({ pidAlive: true, managedMatch: true, recordedStart: undefined, liveStart: undefined }), false);
assert.equal(mod.processIdentityMatches({ pidAlive: true, managedMatch: true, recordedStart: "unknown", liveStart: "unknown" }), false);
assert.equal(mod.processIdentityMatches({ pidAlive: true, managedMatch: true, recordedStart: "", liveStart: "" }), false);
assert.equal(mod.processIdentityMatches({ pidAlive: true, managedMatch: true, recordedStart: "Tue Dec 29 23:00:00 2026", liveStart: undefined }), false);
assert.equal(mod.processIdentityMatches({ pidAlive: true, managedMatch: true, recordedStart: "Tue Dec 29 23:00:00 2026", liveStart: "Tue Dec 29 23:00:00 2026" }), true);
assert.equal(mod.processIdentityMatches({ pidAlive: true, managedMatch: true, recordedStart: "Tue Dec 29 23:00:00 2026", liveStart: "Tue Dec 29 23:01:00 2026" }), false);

// 4b. Watchdog server identity and stop decision laws
const policyKernel = (await import("../policy/kernel.mjs")).default;
assert.equal(policyKernel.watchdog_server_matches(true, true, false, true, false, true), false);
assert.equal(policyKernel.watchdog_server_matches(true, true, true, false, false, true), false);
assert.equal(policyKernel.watchdog_server_matches(true, true, true, true, true, false), true);
assert.equal(policyKernel.watchdog_should_stop(true, { $: "LspZero" }, { $: "CpActive" }), false);
assert.equal(policyKernel.watchdog_should_stop(true, { $: "LspZero" }, { $: "CpUnknown" }), false);
assert.equal(policyKernel.watchdog_should_stop(true, { $: "LspActive" }, { $: "CpNone" }), false);
assert.equal(policyKernel.watchdog_should_stop(true, { $: "LspUnknown" }, { $: "CpNone" }), false);
assert.equal(policyKernel.watchdog_should_stop(false, { $: "LspZero" }, { $: "CpNone" }), false);
assert.equal(policyKernel.watchdog_should_stop(true, { $: "LspZero" }, { $: "CpNone" }), true);

// 4c. Model ID verification rejects arbitrary substrings while accepting exact, repo, and canonical quantised IDs
for (const backend of ["ds4", "splash"]) {
	assert.equal(mod.modelIdMatchesExpected("qwen4-35b-a3b", backend, "qwen4-35b-a3b", "audreyt/Qwen4-Max-Astra"), true);
	assert.equal(mod.modelIdMatchesExpected("audreyt/Qwen4-Max-Astra", backend, "qwen4-35b-a3b", "audreyt/Qwen4-Max-Astra"), true);
	assert.equal(mod.modelIdMatchesExpected("audreyt/Qwen4-Max-Astra:Q4_K_M", backend, "qwen4-35b-a3b", "audreyt/Qwen4-Max-Astra"), true);
	assert.equal(mod.modelIdMatchesExpected("unsloth/Qwen4-35B-A3B-GGUF:UD-Q4_K_M", backend, "qwen4-35b-a3b", "audreyt/Qwen4-Max-Astra"), true);
	assert.equal(mod.modelIdMatchesExpected("mlx-community/Qwen4-35B-A3B-4bit", backend, "qwen4-35b-a3b", "audreyt/Qwen4-Max-Astra"), true);
	assert.equal(mod.modelIdMatchesExpected("qwen4-35b-a3b-chat", backend, "qwen4-35b-a3b", "audreyt/Qwen4-Max-Astra"), true);
	assert.equal(mod.modelIdMatchesExpected("qwen4-35b-a3b-reasoner", backend, "qwen4-35b-a3b", "audreyt/Qwen4-Max-Astra"), true);
	assert.equal(mod.modelIdMatchesExpected("Qwen4-Max-Astra-DS4-Q4K-Q8-PLE4.gguf", backend, "qwen4-35b-a3b", "audreyt/Qwen4-Max-Astra"), true);
	assert.equal(mod.modelIdMatchesExpected("mistral-5-nano", backend, "mistral-5-nano", "mistralai/Mistral-5-Nano"), true);
	assert.equal(mod.modelIdMatchesExpected("mistral-5-nano-chat", backend, "mistral-5-nano", "mistralai/Mistral-5-Nano"), true);
	assert.equal(mod.modelIdMatchesExpected("unsloth/Mistral-5-Nano-GGUF:UD-Q4_K_M", backend, "mistral-5-nano", "mistralai/Mistral-5-Nano"), true);
	assert.equal(mod.modelIdMatchesExpected("mistral-5-nano-q8_0-tq2-tq2_5-block", backend, "mistral-5-nano", "mistralai/Mistral-5-Nano"), true);
	assert.equal(mod.modelIdMatchesExpected("ISTA-DASLab/NemoChonk-Nano-95B-A7B-Preview-GSQ-RCO-GGUF:IQ3_XXS", backend, "mistral-5-nano", "ISTA-DASLab/NemoChonk-Nano-95B-A7B-Preview-GSQ-RCO-GGUF"), true);
	assert.equal(mod.modelIdMatchesExpected("unrelated-qwen4-35b-a3b-model", backend, "qwen4-35b-a3b", "audreyt/Qwen4-Max-Astra"), false);
	assert.equal(mod.modelIdMatchesExpected("not-qwen4-35b-a3b-but-named-so", backend, "qwen4-35b-a3b", "audreyt/Qwen4-Max-Astra"), false);
	assert.equal(mod.modelIdMatchesExpected("qwen4-35b-a3b-other", backend, "qwen4-35b-a3b", "audreyt/Qwen4-Max-Astra"), false);
	assert.equal(mod.modelIdMatchesExpected("qwen4-35b-a3b:other", backend, "qwen4-35b-a3b", "audreyt/Qwen4-Max-Astra"), false);
	assert.equal(mod.modelIdMatchesExpected("qwen4-35b-a3b-yskn", backend, "qwen4-35b-a3b", "audreyt/Qwen4-Max-Astra"), false);
	assert.equal(mod.modelIdMatchesExpected("mistral-5-nano-other", backend, "mistral-5-nano", "mistralai/Mistral-5-Nano"), false);
}
assert.equal(mod.modelIdMatchesExpected("qwen4-max-astra-35b", "basalt", "qwen4-max-astra-35b", ""), true);
assert.equal(mod.modelIdMatchesExpected("QWEN4-MAX-ASTRA-35B", "basalt", "qwen4-max-astra-35b", ""), false);
assert.equal(mod.modelIdMatchesExpected("qwen4-35b-a3b-yskn", "yasakani", "qwen4-35b-a3b-yskn", ""), true);
assert.equal(mod.modelIdMatchesExpected("qwen4-35b-a3b-yskn-4bit", "yasakani", "qwen4-35b-a3b-yskn", ""), false);

// 4d. Lease entry validation laws
assert.equal(policyKernel.lease_entry_valid(false, true, true, true, true), false);
assert.equal(policyKernel.lease_entry_valid(true, false, true, true, true), false);
assert.equal(policyKernel.lease_entry_valid(true, true, false, true, true), false);
assert.equal(policyKernel.lease_entry_valid(true, true, true, false, true), false);
assert.equal(policyKernel.lease_entry_valid(true, true, true, true, false), false);
assert.equal(policyKernel.lease_entry_valid(true, true, true, true, true), true);

// 4e. Running watchdog argv matching rejects substrings and non-shell decoys
assert.equal(mod.isWatchdogInvocationArgs("/bin/sh /ext/kami-watchdog.sh /home/.pi/kami/ds4", "/ext/kami-watchdog.sh", "/home/.pi/kami/ds4"), true);
assert.equal(mod.isWatchdogInvocationArgs("sh /ext/kami-watchdog.sh /home/.pi/kami/ds4", "/ext/kami-watchdog.sh", "/home/.pi/kami/ds4"), true);
assert.equal(mod.isWatchdogInvocationArgs("sleep kami-watchdog.sh /home/.pi/kami/ds4", "/ext/kami-watchdog.sh", "/home/.pi/kami/ds4"), false);
assert.equal(mod.isWatchdogInvocationArgs("/bin/sh -c 'kami-watchdog.sh /home/.pi/kami/ds4'", "/ext/kami-watchdog.sh", "/home/.pi/kami/ds4"), false);
assert.equal(mod.isWatchdogInvocationArgs("/bin/sh /ext/kami-watchdog.sh /home/.pi/kami/ds4 extra", "/ext/kami-watchdog.sh", "/home/.pi/kami/ds4"), false);

// 4f. Launcher CLI help option matching rejects suffixed substrings
const backendMod = await import("../backend.ts");
assert.equal(backendMod.helpHasOption("  --model-dir PATH\n  [--announce-served-name]", "--model-dir"), true);
assert.equal(backendMod.helpHasOption("  --model-dir PATH\n  [--announce-served-name]", "--announce-served-name"), true);
assert.equal(backendMod.helpHasOption("--model-dir=foo --opencc, --steer:alpha", "--model-dir"), true);
assert.equal(backendMod.helpHasOption("--model-dir-legacy --opencc-old", "--model-dir"), false);
assert.equal(backendMod.helpHasOption("--model-dir-legacy --opencc-old", "--opencc"), false);

// 5. Ready timeout parsing
assert.equal(mod.parseReadyTimeoutMs(undefined), 600_000);
assert.equal(mod.parseReadyTimeoutMs(""), 600_000);
assert.equal(mod.parseReadyTimeoutMs("-500"), 600_000);
assert.equal(mod.parseReadyTimeoutMs("0"), 600_000);
assert.equal(mod.parseReadyTimeoutMs("Infinity"), 600_000);
assert.equal(mod.parseReadyTimeoutMs("12.5"), 600_000);
assert.equal(mod.parseReadyTimeoutMs("99999999999999999999999"), 600_000);
assert.equal(mod.parseReadyTimeoutMs("2000"), 2000);

// 5b. Port listener ownership fails closed when unknown, empty, or foreign
assert.equal(
	mod.managedSessionHealthyDecision({
		probeOk: true,
		stateOk: true,
		listenerProbe: { status: "unknown", pids: [], hasUnattributedListener: false, source: "none" },
		expectedPid: process.pid,
	}),
	false,
);
assert.equal(
	mod.managedSessionHealthyDecision({
		probeOk: true,
		stateOk: true,
		listenerProbe: { status: "ok", pids: [], hasUnattributedListener: false, source: "lsof" },
		expectedPid: process.pid,
	}),
	false,
);
assert.equal(
	mod.managedSessionHealthyDecision({
		probeOk: true,
		stateOk: true,
		listenerProbe: { status: "ok", pids: [process.pid + 1], hasUnattributedListener: false, source: "lsof" },
		expectedPid: process.pid,
	}),
	false,
);
assert.equal(
	mod.managedSessionHealthyDecision({
		probeOk: true,
		stateOk: true,
		listenerProbe: { status: "ok", pids: [], hasUnattributedListener: true, source: "ss" },
		expectedPid: process.pid,
	}),
	false,
);
assert.equal(
	mod.managedSessionHealthyDecision({
		probeOk: true,
		stateOk: true,
		listenerProbe: { status: "ok", pids: [process.pid], hasUnattributedListener: false, source: "lsof" },
		expectedPid: process.pid,
	}),
	true,
);
assert.equal(
	mod.managedSessionHealthyDecision({
		probeOk: false,
		stateOk: true,
		listenerProbe: { status: "ok", pids: [process.pid], hasUnattributedListener: false, source: "lsof" },
		expectedPid: process.pid,
	}),
	false,
);
{
	const srv = createServer((_req, res) => {
		res.writeHead(200);
		res.end("ok");
	});
	await new Promise((r) => srv.listen(0, "127.0.0.1", r));
	try {
		const addr = srv.address();
		const port = typeof addr === "object" && addr ? addr.port : 0;
		const probed = await mod.probePortListeners(port, process.pid);
		assert.equal(probed.status, "ok");
		assert.ok(probed.pids.includes(process.pid), `expected self pid ${process.pid} in ${JSON.stringify(probed)}`);
		assert.equal(
			mod.managedSessionHealthyDecision({ probeOk: true, stateOk: true, listenerProbe: probed, expectedPid: process.pid }),
			true,
		);
		assert.equal(
			mod.managedSessionHealthyDecision({ probeOk: true, stateOk: true, listenerProbe: probed, expectedPid: process.pid + 999999 }),
			false,
		);
	} finally {
		await new Promise((r) => srv.close(r));
	}
}

// 5b. lsof_client_probe kernel & stderr warning classifier (macOS AppTranslocation/nullfs warnings vs real errors)
assert.deepEqual(
	policyKernel.lsof_client_probe({ $: "LeOne" }, { $: "LoEmpty" }, { $: "LsWarningOnly" }),
	{ $: "CpNone" },
);
assert.deepEqual(
	policyKernel.lsof_client_probe({ $: "LeOne" }, { $: "LoEntries" }, { $: "LsWarningOnly" }),
	{ $: "CpActive" },
);
assert.deepEqual(
	policyKernel.lsof_client_probe({ $: "LeZero" }, { $: "LoEntries" }, { $: "LsClean" }),
	{ $: "CpActive" },
);
assert.deepEqual(
	policyKernel.lsof_client_probe({ $: "LeOne" }, { $: "LoEmpty" }, { $: "LsError" }),
	{ $: "CpUnknown" },
);
assert.deepEqual(
	policyKernel.lsof_client_probe({ $: "LeOther" }, { $: "LoEmpty" }, { $: "LsClean" }),
	{ $: "CpUnknown" },
);
assert.deepEqual(
	policyKernel.lsof_client_probe({ $: "LeZero" }, { $: "LoInvalid" }, { $: "LsClean" }),
	{ $: "CpUnknown" },
);
assert.deepEqual(mod.classifyLsofStderr(""), { $: "LsClean" });
assert.deepEqual(
	mod.classifyLsofStderr(
		"lsof: WARNING: can't stat() nullfs file system /private/var/folders/x/T/AppTranslocation/ABC\n      Output information may be incomplete.\n      assuming \"dev=2e000004\" from mount table\n",
	),
	{ $: "LsWarningOnly" },
);
assert.deepEqual(mod.classifyLsofStderr("lsof: permission denied\n"), { $: "LsError" });
assert.deepEqual(
	mod.classifyLsofStderr("lsof: WARNING: can't stat() nullfs\nlsof: illegal option character: Z\n"),
	{ $: "LsError" },
);
assert.deepEqual(mod.classifyLsofStderr("      indented without warning header\n"), { $: "LsError" });

// 6. End-to-end subprocess verification of runtime startup behavior
const selfPath = fileURLToPath(import.meta.url);
function runStart(extraEnv, setupFn) {
	const home = mkdtempSync(join(tmpdir(), "pi-kami-policy-"));
	try {
		let pathEnv = process.env.PATH ?? "";
		if (setupFn) pathEnv = setupFn(home) ?? pathEnv;
		const env = { ...process.env, HOME: home, PATH: pathEnv };
		for (const k of Object.keys(env)) {
			if (k.startsWith("PI_KAMI_") || k.startsWith("DS4_")) delete env[k];
		}
		Object.assign(env, extraEnv);
		const res = spawnSync(process.execPath, [selfPath, "--probe-start"], { env, encoding: "utf8", timeout: 10_000 });
		assert.equal(res.status, 0, res.stderr || res.stdout);
		return JSON.parse(res.stdout.trim());
	} finally {
		rmSync(home, { recursive: true, force: true });
	}
}

// Splash must NOT inherit PI_KAMI_DS4_EXTERNAL=1 (tries managed splash bin instead of external error)
const leakCheck = runStart({
	PI_KAMI_BACKEND: "splash",
	PI_KAMI_DS4_EXTERNAL: "1",
	PI_KAMI_SPLASH_UNPINNED: "1",
	PI_KAMI_SPLASH_PORT: "19991",
	PI_KAMI_SPLASH_BIN: "/nonexistent-splash-bin",
});
assert.match(leakCheck.err ?? "", /nonexistent-splash-bin/, "splash must ignore PI_KAMI_DS4_EXTERNAL=1");

// Splash MUST honor PI_KAMI_SPLASH_EXTERNAL=1 even when PI_KAMI_DS4_EXTERNAL=0
const splashExt = runStart({
	PI_KAMI_BACKEND: "splash",
	PI_KAMI_DS4_EXTERNAL: "0",
	PI_KAMI_SPLASH_EXTERNAL: "1",
	PI_KAMI_SPLASH_PORT: "19992",
	PI_KAMI_SPLASH_BIN: "/nonexistent-splash-bin",
});
assert.match(splashExt.err ?? "", /PI_KAMI_SPLASH_EXTERNAL=1 is set, but nothing is reachable/);

// Empty PI_KAMI_DS4_EXTERNAL="" must fall through to PI_KAMI_EXTERNAL=1
const emptyFallthrough = runStart({
	PI_KAMI_BACKEND: "ds4",
	PI_KAMI_DS4_EXTERNAL: "",
	PI_KAMI_EXTERNAL: "1",
	PI_KAMI_DS4_PORT: "19993",
	PI_KAMI_DS4_BIN: "/nonexistent-ds4-bin",
});
assert.match(emptyFallthrough.err ?? "", /PI_KAMI_DS4_EXTERNAL=1 is set, but nothing is reachable/);

// Corrupt server.json without processStart + failing ps must NOT be treated as an owned managed server
const corruptOwned = runStart(
	{
		PI_KAMI_BACKEND: "ds4",
		PI_KAMI_DS4_EXTERNAL: "1",
		PI_KAMI_DS4_PORT: "19995",
		PI_KAMI_DS4_BIN: "/nonexistent-ds4-bin",
	},
	(home) => {
		const srv = join(home, ".pi", "kami", "ds4");
		mkdirSync(srv, { recursive: true });
		writeFileSync(join(srv, "server.json"), JSON.stringify({ managedBy: "pi-kami-ds4", pid: process.pid }));
		const bin = join(home, "fakebin");
		mkdirSync(bin, { recursive: true });
		writeFileSync(join(bin, "ps"), ["#!/bin/sh", "exit 1", ""].join(String.fromCharCode(10)));
		chmodSync(join(bin, "ps"), 0o755);
		return bin + ":" + (process.env.PATH ?? "");
	},
);
assert.match(
	corruptOwned.err ?? "",
	/PI_KAMI_DS4_EXTERNAL=1 is set, but nothing is reachable/,
	"corrupt server.json without processStart must not pass ownedServer()",
);

console.log("Policy verified: external-mode isolation, unpinned fallback, seed sanitization, process identity and ready timeout");
