#!/usr/bin/env bun
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, truncateSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";

const ROOT = resolve(import.meta.dir, "..");
const INDEX_TS = join(ROOT, "index.ts");
const INSTALL_SH = join(ROOT, "install-pi-extension-local.sh");

const cleanupCallbacks = [];
async function cleanupAll() {
  while (cleanupCallbacks.length > 0) {
    const fn = cleanupCallbacks.pop();
    try {
      await fn();
    } catch {}
  }
}

process.on("SIGINT", async () => {
  await cleanupAll();
  process.exit(130);
});
process.on("SIGTERM", async () => {
  await cleanupAll();
  process.exit(143);
});

async function getFreePort() {
  return new Promise((resolvePort, reject) => {
    const srv = createServer();
    srv.unref();
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close((err) => (err ? reject(err) : resolvePort(port)));
    });
    srv.on("error", reject);
  });
}

async function startHttpMock(handler) {
  const srv = createServer(handler);
  await new Promise((resolveListen, reject) => {
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", resolveListen);
  });
  const addr = srv.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  return {
    port,
    close: () => new Promise((res) => srv.close(() => res())),
  };
}

function makeTempDir(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  cleanupCallbacks.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function isPidAlive(pid) {
  if (!pid || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === "EPERM";
  }
}

function waitFor(fn, timeoutMs = 15_000, stepMs = 150) {
  return new Promise(async (resolveWait, rejectWait) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const val = await fn();
      if (val) {
        resolveWait(val);
        return;
      }
      await new Promise((r) => setTimeout(r, stepMs));
    }
    rejectWait(new Error(`Timed out after ${timeoutMs}ms waiting for condition`));
  });
}

function seedMockKapitsaArtifacts(homeDir) {
  const kapitsaDir = join(homeDir, ".pi", "kami", "kapitsa");
  const dflashDir = join(kapitsaDir, "drafters", "nace-ai--Qwen3.8-27B-DFlash2-Kapitsa@4f950469095a4c799ca2297b1f444b349e672b71");
  const visionDir = join(kapitsaDir, "vision", "NousResearch--Arete-27B@108f0afbdcfaa1ceeda4a635004304dfff6d4da2");
  const baseDir = join(kapitsaDir, "home", "models", "audreyt--Arete-27B-pi-MLX-4bit@1e17dd1312614dbc21234fa19b5e6cc4bcc30b3c");
  mkdirSync(dflashDir, { recursive: true });
  mkdirSync(visionDir, { recursive: true });
  mkdirSync(join(baseDir, ".kapitsa"), { recursive: true });

  // DFlash2 config + verified sparse weights file
  const dfConfig = '{"hidden_size":5120}\n';
  writeFileSync(join(dflashDir, "config.json"), dfConfig);
  const dfCfgStat = statSync(join(dflashDir, "config.json"));
  const dfCfgSha = createHash("sha256").update(dfConfig).digest("hex");
  writeFileSync(
    join(dflashDir, "config.json.sha256"),
    JSON.stringify({ size: dfCfgStat.size, mtimeMs: dfCfgStat.mtimeMs, sha256: dfCfgSha }),
  );
  // Sparse truncate is zero physical bytes on APFS; stamp skips full hashing when size+mtime match.
  // Actually downloadPinnedFile checks sha256 against KAPITSA_DFLASH_CONFIG_SHA256, so stamp exact pinned hashes:
  writeFileSync(
    join(dflashDir, "config.json"),
    Buffer.alloc(1_240, 0x20),
  );
  const cfgStat = statSync(join(dflashDir, "config.json"));
  writeFileSync(
    join(dflashDir, "config.json.sha256"),
    JSON.stringify({
      size: 1_240,
      mtimeMs: cfgStat.mtimeMs,
      sha256: "20ba4168f8e4048db318359dab061ddde3e59636d44738840f6009420bd0a1b4",
    }),
  );

  const dfWeightsPath = join(dflashDir, "model.safetensors");
  writeFileSync(dfWeightsPath, "");
  truncateSync(dfWeightsPath, 3_848_817_920);
  const dfWStat = statSync(dfWeightsPath);
  writeFileSync(
    `${dfWeightsPath}.sha256`,
    JSON.stringify({
      size: 3_848_817_920,
      mtimeMs: dfWStat.mtimeMs,
      sha256: "d76cee298a985b9a58dfb1987c3b9ec30d3c3efd257356e0ed304492b03024ef",
    }),
  );

  // Vision preprocessor + sparse vision.safetensors with valid header & stamp
  const preprocPath = join(visionDir, "preprocessor_config.json");
  writeFileSync(preprocPath, Buffer.alloc(443, 0x20));
  const preStat = statSync(preprocPath);
  writeFileSync(
    `${preprocPath}.sha256`,
    JSON.stringify({
      size: 443,
      mtimeMs: preStat.mtimeMs,
      sha256: "3a159dfec9978a186a72ba085e0ad6a050f3968d8b364218d7bd13f5c89381f2",
    }),
  );

  const visionHdrObj = {
    "model.visual.patch_embed.proj.weight": {
      dtype: "BF16",
      shape: [1152, 3, 2, 16, 16],
      data_offsets: [0, 921_460_192],
    },
  };
  const hdrJson = Buffer.from(JSON.stringify(visionHdrObj), "utf8");
  const hdrPad = Buffer.concat([hdrJson, Buffer.alloc((8 - (hdrJson.length % 8)) % 8, 0x20)]);
  const lenBuf = Buffer.alloc(8);
  lenBuf.writeBigUInt64LE(BigInt(hdrPad.length), 0);
  const visionPath = join(visionDir, "vision.safetensors");
  writeFileSync(visionPath, Buffer.concat([lenBuf, hdrPad]));
  truncateSync(visionPath, 8 + hdrPad.length + 921_460_192);
  const visStat = statSync(visionPath);
  writeFileSync(
    `${visionPath}.sha256`,
    JSON.stringify({
      size: visStat.size,
      mtimeMs: visStat.mtimeMs,
      payloadSha256: "c623c5ec68429f48689a011872157782c85508517faaa66de38250e0ad4b145b",
    }),
  );

  // Minimal base model matching isBaseModelComplete()
  const baseCfg = JSON.stringify({ model_type: "qwen3_5", architectures: ["Qwen3_5ForConditionalGeneration"] });
  const baseIdx = JSON.stringify({ weight_map: { "language_model.model.embed_tokens.weight": "model-00001-of-00003.safetensors" } });
  writeFileSync(join(baseDir, "config.json"), baseCfg);
  writeFileSync(join(baseDir, "model.safetensors.index.json"), baseIdx);
  writeFileSync(
    join(baseDir, ".kapitsa", "manifest.json"),
    JSON.stringify({
      commit: "1e17dd1312614dbc21234fa19b5e6cc4bcc30b3c",
      completed_at: "2026-11-20T00:00:00Z",
      files: [
        { path: "config.json", size: Buffer.byteLength(baseCfg) },
        { path: "model.safetensors.index.json", size: Buffer.byteLength(baseIdx) },
      ],
    }),
  );
}

