// not Bend: TypeScript signature for the module emitted by Bend.
export type PortBackend = { $: "PbAuto" | "PbYasakani" | "PbDs4" | "PbSplash" | "PbBasalt" };
export type PortSlot = { $: "PsUnset" | "PsValid" | "PsInvalid" };
export type PortChoice = {
	$:
		| "PcUseBasalt"
		| "PcUseYasakani"
		| "PcUseDs4"
		| "PcUseSplash"
		| "PcDefaultMain"
		| "PcDefaultBasalt"
		| "PcRejectBasalt"
		| "PcRejectYasakani"
		| "PcRejectDs4"
		| "PcRejectSplash";
};
export type ListSpanOutcome = { $: "LsoNone" | "LsoOk" | "LsoMismatch" };
export type ConfState = { $: "CsMissing" | "CsNonFinite" | "CsBelow" | "CsAtOrAbove" };
export type FieldSpecResult = { $: "FsrAccept" | "FsrRejectSyntax" | "FsrRejectType" | "FsrRejectDuplicate" };
export type DecideAnswerShape = {
	$: "DasValid" | "DasMissingKey" | "DasBadType" | "DasBadNoul" | "DasBadChoice" | "DasBadScore";
};
export type SuccessFlag = { $: "SfAbsent" | "SfTrue" | "SfFalse" | "SfOther" };
export type UrlPortState = { $: "UpImplicit" | "UpValid" | "UpInvalid" };

declare const systemoneKernel: {
	pick_port(backend: PortBackend, basalt: PortSlot, yasakani: PortSlot, ds4: PortSlot, splash: PortSlot): PortChoice;
	scalar_span_ok(
		value_is_string: boolean,
		pair_shape: boolean,
		ints_ok: boolean,
		non_neg: boolean,
		ordered: boolean,
		in_bounds: boolean,
		text_eq: boolean,
	): boolean;
	list_span_outcome(has_any_span: boolean, arity_match: boolean, all_present: boolean, all_items_ok: boolean): ListSpanOutcome;
	should_hold(threshold_active: boolean, conf: ConfState): boolean;
	check_field_spec(colon_ok: boolean, name_ok: boolean, type_ok: boolean, duplicate: boolean): FieldSpecResult;
	span_source_valid(has_state_text: boolean, matches_caller_state: boolean): boolean;
	extract_result_ok(all_spans_ok: boolean, all_fields_present: boolean, state_text_ok: boolean): boolean;
	decide_answer_ok(shape: DecideAnswerShape): boolean;
	response_success_ok(flag: SuccessFlag): boolean;
	url_port_allowed(state: UrlPortState): boolean;
};

export default systemoneKernel;
