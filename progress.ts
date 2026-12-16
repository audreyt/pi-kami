import { stat } from "node:fs/promises";

export function formatBytes(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KiB`;
	if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MiB`;
	return `${(bytes / 1024 ** 3).toFixed(2)} GiB`;
}

type Sample = { readonly at: number; readonly bytes: number };

export function downloadProgress(size: number, first: Sample, now: Sample): string {
	const fraction = Math.min(1, now.bytes / size);
	const filled = Math.floor(fraction * 16);
	const bar = `[${"█".repeat(filled)}${"░".repeat(16 - filled)}] ${Math.floor(fraction * 100)}%`;
	const progress = `${bar} ${formatBytes(now.bytes)} / ${formatBytes(size)}`;
	const elapsed = (now.at - first.at) / 1000;
	if (elapsed < 1 || now.bytes <= first.bytes || now.bytes >= size) return progress;
	const rate = (now.bytes - first.bytes) / elapsed;
	const left = Math.ceil((size - now.bytes) / rate);
	return `${progress}, ${formatBytes(rate)}/s, ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")} left`;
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
