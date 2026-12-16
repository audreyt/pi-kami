import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { access, mkdtemp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const scriptPath = join(root, "download_assets.sh");
await access(scriptPath, constants.X_OK);
const source = await readFile(scriptPath, "utf8");
const nativeManifest = await readFile(join(root, "yasakani-files.txt"), "utf8");

const refusalBuf = Buffer.from("refusal-steer-payload\n");
const castBuf = Buffer.from("cast-steer-payload\n");
const erasureBuf = Buffer.from("erasure-steer-payload\n");
const maskBuf = Buffer.from("[1,2,3]\n");
const ds4ModelBuf = Buffer.from("mock-ds4-gguf-payload\n");
const ds4VisionBuf = Buffer.from("mock-ds4-mmproj-payload\n");
const ds4DraftCfgBuf = Buffer.from("{\"draft\":true}\n");
const ds4DraftWtBuf = Buffer.from("mock-dflash2-weights\n");

const sha = (buf) => createHash("sha256").update(buf).digest("hex");

const patchedScript = source
	.replace(/^BASE_BYTES=\d+$/m, `BASE_BYTES=${refusalBuf.length}`)
	.replace(/^BASE_SHA256="[^"]+"$/m, `BASE_SHA256="${sha(refusalBuf)}"`)
	.replace(/^CAST_BYTES=\d+$/m, `CAST_BYTES=${castBuf.length}`)
	.replace(/^CAST_SHA256="[^"]+"$/m, `CAST_SHA256="${sha(castBuf)}"`)
	.replace(/^ERASURE_BYTES=\d+$/m, `ERASURE_BYTES=${erasureBuf.length}`)
	.replace(/^ERASURE_SHA256="[^"]+"$/m, `ERASURE_SHA256="${sha(erasureBuf)}"`)
	.replace(/^MASK_BYTES=\d+$/m, `MASK_BYTES=${maskBuf.length}`)
	.replace(/^MASK_SHA256="[^"]+"$/m, `MASK_SHA256="${sha(maskBuf)}"`)
	.replace(/^DS4_MODEL_BYTES=\d+$/m, `DS4_MODEL_BYTES=${ds4ModelBuf.length}`)
	.replace(/^DS4_MODEL_REV=.*$/m, `DS4_MODEL_REV="mockrev1"`)
	.replace(/^DS4_MODEL_SHA256=.*$/m, `DS4_MODEL_SHA256="${sha(ds4ModelBuf)}"`)
	.replace(/^DS4_VISION_BYTES=\d+$/m, `DS4_VISION_BYTES=${ds4VisionBuf.length}`)
	.replace(/^DS4_VISION_SHA256="[^"]+"$/m, `DS4_VISION_SHA256="${sha(ds4VisionBuf)}"`)
	.replace(/^DS4_DRAFT_CFG_BYTES=\d+$/m, `DS4_DRAFT_CFG_BYTES=${ds4DraftCfgBuf.length}`)
	.replace(/^DS4_DRAFT_CFG_SHA256="[^"]+"$/m, `DS4_DRAFT_CFG_SHA256="${sha(ds4DraftCfgBuf)}"`)
	.replace(/^DS4_DRAFT_WT_BYTES=\d+$/m, `DS4_DRAFT_WT_BYTES=${ds4DraftWtBuf.length}`)
	.replace(/^DS4_DRAFT_WT_SHA256="[^"]+"$/m, `DS4_DRAFT_WT_SHA256="${sha(ds4DraftWtBuf)}"`);

async function makeFixture(corruptCast = false) {
	const cwd = await mkdtemp(join(tmpdir(), "pi-kami-assets-"));
	await mkdir(join(cwd, "bin"));
	await mkdir(join(cwd, "dest"));
	await writeFile(join(cwd, "download_assets.sh"), patchedScript, { mode: 0o755 });
	await writeFile(join(cwd, "yasakani-files.txt"), nativeManifest.replace(
		/^(\S+) \d+ [0-9a-f]{64} /gm,
		(_, name) => `${name} ${name.length} ${sha(name)} `,
	));
	await writeFile(join(cwd, "refusal.bin"), refusalBuf);
	await writeFile(join(cwd, "cast.bin"), corruptCast ? Buffer.from("CORRUPT-CAST-PAYLOAD!") : castBuf);
	await writeFile(join(cwd, "erasure.bin"), erasureBuf);
	await writeFile(join(cwd, "mask.bin"), maskBuf);
	await writeFile(join(cwd, "ds4-model.bin"), ds4ModelBuf);
	await writeFile(join(cwd, "ds4-vision.bin"), ds4VisionBuf);
	await writeFile(join(cwd, "ds4-draft-cfg.bin"), ds4DraftCfgBuf);
	await writeFile(join(cwd, "ds4-draft-wt.bin"), ds4DraftWtBuf);
	await writeFile(
		join(cwd, "bin", "curl"),
		`#!/bin/sh
set -eu
dest=""
url=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    -o) dest="$2"; shift 2 ;;
    https://*) url="$1"; shift ;;
    *) shift ;;
  esac
done
printf '%s\\n' "$url" >> "$CURL_CALLS"
case "$url" in
  *dongfangshuo-qwen4-abliterated.steer.safetensors) cp "$REFUSAL_PAYLOAD" "$dest" ;;
  *arete-cast-only-L16_39.steer.safetensors) cp "$CAST_PAYLOAD" "$dest" ;;
  *arete-erasure-L16_39-k4.steer.safetensors) cp "$ERASURE_PAYLOAD" "$dest" ;;
  *mask_zh-TW_t1.json) cp "$MASK_PAYLOAD" "$dest" ;;
  *Qwen4-Max-Astra-DS4-Q4K-Q8-PLE4.gguf) cp "$DS4_MODEL_PAYLOAD" "$dest" ;;
  *mmproj-BF16.gguf) cp "$DS4_VISION_PAYLOAD" "$dest" ;;
  *Qwen4-35B-A3B-DFlash2-r12/*/config.json) cp "$DS4_DRAFT_CFG_PAYLOAD" "$dest" ;;
  *Qwen4-35B-A3B-DFlash2-r12/*/model.safetensors) cp "$DS4_DRAFT_WT_PAYLOAD" "$dest" ;;
  *audreyt/Qwen4-Max-Astra/*/astra-v2.yskn|*yasakani-dev/Qwen4-35B-A3B-YASAKANI/*|*audreyt/Qwen4-35B-A3B-DFlash2-r12/*/q4_dflash2_r12_q8.yskn)
    printf '%s' "\${url##*/}" > "$dest" ;;
  *) echo "unexpected URL: $url" >&2; exit 22 ;;
esac
`,
		{ mode: 0o755 },
	);
	return cwd;
}

async function runScript(cwd, extraArgs = [], targetArg = join(cwd, "dest"), backend = "auto") {
	const cleanEnv = { ...process.env };
	for (const key of Object.keys(cleanEnv)) {
		if (/^(?:PI_KAMI_|DS4_)/.test(key)) delete cleanEnv[key];
	}
	const child = Bun.spawn(["./download_assets.sh", ...extraArgs, targetArg], {
		cwd,
		env: {
			...cleanEnv,
			PI_KAMI_BACKEND: backend,
			PATH: `${join(cwd, "bin")}:${cleanEnv.PATH ?? ""}`,
			CURL_CALLS: join(cwd, "calls"),
			REFUSAL_PAYLOAD: join(cwd, "refusal.bin"),
			CAST_PAYLOAD: join(cwd, "cast.bin"),
			ERASURE_PAYLOAD: join(cwd, "erasure.bin"),
			MASK_PAYLOAD: join(cwd, "mask.bin"),
			DS4_MODEL_PAYLOAD: join(cwd, "ds4-model.bin"),
			DS4_VISION_PAYLOAD: join(cwd, "ds4-vision.bin"),
			DS4_DRAFT_CFG_PAYLOAD: join(cwd, "ds4-draft-cfg.bin"),
			DS4_DRAFT_WT_PAYLOAD: join(cwd, "ds4-draft-wt.bin"),
		},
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

const valid = await makeFixture(false);
const invalid = await makeFixture(true);
const stale = await makeFixture(false);

try {
	// 1. Fresh installs need only Dongfangshuo. CAST and the mask are opt-in.
	let res = await runScript(valid);
	assert.equal(res.status, 0, res.stderr);
	assert.deepEqual(await readFile(join(valid, "dest", "dongfangshuo-qwen4-abliterated.steer.safetensors")), refusalBuf);
	await assert.rejects(stat(join(valid, "dest", "arete-cast-only-L16_39.steer.safetensors")), { code: "ENOENT" });
	await assert.rejects(stat(join(valid, "dest", "mask_zh-TW_t1.json")));
	assert.equal((await readFile(join(valid, "calls"), "utf8")).trim().split("\n").length, 1);

	res = await runScript(valid, ["--with-cast"]);
	assert.equal(res.status, 0, res.stderr);
	assert.deepEqual(await readFile(join(valid, "dest", "arete-cast-only-L16_39.steer.safetensors")), castBuf);
	assert.equal(
		(await readFile(join(valid, "dest", "arete-cast-only-L16_39.steer.safetensors.sha256"), "utf8")).trim(),
		sha(castBuf),
	);
	const firstCalls = (await readFile(join(valid, "calls"), "utf8")).trim().split("\n");
	assert.equal(firstCalls.length, 2);

	// 2. Second run triggers zero curl calls (cached reuse)
	res = await runScript(valid, ["--with-cast"]);
	assert.equal(res.status, 0, res.stderr);
	const secondCalls = (await readFile(join(valid, "calls"), "utf8")).trim().split("\n");
	assert.equal(secondCalls.length, 2, "cached run must not invoke curl again");

	// 3. --with-erasure fetches only the additional erasure pack
	res = await runScript(valid, ["--with-erasure"]);
	assert.equal(res.status, 0, res.stderr);
	assert.deepEqual(await readFile(join(valid, "dest", "arete-erasure-L16_39-k4.steer.safetensors")), erasureBuf);
	const thirdCalls = (await readFile(join(valid, "calls"), "utf8")).trim().split("\n");
	assert.equal(thirdCalls.length, 3);

	// 4. --with-mask fetches the optional zh-TW logit mask
	res = await runScript(valid, ["--with-mask"]);
	assert.equal(res.status, 0, res.stderr);
	assert.deepEqual(await readFile(join(valid, "dest", "mask_zh-TW_t1.json")), maskBuf);
	const fourthCalls = (await readFile(join(valid, "calls"), "utf8")).trim().split("\n");
	assert.equal(fourthCalls.length, 4);

	// 5. Corrupt download fails closed and preserves existing good file
	await writeFile(join(invalid, "dest", "arete-cast-only-L16_39.steer.safetensors"), "prior-good");
	res = await runScript(invalid, ["--with-cast"]);
	assert.notEqual(res.status, 0, "corrupt payload must fail SHA-256/size verification");
	assert.equal(
		await readFile(join(invalid, "dest", "arete-cast-only-L16_39.steer.safetensors"), "utf8"),
		"prior-good",
		"failed download must not clobber previous file",
	);

	// 6. Corrupt cached file on disk triggers clean re-download
	await writeFile(join(stale, "dest", "arete-cast-only-L16_39.steer.safetensors"), "corrupt!");
	res = await runScript(stale, ["--with-cast"]);
	assert.equal(res.status, 0, res.stderr);
	assert.deepEqual(await readFile(join(stale, "dest", "arete-cast-only-L16_39.steer.safetensors")), castBuf);

	await writeFile(join(stale, "dest", "mask_zh-TW_t1.json"), "corrupt!");
	res = await runScript(stale, ["--with-mask"]);
	assert.equal(res.status, 0, res.stderr);
	assert.deepEqual(await readFile(join(stale, "dest", "mask_zh-TW_t1.json")), maskBuf);

	// 7. --with-ds4-model fetches GGUF + mmproj + R12 DFlash2 into sibling models/
	res = await runScript(valid, ["--with-ds4-model"], join(valid, "ds4-dest", "assets"));
	assert.equal(res.status, 0, res.stderr);
	assert.deepEqual(
		await readFile(join(valid, "ds4-dest", "models", "Qwen4-Max-Astra-DS4-Q4K-Q8-PLE4.gguf")),
		ds4ModelBuf,
	);
	assert.deepEqual(await readFile(join(valid, "ds4-dest", "models", "mmproj-BF16.gguf")), ds4VisionBuf);
	assert.deepEqual(
		await readFile(join(valid, "ds4-dest", "models", "Qwen4-35B-A3B-DFlash2-r12", "config.json")),
		ds4DraftCfgBuf,
	);
	assert.deepEqual(
		await readFile(join(valid, "ds4-dest", "models", "Qwen4-35B-A3B-DFlash2-r12", "model.safetensors")),
		ds4DraftWtBuf,
	);

	// 8. --with-ds4-model strips trailing slashes on .../assets/ when resolving sibling models/
	res = await runScript(valid, ["--with-ds4-model"], `${join(valid, "ds4-slash", "assets")}/`);
	assert.equal(res.status, 0, res.stderr);
	assert.deepEqual(
		await readFile(join(valid, "ds4-slash", "models", "Qwen4-Max-Astra-DS4-Q4K-Q8-PLE4.gguf")),
		ds4ModelBuf,
	);
	await assert.rejects(stat(join(valid, "ds4-slash", "assets", "models")));

	const nativeDir = join(valid, "native");
	res = await runScript(valid, ["--with-model"], join(nativeDir, "assets"), "yasakani");
	assert.equal(res.status, 0, res.stderr);
	const native = join(nativeDir, "models", "qwen4-35b-a3b-yskn");
	for (const file of ["astra-v2.yskn", "qwen4.ple8", "qwen4_vision_q8.yskn", "tiktoken.model", "config.json", "tokenizer_config.json"]) {
		assert.equal(await readFile(join(native, file), "utf8"), file);
	}
	assert.equal(await readFile(join(nativeDir, "models", "q4_dflash2_r12_q8.yskn"), "utf8"), "q4_dflash2_r12_q8.yskn");
	await assert.rejects(stat(join(nativeDir, "models", "Qwen4-Max-Astra-DS4-Q4K-Q8-PLE4.gguf")));

	console.log(
		"Downloader verified (Max-Astra YQK4 + GGUF + R12): SHA-256, cached reuse, --with-cast, --with-erasure, --with-mask, native and shared assets paths, fail-closed corruption handling",
	);
} finally {
	await Promise.all([valid, invalid, stale].map((dir) => rm(dir, { recursive: true, force: true })));
}