function createFakeToolchain(binDir, { ds4RuntimeDir, kapitsaPort, ds4Port }) {
  mkdirSync(binDir, { recursive: true });
  mkdirSync(ds4RuntimeDir, { recursive: true });

  // Fake sysctl wrapper: returns 114688 for iogpu.wired_limit_mb and delegates everything else to /usr/sbin/sysctl
  const sysctlPath = join(binDir, "sysctl");
  writeFileSync(
    sysctlPath,
    `#!/bin/sh
if [ "$1" = "-n" ] && [ "$2" = "iogpu.wired_limit_mb" ]; then
  echo 114688
  exit 0
fi
exec /usr/sbin/sysctl "$@"
`,
  );
  chmodSync(sysctlPath, 0o755);

  // Fake download script (no-op)
  const dlScript = join(ds4RuntimeDir, "download_model.sh");
  writeFileSync(dlScript, "#!/bin/sh\nexit 0\n");
  chmodSync(dlScript, 0o755);
  writeFileSync(join(ds4RuntimeDir, "Makefile"), "ds4-server:\n\t@true\n");
  writeFileSync(join(ds4RuntimeDir, "ds4_server.c"), "int main(void) { return 0; }\n");

  // Fake ds4-server executable (bun script named ds4-server)
  const ds4ServerPath = join(ds4RuntimeDir, "ds4-server");
  writeFileSync(
    ds4ServerPath,
    `#!${process.execPath}
import { createServer } from "node:http";
const port = ${ds4Port};
const srv = createServer((req, res) => {
  if (req.url === "/v1/models" || req.url === "/health") {
    res.writeHead(200, { "Content-Type": "application/json", "Connection": "close" });
    res.end(JSON.stringify({ object: "list", data: [{ id: "deepseek-v4-flash", active: true }] }));
    return;
  }
  res.writeHead(404, { "Connection": "close" });
  res.end();
});
srv.listen(port, "127.0.0.1");
const stop = () => srv.close(() => process.exit(0));
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
setInterval(() => {}, 60_000);
`,
  );
  chmodSync(ds4ServerPath, 0o755);

  // Fake ds4-agent executable
  const ds4AgentPath = join(ds4RuntimeDir, "ds4-agent");
  writeFileSync(ds4AgentPath, "#!/bin/sh\nexit 0\n");
  chmodSync(ds4AgentPath, 0o755);

  // Fake kapitsa executable
  const kapitsaBin = join(binDir, "kapitsa");
  writeFileSync(
    kapitsaBin,
    `#!${process.execPath}
import { createServer } from "node:http";
const args = process.argv.slice(2);
if (args[0] === "--version") {
  console.log("kapitsa 0.2.37 (mock)");
  process.exit(0);
}
if (args[0] === "serve") {
  const flag = (name, def) => {
    const i = args.indexOf(name);
    return i >= 0 && i + 1 < args.length ? args[i + 1] : def;
  };
  const port = Number(flag("--port", "${kapitsaPort}"));
  const host = flag("--host", "127.0.0.1");
  const modelDir = flag("--model", "");
  const modelId = flag("--model-id", "arete-27b-pi");
  const dflash = flag("--dflash", "");
  const ctxLen = Number(flag("--context", "262144"));
  console.error("[kapitsa] DFlash2: 1.626 GB allocated at load (planned 1.637 GB) from " + dflash);
  console.error("[kapitsa] images: Qwen3.5 ViT (27 blocks, width 1152, 16-pixel patches), 0.93 GB loaded on the first image");
  const srv = createServer((req, res) => {
    if (req.url === "/health") {
      res.writeHead(200, { "Content-Type": "application/json", "Connection": "close" });
      res.end('{"status":"ok"}');
      return;
    }
    if (req.url === "/v1/models") {
      res.writeHead(200, { "Content-Type": "application/json", "Connection": "close" });
      res.end(JSON.stringify({
        object: "list",
        data: [{ id: modelId, display_name: modelDir, owned_by: "nace", active: true, context_length: ctxLen, context_fit: ctxLen }],
      }));
      return;
    }
    res.writeHead(404, { "Connection": "close" });
    res.end();
  });
  srv.listen(port, host, () => {
    console.error("[kapitsa] engine ready: " + modelId + ", context " + ctxLen + ", 1 slots, KFlash speculative decoding (DFlash2 lattice, tree verify), KFlash (DFlash2), images on");
  });
  const stop = () => srv.close(() => process.exit(0));
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  setInterval(() => {}, 60_000);
}
`,
  );
  chmodSync(kapitsaBin, 0o755);

  return { dlScript, ds4ServerPath, ds4AgentPath, kapitsaBin };
}

