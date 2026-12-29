// not Bend: TypeScript signature for the module emitted by Bend.
export type ProgressMode = { $: "PmUnknownSize" | "PmComplete" | "PmActiveNoEta" | "PmActiveWithEta" };
export type CeilStep = { $: "CsExact" | "CsPlusOne" };

declare const progressKernel: {
	progress_mode(size_pos: boolean, done: boolean, elapsed_ge_1s: boolean, gained_bytes: boolean): ProgressMode;
	show_remaining_hint(done: boolean, labels_equal: boolean): boolean;
	eta_ceil_step(rem_pos: boolean): CeilStep;
};

export default progressKernel;
