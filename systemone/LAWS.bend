import Base
import ./kernel.bend as K

# --- Port selection and validation laws ---

law ds4_ignores_yasakani_port:
  for +basalt: K.PortSlot
  for +yasakani: K.PortSlot
  for +splash: K.PortSlot
  {K.pick_port(K.PbDs4{}, basalt, yasakani, K.PsValid{}, splash) == K.PcUseDs4{} : K.PortChoice}

law ds4_ignores_invalid_yasakani_port:
  for +basalt: K.PortSlot
  for +yasakani: K.PortSlot
  {K.pick_port(K.PbDs4{}, basalt, yasakani, K.PsUnset{}, K.PsUnset{}) == K.PcDefaultMain{} : K.PortChoice}

law splash_prefers_splash_over_ds4:
  for +basalt: K.PortSlot
  for +yasakani: K.PortSlot
  for +ds4: K.PortSlot
  {K.pick_port(K.PbSplash{}, basalt, yasakani, ds4, K.PsValid{}) == K.PcUseSplash{} : K.PortChoice}

law basalt_unset_uses_default:
  for +yasakani: K.PortSlot
  for +ds4: K.PortSlot
  for +splash: K.PortSlot
  {K.pick_port(K.PbBasalt{}, K.PsUnset{}, yasakani, ds4, splash) == K.PcDefaultBasalt{} : K.PortChoice}

law basalt_invalid_is_rejected:
  for +yasakani: K.PortSlot
  for +ds4: K.PortSlot
  for +splash: K.PortSlot
  {K.pick_port(K.PbBasalt{}, K.PsInvalid{}, yasakani, ds4, splash) == K.PcRejectBasalt{} : K.PortChoice}

law auto_unset_yasakani_uses_ds4:
  for +basalt: K.PortSlot
  for +splash: K.PortSlot
  {K.pick_port(K.PbAuto{}, basalt, K.PsUnset{}, K.PsValid{}, splash) == K.PcUseDs4{} : K.PortChoice}

law auto_invalid_ds4_is_rejected:
  for +basalt: K.PortSlot
  for +splash: K.PortSlot
  {K.pick_port(K.PbAuto{}, basalt, K.PsUnset{}, K.PsInvalid{}, splash) == K.PcRejectDs4{} : K.PortChoice}

# --- Scalar and list span verification laws ---

law scalar_span_rejects_non_string_value:
  for +shape: Bool
  for +ints: Bool
  for +non_neg: Bool
  for +ordered: Bool
  for +in_bounds: Bool
  for +text_eq: Bool
  {K.scalar_span_ok(False{}, shape, ints, non_neg, ordered, in_bounds, text_eq) == False{} : Bool}

law scalar_span_rejects_bad_shape:
  for +str_ok: Bool
  for +ints: Bool
  for +non_neg: Bool
  for +ordered: Bool
  for +in_bounds: Bool
  for +text_eq: Bool
  {K.scalar_span_ok(str_ok, False{}, ints, non_neg, ordered, in_bounds, text_eq) == False{} : Bool}

law scalar_span_rejects_non_integer:
  for +str_ok: Bool
  for +shape: Bool
  for +non_neg: Bool
  for +ordered: Bool
  for +in_bounds: Bool
  for +text_eq: Bool
  {K.scalar_span_ok(str_ok, shape, False{}, non_neg, ordered, in_bounds, text_eq) == False{} : Bool}

law scalar_span_rejects_negative:
  for +str_ok: Bool
  for +shape: Bool
  for +ints: Bool
  for +ordered: Bool
  for +in_bounds: Bool
  for +text_eq: Bool
  {K.scalar_span_ok(str_ok, shape, ints, False{}, ordered, in_bounds, text_eq) == False{} : Bool}

law scalar_span_rejects_inverted:
  for +str_ok: Bool
  for +shape: Bool
  for +ints: Bool
  for +non_neg: Bool
  for +in_bounds: Bool
  for +text_eq: Bool
  {K.scalar_span_ok(str_ok, shape, ints, non_neg, False{}, in_bounds, text_eq) == False{} : Bool}

law scalar_span_rejects_out_of_bounds:
  for +str_ok: Bool
  for +shape: Bool
  for +ints: Bool
  for +non_neg: Bool
  for +ordered: Bool
  for +text_eq: Bool
  {K.scalar_span_ok(str_ok, shape, ints, non_neg, ordered, False{}, text_eq) == False{} : Bool}

law scalar_span_accepts_valid_match:
  {K.scalar_span_ok(True{}, True{}, True{}, True{}, True{}, True{}, True{}) == True{} : Bool}