function runWorker(scriptBody, env) {
  return new Promise((resolveRun, rejectRun) => {
    const scriptDir = makeTempDir("pi-kami-worker-");
    const scriptFile = join(scriptDir, "worker.mjs");
    writeFileSync(scriptFile, scriptBody);
    const child = spawn(process.execPath, [scriptFile], {
      cwd: ROOT,
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d.toString()));
    child.stderr.on("data", (d) => (stderr += d.toString()));
    child.on("error", rejectRun);
    child.on("close", (code) => {
      resolveRun({ code, stdout, stderr });
    });
  });
}

// ---------------------------------------------------------------------------
// Test 1: install-pi-extension-local.sh directory collision protection
// ---------------------------------------------------------------------------
async function testLocalInstallerCollision() {
  const home = makeTempDir("pi-kami-inst-");
  const checkout = makeTempDir("pi-kami-ds4src-");
  for (const f of ["download_model.sh", "Makefile", "ds4_server.c"]) {
    writeFileSync(join(checkout, f), "# stub\n");
  }
  const extDir = join(home, ".pi", "agent", "extensions", "pi-ds4");
  mkdirSync(extDir, { recursive: true });
  writeFileSync(join(extDir, "marker.txt"), "keep-me");
  const supportDir = join(home, ".pi", "ds4", "support");
  mkdirSync(supportDir, { recursive: true });

  const failRun = spawnSync("bash", [INSTALL_SH, checkout], {
    cwd: ROOT,
    env: { ...process.env, HOME: home },
    encoding: "utf8",
  });
  assert.notEqual(failRun.status, 0, "local installer must refuse to overwrite an existing real directory without --force");
  assert.ok(failRun.stderr.includes("not a symlink"), `expected collision error, got: ${failRun.stderr}`);
  assert.equal(lstatSync(extDir).isSymbolicLink(), false, "refused install must leave existing directory intact");
  assert.equal(readFileSync(join(extDir, "marker.txt"), "utf8"), "keep-me", "marker file must remain intact");

  const forceRun = spawnSync("bash", [INSTALL_SH, "--force", checkout], {
    cwd: ROOT,
    env: { ...process.env, HOME: home },
    encoding: "utf8",
  });
  assert.equal(forceRun.status, 0, `local installer --force failed: ${forceRun.stderr || forceRun.stdout}`);
  assert.equal(lstatSync(extDir).isSymbolicLink(), true, "--force must install extension symlink");
  assert.equal(readlinkSync(extDir), ROOT, "extension symlink must point at repo root");
  const backups = readdirSync(join(home, ".pi", "agent", "extensions")).filter((name) => name.startsWith("pi-ds4.backup."));
  assert.equal(backups.length, 1, "--force must create exactly one timestamped backup directory");
  assert.equal(readFileSync(join(home, ".pi", "agent", "extensions", backups[0], "marker.txt"), "utf8"), "keep-me");
  console.log("PASS [1/4]: install-pi-extension-local.sh collision protection");
}

