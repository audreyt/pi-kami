import Base

type PortBackend is Data:
  PbAuto{}
  PbYasakani{}
  PbDs4{}
  PbSplash{}
  PbBasalt{}

type PortSlot is Data:
  PsUnset{}
  PsValid{}
  PsInvalid{}

type PortChoice is Data:
  PcUseBasalt{}
  PcUseYasakani{}
  PcUseDs4{}
  PcUseSplash{}
  PcDefaultMain{}
  PcDefaultBasalt{}
  PcRejectBasalt{}
  PcRejectYasakani{}
  PcRejectDs4{}
  PcRejectSplash{}

type ListSpanOutcome is Data:
  LsoNone{}
  LsoOk{}
  LsoMismatch{}

type ConfState is Data:
  CsMissing{}
  CsNonFinite{}
  CsBelow{}
  CsAtOrAbove{}

type FieldSpecResult is Data:
  FsrAccept{}
  FsrRejectSyntax{}
  FsrRejectType{}
  FsrRejectDuplicate{}

type DecideAnswerShape is Data:
  DasValid{}
  DasMissingKey{}
  DasBadType{}
  DasBadNoul{}
  DasBadChoice{}
  DasBadScore{}

type SuccessFlag is Data:
  SfAbsent{}
  SfTrue{}
  SfFalse{}
  SfOther{}

type UrlPortState is Data:
  UpImplicit{}
  UpValid{}
  UpInvalid{}

def pick_ds4_then_splash(ds4: PortSlot, splash: PortSlot) -> PortChoice:
  match ds4:
    case PsValid{}: PcUseDs4{}
    case PsInvalid{}: PcRejectDs4{}
    case PsUnset{}:
      match splash:
        case PsValid{}: PcUseSplash{}
        case PsInvalid{}: PcRejectSplash{}
        case PsUnset{}: PcDefaultMain{}

def pick_splash_then_ds4(splash: PortSlot, ds4: PortSlot) -> PortChoice:
  match splash:
    case PsValid{}: PcUseSplash{}
    case PsInvalid{}: PcRejectSplash{}
    case PsUnset{}:
      match ds4:
        case PsValid{}: PcUseDs4{}
        case PsInvalid{}: PcRejectDs4{}
        case PsUnset{}: PcDefaultMain{}

def pick_yasakani_chain(yasakani: PortSlot, ds4: PortSlot, splash: PortSlot) -> PortChoice:
  match yasakani:
    case PsValid{}: PcUseYasakani{}
    case PsInvalid{}: PcRejectYasakani{}
    case PsUnset{}: pick_ds4_then_splash(ds4, splash)

def pick_port(backend: PortBackend, basalt: PortSlot, yasakani: PortSlot, ds4: PortSlot, splash: PortSlot) -> PortChoice:
  match backend:
    case PbBasalt{}:
      match basalt:
        case PsValid{}: PcUseBasalt{}
        case PsInvalid{}: PcRejectBasalt{}
        case PsUnset{}: PcDefaultBasalt{}
    case PbDs4{}: pick_ds4_then_splash(ds4, splash)
    case PbSplash{}: pick_splash_then_ds4(splash, ds4)
    case PbYasakani{}: pick_yasakani_chain(yasakani, ds4, splash)
    case PbAuto{}: pick_yasakani_chain(yasakani, ds4, splash)

def scalar_span_ok(value_is_string: Bool, pair_shape: Bool, ints_ok: Bool, non_neg: Bool, ordered: Bool, in_bounds: Bool, text_eq: Bool) -> Bool:
  match value_is_string:
    case False{}: False{}
    case True{}:
      match pair_shape:
        case False{}: False{}
        case True{}:
          match ints_ok:
            case False{}: False{}
            case True{}:
              match non_neg:
                case False{}: False{}
                case True{}:
                  match ordered:
                    case False{}: False{}
                    case True{}:
                      match in_bounds:
                        case False{}: False{}
                        case True{}: text_eq

def list_span_outcome(has_any_span: Bool, arity_match: Bool, all_present: Bool, all_items_ok: Bool) -> ListSpanOutcome:
  match has_any_span:
    case False{}: LsoNone{}
    case True{}:
      match arity_match:
        case False{}: LsoMismatch{}
        case True{}:
          match all_present:
            case False{}: LsoMismatch{}
            case True{}:
              match all_items_ok:
                case False{}: LsoMismatch{}
                case True{}: LsoOk{}

def should_hold(threshold_active: Bool, conf: ConfState) -> Bool:
  match threshold_active:
    case False{}: False{}
    case True{}:
      match conf:
        case CsMissing{}: False{}
        case CsNonFinite{}: True{}
        case CsBelow{}: True{}
        case CsAtOrAbove{}: False{}

def check_field_spec(colon_ok: Bool, name_ok: Bool, type_ok: Bool, duplicate: Bool) -> FieldSpecResult:
  match colon_ok:
    case False{}: FsrRejectSyntax{}
    case True{}:
      match name_ok:
        case False{}: FsrRejectSyntax{}
        case True{}:
          match type_ok:
            case False{}: FsrRejectType{}
            case True{}:
              match duplicate:
                case True{}: FsrRejectDuplicate{}
                case False{}: FsrAccept{}