law list_span_rejects_arity_mismatch:
  for +all_present: Bool
  for +items_ok: Bool
  {K.list_span_outcome(True{}, False{}, all_present, items_ok) == K.LsoMismatch{} : K.ListSpanOutcome}

law list_span_rejects_unverified_item:
  for +arity: Bool
  for +items_ok: Bool
  {K.list_span_outcome(True{}, arity, False{}, items_ok) == K.LsoMismatch{} : K.ListSpanOutcome}

law list_span_none_stays_absent:
  for +arity: Bool
  for +all_present: Bool
  for +items_ok: Bool
  {K.list_span_outcome(False{}, arity, all_present, items_ok) == K.LsoNone{} : K.ListSpanOutcome}

law list_span_accepts_exact_match:
  {K.list_span_outcome(True{}, True{}, True{}, True{}) == K.LsoOk{} : K.ListSpanOutcome}

# --- Confidence holding laws ---

law non_finite_confidence_is_held:
  {K.should_hold(True{}, K.CsNonFinite{}) == True{} : Bool}

law below_threshold_is_held:
  {K.should_hold(True{}, K.CsBelow{}) == True{} : Bool}

law meeting_threshold_is_not_held:
  {K.should_hold(True{}, K.CsAtOrAbove{}) == False{} : Bool}

law disabled_threshold_never_holds:
  for +conf: K.ConfState
  {K.should_hold(False{}, conf) == False{} : Bool}

# --- Shorthand field specification laws ---

law extra_colon_rejected:
  for +name_ok: Bool
  for +type_ok: Bool
  for +dup: Bool
  {K.check_field_spec(False{}, name_ok, type_ok, dup) == K.FsrRejectSyntax{} : K.FieldSpecResult}

law duplicate_field_rejected:
  {K.check_field_spec(True{}, True{}, True{}, True{}) == K.FsrRejectDuplicate{} : K.FieldSpecResult}

law valid_field_accepted:
  {K.check_field_spec(True{}, True{}, True{}, False{}) == K.FsrAccept{} : K.FieldSpecResult}

# --- Extract span source, overall extract verification, and decide answer laws ---

law state_text_cannot_override_caller_state:
  {K.span_source_valid(True{}, False{}) == False{} : Bool}

law matching_state_text_is_valid:
  {K.span_source_valid(True{}, True{}) == True{} : Bool}

law absent_state_text_is_valid:
  for +matches: Bool
  {K.span_source_valid(False{}, matches) == True{} : Bool}

law span_mismatch_never_succeeds:
  for +fields_ok: Bool
  for +st_ok: Bool
  {K.extract_result_ok(False{}, fields_ok, st_ok) == False{} : Bool}

law missing_extract_field_never_succeeds:
  for +spans_ok: Bool
  for +st_ok: Bool
  {K.extract_result_ok(spans_ok, False{}, st_ok) == False{} : Bool}

law invalid_state_text_never_succeeds:
  for +spans_ok: Bool
  for +fields_ok: Bool
  {K.extract_result_ok(spans_ok, fields_ok, False{}) == False{} : Bool}

law verified_extract_result_succeeds:
  {K.extract_result_ok(True{}, True{}, True{}) == True{} : Bool}

law decide_missing_key_rejected:
  {K.decide_answer_ok(K.DasMissingKey{}) == False{} : Bool}

law decide_bad_type_rejected:
  {K.decide_answer_ok(K.DasBadType{}) == False{} : Bool}

law decide_bad_noul_rejected:
  {K.decide_answer_ok(K.DasBadNoul{}) == False{} : Bool}

law decide_bad_choice_rejected:
  {K.decide_answer_ok(K.DasBadChoice{}) == False{} : Bool}

law decide_bad_score_rejected:
  {K.decide_answer_ok(K.DasBadScore{}) == False{} : Bool}

law decide_valid_answer_accepted:
  {K.decide_answer_ok(K.DasValid{}) == True{} : Bool}

# --- Response success flag laws ---

law non_true_success_flag_is_rejected:
  {K.response_success_ok(K.SfFalse{}) == False{} : Bool}

law invalid_success_flag_is_rejected:
  {K.response_success_ok(K.SfOther{}) == False{} : Bool}

law true_success_flag_is_accepted:
  {K.response_success_ok(K.SfTrue{}) == True{} : Bool}

law absent_success_flag_is_accepted:
  {K.response_success_ok(K.SfAbsent{}) == True{} : Bool}

# --- Base URL explicit port laws ---

law url_port_rejects_invalid:
  {K.url_port_allowed(K.UpInvalid{}) == False{} : Bool}

law url_port_accepts_implicit:
  {K.url_port_allowed(K.UpImplicit{}) == True{} : Bool}

law url_port_accepts_valid:
  {K.url_port_allowed(K.UpValid{}) == True{} : Bool}