// ---------------------------------------------------------------------------
// Test 2: Kapitsa port validation & PI_KAMI_KAPITSA_EXTERNAL=1
// ---------------------------------------------------------------------------
async function testKapitsaPortValidation() {
  let mockMode = "health-only"; // "health-only" | "wrong-model" | "valid-arete"
  const mockSrv = await startHttpMock((req, res) => {
    if (req.url === "/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end('{"status":"ok"}');
      return;
    }
    if (req.url === "/v1/models") {
      if (mockMode === "health-only") {
        res.writeHead(404);
        res.end();
        return;
      }
      if (mockMode === "wrong-model") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ object: "list", data: [{ id: "qwen3.5-4b:4bit", owned_by: "nace", active: true }] }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ object: "list", data: [{ id: "arete-27b-pi", owned_by: "nace", active: true }] }));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  cleanupCallbacks.push(() => mockSrv.close());

  const home = makeTempDir("pi-kami-kval-");
  seedMockKapitsaArtifacts(home);
  const binDir = join(home, "bin");
  createFakeToolchain(binDir, { ds4RuntimeDir: join(home, "rt"), kapitsaPort: mockSrv.port, ds4Port: await getFreePort() });
  const workerEnv = {
    HOME: home,
    PATH: `${binDir}:${process.env.PATH}`,
    PI_KAMI_KAPITSA_PORT: String(mockSrv.port),
    PI_KAMI_KAPITSA_UNPINNED: "1",
  };

  const invokeKapitsa = (extraEnv = {}, options = {}) =>
    runWorker(
      `
import assert from "node:assert/strict";
import { default as register } from ${JSON.stringify(INDEX_TS)};
const handlers = new Map();
const providers = new Map();
register({
  registerProvider(name, cfg) { providers.set(name, cfg); },
  registerCommand() {},
  on(ev, fn) { handlers.set(ev, [...(handlers.get(ev) ?? []), fn]); },
});
const ctx = {
  model: { provider: "kapitsa", id: "arete-27b-pi" },
  ui: { notify() {} },
};
let failed = null;
for (const h of handlers.get("before_agent_start") ?? []) {
  try { await h({}, ctx); } catch (e) { failed = e.message; }
}
const streamErrors = [];
if (${JSON.stringify(Boolean(options.checkStreamFailClosed))}) {
  const streamSimple = providers.get("kapitsa")?.streamSimple;
  assert.equal(typeof streamSimple, "function", "kapitsa provider must register streamSimple");
  for (let i = 0; i < 2; i++) {
    try {
      await streamSimple({ provider: "kapitsa", id: "arete-27b-pi", api: "openai-completions" }, { messages: [] });
      streamErrors.push(null);
    } catch (e) {
      streamErrors.push(e.message);
    }
  }
}
console.log(JSON.stringify({ failed, streamErrors }));
for (const h of handlers.get("session_shutdown") ?? []) {
  await h({ reason: "quit" }, ctx);
}
`,
      { ...workerEnv, ...extraEnv },
    );

  // 2a. Spoofed /health only -> rejected
  mockMode = "health-only";
  let r = await invokeKapitsa();
  assert.equal(r.code, 0, r.stderr);
  assert.ok(JSON.parse(r.stdout.trim()).failed, "must reject /health-only listener on Kapitsa port");

  // 2b. Unowned valid Arete endpoint without PI_KAMI_KAPITSA_EXTERNAL=1 -> rejected (both hook and streamSimple fail closed)
  mockMode = "valid-arete";
  r = await invokeKapitsa({}, { checkStreamFailClosed: true });
  assert.equal(r.code, 0, r.stderr);
  const parsed2b = JSON.parse(r.stdout.trim());
  assert.ok(parsed2b.failed?.includes("PI_KAMI_KAPITSA_EXTERNAL=1"), "must reject unowned server unless opted in");
  assert.equal(parsed2b.streamErrors.length, 2);
  assert.ok(
    parsed2b.streamErrors[0]?.includes("PI_KAMI_KAPITSA_EXTERNAL=1"),
    `streamSimple immediately after failed hook must fail closed, got: ${JSON.stringify(parsed2b.streamErrors)}`,
  );
  assert.ok(
    parsed2b.streamErrors[1]?.includes("PI_KAMI_KAPITSA_EXTERNAL=1"),
    `subsequent streamSimple without hook must also fail closed, got: ${JSON.stringify(parsed2b.streamErrors)}`,
  );

  // 2c. PI_KAMI_KAPITSA_EXTERNAL=1 with wrong model -> rejected
  mockMode = "wrong-model";
  r = await invokeKapitsa({ PI_KAMI_KAPITSA_EXTERNAL: "1" });
  assert.equal(r.code, 0, r.stderr);
  assert.ok(JSON.parse(r.stdout.trim()).failed, "must reject wrong model even with PI_KAMI_KAPITSA_EXTERNAL=1");

  // 2d. PI_KAMI_KAPITSA_EXTERNAL=1 with valid Arete endpoint -> succeeds, no server.json, server untouched on quit
  mockMode = "valid-arete";
  r = await invokeKapitsa({ PI_KAMI_KAPITSA_EXTERNAL: "1" });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout.trim()).failed, null, "external opt-in must succeed on valid Arete endpoint");
  assert.equal(existsSync(join(home, ".pi", "kami", "kapitsa", "server.json")), false, "external mode must not write owned server.json");
  const healthCheck = await fetch(`http://127.0.0.1:${mockSrv.port}/health`);
  assert.equal(healthCheck.status, 200, "external server must remain untouched after quit");

  // 2e. PI_KAMI_KAPITSA_EXTERNAL=1 with nothing listening -> rejected
  const deadPort = await getFreePort();
  r = await invokeKapitsa({ PI_KAMI_KAPITSA_PORT: String(deadPort), PI_KAMI_KAPITSA_EXTERNAL: "1" });
  assert.equal(r.code, 0, r.stderr);
  assert.ok(JSON.parse(r.stdout.trim()).failed, "PI_KAMI_KAPITSA_EXTERNAL=1 must fail when nothing is reachable");

  console.log("PASS [2/4]: Kapitsa port validation & PI_KAMI_KAPITSA_EXTERNAL=1");
}

