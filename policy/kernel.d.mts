// not Bend: TypeScript declaration for the module emitted by Bend from policy/kernel.bend.
export type Backend = { $: "BkDs4" | "BkSplash" | "BkYasakani" | "BkBasalt" };
export type TriFlag = { $: "TfUnset" | "TfOff" | "TfOn" };
export type SeedKind = {
	$: "SkMissing" | "SkInvalid" | "SkNonPositive" | "SkOptOutNum" | "SkOptOutStr" | "SkPosSafeNum" | "SkPosSafeStr";
};
export type SeedAction = { $: "SaLeave" | "SaSetDefault" | "SaNormalize" };
export type TimeoutKind = { $: "TkEmpty" | "TkPosSafeInt" | "TkInvalid" };
export type TimeoutAction = { $: "TaDefault" | "TaUseParsed" };
export type ListenerProbe = { $: "LpUnknown" | "LpEmpty" | "LpOwned" | "LpForeign" };
export type LeaseProbe = { $: "LspZero" | "LspActive" | "LspUnknown" };
export type ClientProbe = { $: "CpNone" | "CpActive" | "CpUnknown" };
export type LsofExit = { $: "LeZero" | "LeOne" | "LeOther" };
export type LsofStdout = { $: "LoEmpty" | "LoEntries" | "LoInvalid" };
export type LsofStderr = { $: "LsClean" | "LsWarningOnly" | "LsError" };
export type ModelIdMatch = {
	$: "MidNone" | "MidExactCase" | "MidExactFold" | "MidExactRepo" | "MidQuantized" | "MidSubstringOnly";
};
export type OptionMatch = { $: "OmNone" | "OmExactToken" | "OmSubstringOnly" };

declare const policyKernel: {
	allow_external(b: Backend, ds4_ext: TriFlag, splash_ext: TriFlag, yskn_ext: TriFlag, global_ext: TriFlag): boolean;
	allow_unpinned(b: Backend, ds4_unp: TriFlag, splash_unp: TriFlag): boolean;
	payload_seed_action(reproducible: boolean, is_object: boolean, kind: SeedKind): SeedAction;
	process_identity_matches(
		pid_ok: boolean,
		managed_ok: boolean,
		recorded_known: boolean,
		live_known: boolean,
		starts_equal: boolean,
	): boolean;
	ready_timeout_action(kind: TimeoutKind): TimeoutAction;
	managed_port_owned(lp: ListenerProbe): boolean;
	managed_session_healthy(probe_ok: boolean, state_ok: boolean, lp: ListenerProbe): boolean;
	watchdog_server_matches(
		pid_ok: boolean,
		managed_ok: boolean,
		recorded_known: boolean,
		live_known: boolean,
		starts_equal: boolean,
		args_hint: boolean,
	): boolean;
	watchdog_should_stop(server_verified: boolean, leases: LeaseProbe, clients: ClientProbe): boolean;
	lsof_client_probe(code: LsofExit, out: LsofStdout, err: LsofStderr): ClientProbe;
	model_id_matches(b: Backend, m: ModelIdMatch): boolean;
	lease_entry_valid(
		json_ok: boolean,
		filename_pid_matches: boolean,
		uses_server: boolean,
		fresh: boolean,
		identity_ok: boolean,
	): boolean;
	watchdog_args_match(shell_ok: boolean, invocation_exact: boolean): boolean;
	cli_option_matches(m: OptionMatch): boolean;
};

export default policyKernel;
