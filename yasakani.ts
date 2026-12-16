import { constants } from "node:fs";
import { access, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";

export const YASAKANI_ID = "qwen4-35b-a3b-yskn";
const DRAFT = "q4_dflash2_r12_q8.yskn";

type Status = (message: string | undefined) => void;
type Download = (file: {
	url: string;
	dest: string;
	size: number;
	sha256: string;
	label: string;
	cwd: string;
	onStatus?: Status;
}) => Promise<void>;

export async function ensureYasakaniModels(root: string, download: Download, onStatus?: Status) {
	const custom = process.env.PI_KAMI_YASAKANI_MODEL_DIR?.trim() || process.env.YASAKANI_MODEL_DIR?.trim();
	// Without a yasakani.json override, the engine serves the directory basename as its API model ID.
	const modelDir = custom ? resolve(custom) : join(root, YASAKANI_ID);
	const draft = process.env.PI_KAMI_YASAKANI_DFLASH2?.trim();
	const draftPath = draft ? resolve(draft) : join(root, DRAFT);
	if (custom) await access(modelDir, constants.R_OK);
	if (draft) await access(draftPath, constants.R_OK);
	const manifest = await readFile(new URL("./yasakani-files.txt", import.meta.url), "utf8");
	for (const row of manifest.trim().split(/\r?\n/)) {
		const [name, bytes, sha256, repo, rev] = row.split(" ");
		if (name === DRAFT ? draft : custom) continue;
		const cwd = name === DRAFT ? root : modelDir;
		await download({
			url: `https://huggingface.co/${repo}/resolve/${rev}/${name}`,
			dest: join(cwd, name), size: Number(bytes), sha256,
			label: `Max-Astra ${name}`, cwd, onStatus,
		});
	}
	return { modelDir, draftPath };
}