// ---------------------------------------------------------------------------
// Test 3: Real ds4-watchdog.sh /ds4-agent -> chat -> quit respawn regression
// ---------------------------------------------------------------------------
async function testDs4AgentWatchdogRespawn() {
  const home = makeTempDir("pi-kami-wd-");
  const binDir = join(home, "bin");
  const runtimeDir = join(home, "runtime");
  const ds4Port = await getFreePort();
  const kapitsaPort = await getFreePort();
  const { dlScript, ds4AgentPath } = createFakeToolchain(binDir, {
    ds4RuntimeDir: runtimeDir,
    kapitsaPort,
    ds4Port,
  });

  const ds4Dir = join(home, ".pi", "ds4");
  const stateFile = join(ds4Dir, "server.json");

  cleanupCallbacks.push(() => {
    try {
      const s = JSON.parse(readFileSync(stateFile, "utf8"));
      if (isPidAlive(s.pid)) process.kill(s.pid, "SIGKILL");
    } catch {}
    const psOut = spawnSync("ps", ["axww", "-o", "pid=,args="], { encoding: "utf8" }).stdout ?? "";
    for (const line of psOut.split(/\r?\n/)) {
      if (line.includes(ds4Dir)) {
        const pid = Number(line.trim().split(/\s+/, 1)[0]);
        if (pid && isPidAlive(pid)) try { process.kill(pid, "SIGKILL"); } catch {}
      }
    }
  });

  const findWatchdogs = () => {
    const out = spawnSync("ps", ["axww", "-o", "pid=,args="], { encoding: "utf8" }).stdout ?? "";
    const pids = [];
    for (const line of out.split(/\r?\n/)) {
      const m = line.trim().match(/^(\d+)\s+(.*)$/);
      if (m && m[2].includes(`ds4-watchdog.sh ${ds4Dir}`)) pids.push(Number(m[1]));
    }
    return pids;
  };

  // Run one continuous pi-like worker holding the module across: chat -> /ds4-agent -> chat -> quit!
  const workerScript = `
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { default as register } from ${JSON.stringify(INDEX_TS)};

const handlers = new Map();
const commands = new Map();
register({
  registerProvider() {},
  registerCommand(name, def) { commands.set(name, def); },
  on(ev, fn) { handlers.set(ev, [...(handlers.get(ev) ?? []), fn]); },
});

const ds4Dir = ${JSON.stringify(ds4Dir)};
const stateFile = ${JSON.stringify(stateFile)};
const findWatchdogs = () => {
  const out = spawnSync("ps", ["axww", "-o", "pid=,args="], { encoding: "utf8" }).stdout ?? "";
  const pids = [];
  for (const line of out.split(/\\r?\\n/)) {
    const m = line.trim().match(/^(\\d+)\\s+(.*)$/);
    if (m && m[2].includes("ds4-watchdog.sh " + ds4Dir)) pids.push(Number(m[1]));
  }
  return pids;
};
const notes = [];
const ctx = {
  hasUI: true,
  waitForIdle: async () => {},
  model: { provider: "ds4", id: "deepseek-v4-flash" },
  ui: {
    notify(msg, level) {
      notes.push({ level, msg });
    },
    custom: async (factory) => {
      let res;
      factory({ terminal: { rows: 24 }, start() {}, stop() {}, requestRender() {} }, {}, {}, (v) => { res = v; });
      return res;
    },
  },
};
const triggerChat = async () => {
  for (const h of handlers.get("before_provider_request") ?? []) {
    await h({ payload: { model: "deepseek-v4-flash", messages: [{ role: "user", content: "hi" }] } }, ctx);
  }
};

// Phase 1: Initial chat starts ds4-server + watchdog
await triggerChat();
const state1 = JSON.parse(readFileSync(stateFile, "utf8"));
const wd1 = findWatchdogs();
assert.equal(wd1.length, 1, "expected 1 running ds4-watchdog after first chat, got " + wd1.length);

// Phase 2: /ds4-agent stops server, drops lease, watchdog exits on its own
await commands.get("ds4-agent").handler("", ctx);
assert.equal(existsSync(stateFile), false, "server.json must be cleared for /ds4-agent; notes=" + JSON.stringify(notes));
const deadline = Date.now() + 15000;
while (Date.now() < deadline && findWatchdogs().length > 0) {
  await new Promise((r) => setTimeout(r, 250));
}
assert.equal(findWatchdogs().length, 0, "first watchdog should exit after /ds4-agent removed the lease");

// Phase 3: Returning to chat restarts ds4-server AND must respawn a NEW watchdog!
await triggerChat();
const state2 = JSON.parse(readFileSync(stateFile, "utf8"));
assert.notEqual(state2.pid, state1.pid, "new ds4-server PID must be spawned");
const wd2 = findWatchdogs();
assert.equal(wd2.length, 1, "a new ds4-watchdog must respawn after returning from /ds4-agent");
assert.notEqual(wd2[0], wd1[0], "respawned watchdog PID must differ from exited watchdog");

// Phase 4: /quit drops lease and respawned watchdog stops ds4-server
for (const h of handlers.get("session_shutdown") ?? []) {
  await h({ reason: "quit" }, ctx);
}
console.log(JSON.stringify({ serverPid1: state1.pid, serverPid2: state2.pid, wd1: wd1[0], wd2: wd2[0] }));
`;

  const res = await runWorker(workerScript, {
    HOME: home,
    PATH: `${binDir}:${process.env.PATH}`,
    DS4_PORT: String(ds4Port),
    PI_KAMI_KAPITSA_PORT: String(kapitsaPort),
    DS4_RUNTIME_DIR: runtimeDir,
    DS4_DOWNLOAD_SCRIPT: dlScript,
    DS4_AGENT_BINARY: ds4AgentPath,
  });
  assert.equal(res.code, 0, `watchdog worker failed: ${res.stderr || res.stdout}`);
  const info = JSON.parse(res.stdout.trim().split(/\r?\n/).at(-1));

  // Wait for respawned ds4-watchdog to detect zero leases & zero TCP clients and kill state2.pid
  await waitFor(() => !isPidAlive(info.serverPid2), 15_000, 250);
  await waitFor(() => findWatchdogs().length === 0, 10_000, 250);
  assert.equal(existsSync(stateFile), false, "watchdog must remove server.json on clean stop");

  console.log(`PASS [3/4]: real ds4-watchdog.sh /ds4-agent -> chat -> quit respawn (wd ${info.wd1} -> ${info.wd2}, server ${info.serverPid2} stopped)`);
}