def span_source_valid(has_state_text: Bool, matches_caller_state: Bool) -> Bool:
  match has_state_text:
    case False{}: True{}
    case True{}: matches_caller_state

def extract_result_ok(all_spans_ok: Bool, all_fields_present: Bool, state_text_ok: Bool) -> Bool:
  match all_spans_ok:
    case False{}: False{}
    case True{}:
      match all_fields_present:
        case False{}: False{}
        case True{}: state_text_ok

def decide_answer_ok(shape: DecideAnswerShape) -> Bool:
  match shape:
    case DasValid{}: True{}
    case DasMissingKey{}: False{}
    case DasBadType{}: False{}
    case DasBadNoul{}: False{}
    case DasBadChoice{}: False{}
    case DasBadScore{}: False{}

def response_success_ok(flag: SuccessFlag) -> Bool:
  match flag:
    case SfAbsent{}: True{}
    case SfTrue{}: True{}
    case SfFalse{}: False{}
    case SfOther{}: False{}

def url_port_allowed(state: UrlPortState) -> Bool:
  match state:
    case UpImplicit{}: True{}
    case UpValid{}: True{}
    case UpInvalid{}: False{}

# Cross-backend comparison probes (encode/decode closed ADTs via Nat).

def dec_backend(n: Nat) -> PortBackend:
  match n:
    case 0n: PbAuto{}
    case 1n+n1:
      match n1:
        case 0n: PbYasakani{}
        case 1n+n2:
          match n2:
            case 0n: PbDs4{}
            case 1n+n3:
              match n3:
                case 0n: PbSplash{}
                case 1n+_: PbBasalt{}

def dec_slot(n: Nat) -> PortSlot:
  match n:
    case 0n: PsUnset{}
    case 1n+n1:
      match n1:
        case 0n: PsValid{}
        case 1n+_: PsInvalid{}

def enc_choice(c: PortChoice) -> Nat:
  match c:
    case PcUseBasalt{}: 0n
    case PcUseYasakani{}: 1n
    case PcUseDs4{}: 2n
    case PcUseSplash{}: 3n
    case PcDefaultMain{}: 4n
    case PcDefaultBasalt{}: 5n
    case PcRejectBasalt{}: 6n
    case PcRejectYasakani{}: 7n
    case PcRejectDs4{}: 8n
    case PcRejectSplash{}: 9n

def probe_pick_port(b: Nat, ba: Nat, y: Nat, d: Nat, s: Nat) -> Nat:
  enc_choice(pick_port(dec_backend(b), dec_slot(ba), dec_slot(y), dec_slot(d), dec_slot(s)))

def enc_list_span(o: ListSpanOutcome) -> Nat:
  match o:
    case LsoNone{}: 0n
    case LsoOk{}: 1n
    case LsoMismatch{}: 2n

def probe_list_span(has_any: Bool, arity: Bool, all_present: Bool, items_ok: Bool) -> Nat:
  enc_list_span(list_span_outcome(has_any, arity, all_present, items_ok))

def dec_conf(n: Nat) -> ConfState:
  match n:
    case 0n: CsMissing{}
    case 1n+n1:
      match n1:
        case 0n: CsNonFinite{}
        case 1n+n2:
          match n2:
            case 0n: CsBelow{}
            case 1n+_: CsAtOrAbove{}

def probe_should_hold(active: Bool, conf: Nat) -> Bool:
  should_hold(active, dec_conf(conf))

def enc_field_spec(r: FieldSpecResult) -> Nat:
  match r:
    case FsrAccept{}: 0n
    case FsrRejectSyntax{}: 1n
    case FsrRejectType{}: 2n
    case FsrRejectDuplicate{}: 3n

def probe_field_spec(colon_ok: Bool, name_ok: Bool, type_ok: Bool, dup: Bool) -> Nat:
  enc_field_spec(check_field_spec(colon_ok, name_ok, type_ok, dup))

def dec_decide_shape(n: Nat) -> DecideAnswerShape:
  match n:
    case 0n: DasValid{}
    case 1n+n1:
      match n1:
        case 0n: DasMissingKey{}
        case 1n+n2:
          match n2:
            case 0n: DasBadType{}
            case 1n+n3:
              match n3:
                case 0n: DasBadNoul{}
                case 1n+n4:
                  match n4:
                    case 0n: DasBadChoice{}
                    case 1n+_: DasBadScore{}

def probe_decide_answer_ok(shape: Nat) -> Bool:
  decide_answer_ok(dec_decide_shape(shape))

def dec_success_flag(n: Nat) -> SuccessFlag:
  match n:
    case 0n: SfAbsent{}
    case 1n+n1:
      match n1:
        case 0n: SfTrue{}
        case 1n+n2:
          match n2:
            case 0n: SfFalse{}
            case 1n+_: SfOther{}

def probe_response_success_ok(flag: Nat) -> Bool:
  response_success_ok(dec_success_flag(flag))

def dec_url_port(n: Nat) -> UrlPortState:
  match n:
    case 0n: UpImplicit{}
    case 1n+n1:
      match n1:
        case 0n: UpValid{}
        case 1n+_: UpInvalid{}

def probe_url_port_allowed(state: Nat) -> Bool:
  url_port_allowed(dec_url_port(state))
