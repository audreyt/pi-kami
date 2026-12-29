// not Bend: arbitrary-precision BigInt rational arithmetic for >2^48 byte*ms products and node:fs stat polling; progress display mode, remaining-hint disambiguation and ETA ceiling step decisions live in progress/kernel.bend.
import { stat } from "node:fs/promises";
import ProgressKernel from "./progress/kernel.mjs";

export function formatBytes(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KiB`;
	if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MiB`;
	return `${(bytes / 1024 ** 3).toFixed(2)} GiB`;
}

type Sample = { readonly at: number; readonly bytes: number };

function floorRatio(num: number, den: number, scale: number): number {
	if (Number.isSafeInteger(num) && Number.isSafeInteger(den)) {
		return Number((BigInt(num) * BigInt(scale)) / BigInt(den));
	}
	return Math.floor((num * scale) / den);
}

function ceilEtaSeconds(remaining: number, elapsedMs: number, deltaBytes: number): number {
	if (Number.isSafeInteger(remaining) && Number.isSafeInteger(elapsedMs) && Number.isSafeInteger(deltaBytes)) {
		const num = BigInt(remaining) * BigInt(elapsedMs);
		const den = BigInt(deltaBytes) * 1000n;
		const quot = num / den;
		const step = ProgressKernel.eta_ceil_step(num % den > 0n);
		return Number(quot + (step.$ === "CsPlusOne" ? 1n : 0n));
	}
	const exact = (remaining * elapsedMs) / (deltaBytes * 1000);
	const quot = Math.floor(exact);
	const step = ProgressKernel.eta_ceil_step(exact > quot);
	return quot + (step.$ === "CsPlusOne" ? 1 : 0);
}

function formatRate(deltaBytes: number, elapsedMs: number): string {
	const rate =
		Number.isSafeInteger(deltaBytes) && Number.isSafeInteger(elapsedMs)
			? Number(BigInt(deltaBytes) * 1000n) / elapsedMs
			: (deltaBytes * 1000) / elapsedMs;
	return `${formatBytes(rate < 1024 ? Math.round(rate) : rate)}/s`;
}

export function downloadProgress(size: number, first: Sample, now: Sample): string {
	const sizePos = Number.isFinite(size) && size > 0;
	const safeNow = Number.isFinite(now.bytes) && now.bytes > 0 ? now.bytes : 0;
	const done = sizePos && safeNow >= size;
	const elapsedMs = now.at - first.at;
	const deltaBytes = now.bytes - first.bytes;
	const mode = ProgressKernel.progress_mode(sizePos, done, elapsedMs >= 1000, deltaBytes > 0);
	if (mode.$ === "PmUnknownSize") return formatBytes(safeNow);

	const clamped = done ? size : safeNow;
	const filled = floorRatio(clamped, size, 16);
	const percent = floorRatio(clamped, size, 100);
	const bar = `[${"█".repeat(filled)}${"░".repeat(16 - filled)}] ${percent}%`;
	const nowLabel = formatBytes(safeNow);
	const sizeLabel = formatBytes(size);
	const hint = ProgressKernel.show_remaining_hint(done, nowLabel === sizeLabel)
		? ` (${formatBytes(size - safeNow)} remaining)`
		: "";
	const progress = `${bar} ${nowLabel} / ${sizeLabel}${hint}`;
	if (mode.$ !== "PmActiveWithEta") return progress;

	const left = ceilEtaSeconds(size - safeNow, elapsedMs, deltaBytes);
	return `${progress}, ${formatRate(deltaBytes, elapsedMs)}, ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")} left`;
}

export function watchDownload({ part, size, label, onStatus }: {
	readonly part: string;
	readonly size: number;
	readonly label: string;
	readonly onStatus: (message: string) => void;
}): () => void {
	// Count only this transfer's partial file, including bytes resumed by curl -C -.
	const samples: Sample[] = [];
	let stopped = false;
	const report = async () => {
		const info = await stat(part).catch(() => undefined);
		if (stopped) return;
		const now = { at: Date.now(), bytes: info?.size ?? 0 };
		if (samples.length && now.bytes < samples[samples.length - 1].bytes) samples.length = 0;
		samples.push(now);
		while (now.at - samples[0].at > 30_000) samples.shift();
		onStatus(`downloading ${label}: ${downloadProgress(size, samples[0], now)}`);
	};
	void report();
	const timer = setInterval(report, 1000);
	timer.unref();
	return () => {
		stopped = true;
		clearInterval(timer);
	};
}