// ---------------------------------------------------------------------------
// Test 4: Two-way Kapitsa <-> DeepSeek switching & multi-session refusal
// ---------------------------------------------------------------------------
async function testTwoWaySwitching() {
  const home = makeTempDir("pi-kami-twoway-");
  seedMockKapitsaArtifacts(home);
  const binDir = join(home, "bin");
  const runtimeDir = join(home, "runtime");
  const ds4Port = await getFreePort();
  const kapitsaPort = await getFreePort();
  const { dlScript, ds4AgentPath } = createFakeToolchain(binDir, {
    ds4RuntimeDir: runtimeDir,
    kapitsaPort,
    ds4Port,
  });

  const ds4Dir = join(home, ".pi", "ds4");
  const kapitsaDir = join(home, ".pi", "kami", "kapitsa");
  cleanupCallbacks.push(() => {
    for (const sf of [join(ds4Dir, "server.json"), join(kapitsaDir, "server.json")]) {
      try {
        const s = JSON.parse(readFileSync(sf, "utf8"));
        if (isPidAlive(s.pid)) process.kill(s.pid, "SIGKILL");
      } catch {}
    }
    const psOut = spawnSync("ps", ["axww", "-o", "pid=,args="], { encoding: "utf8" }).stdout ?? "";
    for (const line of psOut.split(/\r?\n/)) {
      if (line.includes(ds4Dir) || line.includes(runtimeDir)) {
        const pid = Number(line.trim().split(/\s+/, 1)[0]);
        if (pid && isPidAlive(pid)) try { process.kill(pid, "SIGKILL"); } catch {}
      }
    }
  });

  const workerScript = `
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { default as register } from ${JSON.stringify(INDEX_TS)};

const isAlive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e?.code === "EPERM"; } };
const lstartOf = (pid) => spawnSync("ps", ["-p", String(pid), "-o", "lstart="], { encoding: "utf8", env: { ...process.env, LC_ALL: "C" } }).stdout.trim();

const handlers = new Map();
register({
  registerProvider() {},
  registerCommand() {},
  on(ev, fn) { handlers.set(ev, [...(handlers.get(ev) ?? []), fn]); },
});

const ds4StateFile = ${JSON.stringify(join(ds4Dir, "server.json"))};
const ds4ClientsDir = ${JSON.stringify(join(ds4Dir, "clients"))};
const kapStateFile = ${JSON.stringify(join(kapitsaDir, "server.json"))};
const kapClientsDir = ${JSON.stringify(join(kapitsaDir, "clients"))};

const runArete = async () => {
  const ctx = { model: { provider: "kapitsa", id: "arete-27b-pi" }, ui: { notify() {} } };
  for (const h of handlers.get("before_agent_start") ?? []) await h({}, ctx);
};
const runDs4 = async () => {
  const ctx = { model: { provider: "ds4", id: "deepseek-v4-flash" }, ui: { notify() {} } };
  for (const h of handlers.get("before_provider_request") ?? []) {
    await h({ payload: { model: "deepseek-v4-flash", messages: [{ role: "user", content: "hi" }] } }, ctx);
  }
};

// 1. Start Arete -> switch to ds4 (idle Arete must be stopped)
await runArete();
const k1 = JSON.parse(readFileSync(kapStateFile, "utf8")).pid;
assert.ok(isAlive(k1));
await runDs4();
assert.equal(existsSync(kapStateFile), false, "switching Arete -> ds4 must stop idle Kapitsa");
assert.equal(isAlive(k1), false, "stopped Kapitsa PID must exit");
const d1 = JSON.parse(readFileSync(ds4StateFile, "utf8")).pid;
assert.ok(isAlive(d1));

// 2. Switch ds4 -> Arete (idle ds4-server must be stopped)
await runArete();
assert.equal(existsSync(ds4StateFile), false, "switching ds4 -> Arete must stop idle ds4-server");
assert.equal(isAlive(d1), false, "stopped ds4-server PID must exit");
const k2 = JSON.parse(readFileSync(kapStateFile, "utf8")).pid;
assert.ok(isAlive(k2));

// 3. Another pi process holds a Kapitsa lease -> ds4 must REFUSE and leave Kapitsa alive
const helper = spawn("sleep", ["60"], { stdio: "ignore" });
try {
  mkdirSync(kapClientsDir, { recursive: true });
  writeFileSync(join(kapClientsDir, helper.pid + ".json"), JSON.stringify({
    pid: helper.pid,
    processStart: lstartOf(helper.pid),
    updatedAt: Date.now(),
  }));
  await assert.rejects(() => runDs4(), /another pi session/i);
  assert.ok(isAlive(k2), "refused switch must leave shared Kapitsa running");
} finally {
  try { helper.kill("SIGKILL"); } catch {}
  await new Promise((r) => helper.once("close", r));
}

// 4. Switch to ds4 cleanly, then add another pi ds4 lease -> Arete must REFUSE and leave ds4 running
await runDs4();
const d2 = JSON.parse(readFileSync(ds4StateFile, "utf8")).pid;
const helper2 = spawn("sleep", ["60"], { stdio: "ignore" });
try {
  mkdirSync(ds4ClientsDir, { recursive: true });
  writeFileSync(join(ds4ClientsDir, helper2.pid + ".json"), JSON.stringify({
    managedBy: "pi-sd4-provider",
    usesDs4: true,
    pid: helper2.pid,
    processStart: lstartOf(helper2.pid),
    cwd: process.cwd(),
    startedAt: Date.now(),
    updatedAt: Date.now(),
    updatedAtIso: new Date().toISOString(),
  }));
  await assert.rejects(() => runArete(), /another pi session/i);
  assert.ok(isAlive(d2), "refused switch must leave shared ds4-server running");
} finally {
  try { helper2.kill("SIGKILL"); } catch {}
  await new Promise((r) => helper2.once("close", r));
}

// Clean quit
for (const h of handlers.get("session_shutdown") ?? []) {
  await h({ reason: "quit" }, { ui: { notify() {} } });
}
console.log(JSON.stringify({ k1, d1, k2, d2 }));
`;

  const res = await runWorker(workerScript, {
    HOME: home,
    PATH: `${binDir}:${process.env.PATH}`,
    DS4_PORT: String(ds4Port),
    PI_KAMI_KAPITSA_PORT: String(kapitsaPort),
    PI_KAMI_KAPITSA_UNPINNED: "1",
    DS4_RUNTIME_DIR: runtimeDir,
    DS4_DOWNLOAD_SCRIPT: dlScript,
    DS4_AGENT_BINARY: ds4AgentPath,
  });
  assert.equal(res.code, 0, `two-way worker failed: ${res.stderr || res.stdout}`);
  const info = JSON.parse(res.stdout.trim());
  await waitFor(() => !isPidAlive(info.d2), 15_000, 250);

  // 5. External unowned ds4-server must block Kapitsa startup and stay alive
  const extHome = makeTempDir("pi-kami-extds4-");
  seedMockKapitsaArtifacts(extHome);
  const extBin = join(extHome, "bin");
  const extPort = await getFreePort();
  const extRt = join(extHome, "rt");
  const { dlScript: extDl } = createFakeToolchain(extBin, {
    ds4RuntimeDir: extRt,
    kapitsaPort: await getFreePort(),
    ds4Port: extPort,
  });
  const extDs4 = spawn(join(extRt, "ds4-server"), [], { stdio: "ignore" });
  cleanupCallbacks.push(() => {
    try { extDs4.kill("SIGKILL"); } catch {}
  });
  await waitFor(async () => {
    try {
      const r = await fetch(`http://127.0.0.1:${extPort}/v1/models`);
      return r.ok;
    } catch {
      return false;
    }
  }, 5_000, 100);

  const extRes = await runWorker(
    `
import assert from "node:assert/strict";
import { default as register } from ${JSON.stringify(INDEX_TS)};
const handlers = new Map();
register({
  registerProvider() {},
  registerCommand() {},
  on(ev, fn) { handlers.set(ev, [...(handlers.get(ev) ?? []), fn]); },
});
const ctx = { model: { provider: "kapitsa", id: "arete-27b-pi" }, ui: { notify() {} } };
await assert.rejects(async () => {
  for (const h of handlers.get("before_agent_start") ?? []) await h({}, ctx);
}, /external ds4-server/i);
`,
    {
      HOME: extHome,
      PATH: `${extBin}:${process.env.PATH}`,
      DS4_PORT: String(extPort),
      PI_KAMI_KAPITSA_UNPINNED: "1",
      DS4_RUNTIME_DIR: extRt,
      DS4_DOWNLOAD_SCRIPT: extDl,
    },
  );
  assert.equal(extRes.code, 0, `external ds4 refusal worker failed: ${extRes.stderr || extRes.stdout}`);
  assert.ok(isPidAlive(extDs4.pid), "external ds4-server must remain alive after Kapitsa refusal");

  console.log(`PASS [4/4]: two-way Kapitsa <-> ds4 switching & multi-session/external refusal`);
}

try {
  await testLocalInstallerCollision();
  await testKapitsaPortValidation();
  await testDs4AgentWatchdogRespawn();
  await testTwoWaySwitching();
  console.log("All lifecycle checks passed.");
} finally {
  await cleanupAll();
}
