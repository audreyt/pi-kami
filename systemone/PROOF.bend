import Base
import ./kernel.bend as K
import ./LAWS.bend as L

def L.ds4_ignores_yasakani_port(basalt, yasakani, splash): {==}
def L.ds4_ignores_invalid_yasakani_port(basalt, yasakani): {==}
def L.splash_prefers_splash_over_ds4(basalt, yasakani, ds4): {==}
def L.basalt_unset_uses_default(yasakani, ds4, splash): {==}
def L.basalt_invalid_is_rejected(yasakani, ds4, splash): {==}
def L.auto_unset_yasakani_uses_ds4(basalt, splash): {==}
def L.auto_invalid_ds4_is_rejected(basalt, splash): {==}

def L.scalar_span_rejects_non_string_value(shape, ints, non_neg, ordered, in_bounds, text_eq): {==}

def L.scalar_span_rejects_bad_shape(str_ok, ints, non_neg, ordered, in_bounds, text_eq):
  match str_ok:
    case False{}: {==}
    case True{}: {==}

def L.scalar_span_rejects_non_integer(str_ok, shape, non_neg, ordered, in_bounds, text_eq):
  match str_ok:
    case False{}: {==}
    case True{}:
      match shape:
        case False{}: {==}
        case True{}: {==}

def L.scalar_span_rejects_negative(str_ok, shape, ints, ordered, in_bounds, text_eq):
  match str_ok:
    case False{}: {==}
    case True{}:
      match shape:
        case False{}: {==}
        case True{}:
          match ints:
            case False{}: {==}
            case True{}: {==}

def L.scalar_span_rejects_inverted(str_ok, shape, ints, non_neg, in_bounds, text_eq):
  match str_ok:
    case False{}: {==}
    case True{}:
      match shape:
        case False{}: {==}
        case True{}:
          match ints:
            case False{}: {==}
            case True{}:
              match non_neg:
                case False{}: {==}
                case True{}: {==}

def L.scalar_span_rejects_out_of_bounds(str_ok, shape, ints, non_neg, ordered, text_eq):
  match str_ok:
    case False{}: {==}
    case True{}:
      match shape:
        case False{}: {==}
        case True{}:
          match ints:
            case False{}: {==}
            case True{}:
              match non_neg:
                case False{}: {==}
                case True{}:
                  match ordered:
                    case False{}: {==}
                    case True{}: {==}

def L.scalar_span_accepts_valid_match(): {==}
def L.list_span_rejects_arity_mismatch(all_present, items_ok): {==}

def L.list_span_rejects_unverified_item(arity, items_ok):
  match arity:
    case False{}: {==}
    case True{}: {==}

def L.list_span_none_stays_absent(arity, all_present, items_ok): {==}
def L.list_span_accepts_exact_match(): {==}
def L.non_finite_confidence_is_held(): {==}
def L.below_threshold_is_held(): {==}
def L.meeting_threshold_is_not_held(): {==}
def L.disabled_threshold_never_holds(conf): {==}
def L.extra_colon_rejected(name_ok, type_ok, dup): {==}
def L.duplicate_field_rejected(): {==}
def L.valid_field_accepted(): {==}

def L.state_text_cannot_override_caller_state(): {==}
def L.matching_state_text_is_valid(): {==}
def L.absent_state_text_is_valid(matches): {==}

def L.span_mismatch_never_succeeds(fields_ok, st_ok): {==}

def L.missing_extract_field_never_succeeds(spans_ok, st_ok):
  match spans_ok:
    case False{}: {==}
    case True{}: {==}

def L.invalid_state_text_never_succeeds(spans_ok, fields_ok):
  match spans_ok:
    case False{}: {==}
    case True{}:
      match fields_ok:
        case False{}: {==}
        case True{}: {==}
def L.verified_extract_result_succeeds(): {==}

def L.decide_missing_key_rejected(): {==}
def L.decide_bad_type_rejected(): {==}
def L.decide_bad_noul_rejected(): {==}
def L.decide_bad_choice_rejected(): {==}
def L.decide_bad_score_rejected(): {==}
def L.decide_valid_answer_accepted(): {==}

def L.non_true_success_flag_is_rejected(): {==}
def L.invalid_success_flag_is_rejected(): {==}
def L.true_success_flag_is_accepted(): {==}
def L.absent_success_flag_is_accepted(): {==}

def L.url_port_rejects_invalid(): {==}
def L.url_port_accepts_implicit(): {==}
def L.url_port_accepts_valid(): {==}
