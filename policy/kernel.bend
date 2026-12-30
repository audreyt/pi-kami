import Base

type Backend is Data:
  BkDs4{}
  BkSplash{}
  BkYasakani{}
  BkBasalt{}

type TriFlag is Data:
  TfUnset{}
  TfOff{}
  TfOn{}

type SeedKind is Data:
  SkMissing{}
  SkInvalid{}
  SkNonPositive{}
  SkOptOutNum{}
  SkOptOutStr{}
  SkPosSafeNum{}
  SkPosSafeStr{}

type SeedAction is Data:
  SaLeave{}
  SaSetDefault{}
  SaNormalize{}

type TimeoutKind is Data:
  TkEmpty{}
  TkPosSafeInt{}
  TkInvalid{}

type TimeoutAction is Data:
  TaDefault{}
  TaUseParsed{}

type ListenerProbe is Data:
  LpUnknown{}
  LpEmpty{}
  LpOwned{}
  LpForeign{}

def first_tri(a: TriFlag, b: TriFlag) -> TriFlag:
  match a:
    case TfUnset{}: b
    case TfOff{}: TfOff{}
    case TfOn{}: TfOn{}

def tri_on(f: TriFlag) -> Bool:
  match f:
    case TfOn{}: True{}
    case TfOff{}: False{}
    case TfUnset{}: False{}

def allow_external(b: Backend, ds4_ext: TriFlag, splash_ext: TriFlag, yskn_ext: TriFlag, global_ext: TriFlag) -> Bool:
  match b:
    case BkBasalt{}: True{}
    case BkYasakani{}: tri_on(first_tri(yskn_ext, global_ext))
    case BkSplash{}: tri_on(first_tri(splash_ext, global_ext))
    case BkDs4{}: tri_on(first_tri(ds4_ext, first_tri(splash_ext, global_ext)))

def allow_unpinned(b: Backend, ds4_unp: TriFlag, splash_unp: TriFlag) -> Bool:
  match b:
    case BkDs4{}: tri_on(first_tri(ds4_unp, splash_unp))
    case BkSplash{}: tri_on(splash_unp)
    case BkYasakani{}: False{}
    case BkBasalt{}: False{}

def payload_seed_action(reproducible: Bool, is_object: Bool, kind: SeedKind) -> SeedAction:
  match reproducible:
    case False{}: SaLeave{}
    case True{}:
      match is_object:
        case False{}: SaLeave{}
        case True{}:
          match kind:
            case SkOptOutNum{}: SaLeave{}
            case SkPosSafeNum{}: SaLeave{}
            case SkOptOutStr{}: SaNormalize{}
            case SkPosSafeStr{}: SaNormalize{}
            case SkMissing{}: SaSetDefault{}
            case SkInvalid{}: SaSetDefault{}
            case SkNonPositive{}: SaSetDefault{}

def process_identity_matches(pid_ok: Bool, managed_ok: Bool, recorded_known: Bool, live_known: Bool, starts_equal: Bool) -> Bool:
  match pid_ok:
    case False{}: False{}
    case True{}:
      match managed_ok:
        case False{}: False{}
        case True{}:
          match recorded_known:
            case False{}: False{}
            case True{}:
              match live_known:
                case False{}: False{}
                case True{}: starts_equal

def ready_timeout_action(kind: TimeoutKind) -> TimeoutAction:
  match kind:
    case TkPosSafeInt{}: TaUseParsed{}
    case TkEmpty{}: TaDefault{}
    case TkInvalid{}: TaDefault{}

def managed_port_owned(lp: ListenerProbe) -> Bool:
  match lp:
    case LpOwned{}: True{}
    case LpEmpty{}: False{}
    case LpForeign{}: False{}
    case LpUnknown{}: False{}

def managed_session_healthy(probe_ok: Bool, state_ok: Bool, lp: ListenerProbe) -> Bool:
  match probe_ok:
    case False{}: False{}
    case True{}:
      match state_ok:
        case False{}: False{}
        case True{}: managed_port_owned(lp)

def watchdog_server_matches(
  pid_ok: Bool,
  managed_ok: Bool,
  recorded_known: Bool,
  live_known: Bool,
  starts_equal: Bool,
  args_hint: Bool
) -> Bool:
  match recorded_known:
    case False{}: False{}
    case True{}: process_identity_matches(pid_ok, managed_ok, True{}, live_known, starts_equal)

def dec_backend(n: Nat) -> Backend:
  match n:
    case 0n: BkDs4{}
    case 1n+m:
      match m:
        case 0n: BkSplash{}
        case 1n+k:
          match k:
            case 0n: BkYasakani{}
            case 1n+_: BkBasalt{}

def dec_tri(n: Nat) -> TriFlag:
  match n:
    case 0n: TfUnset{}
    case 1n+m:
      match m:
        case 0n: TfOff{}
        case 1n+_: TfOn{}

def dec_seed_kind(n: Nat) -> SeedKind:
  match n:
    case 0n: SkMissing{}
    case 1n+m1:
      match m1:
        case 0n: SkInvalid{}
        case 1n+m2:
          match m2:
            case 0n: SkNonPositive{}
            case 1n+m3:
              match m3:
                case 0n: SkOptOutNum{}
                case 1n+m4:
                  match m4:
                    case 0n: SkOptOutStr{}
                    case 1n+m5:
                      match m5:
                        case 0n: SkPosSafeNum{}
                        case 1n+_: SkPosSafeStr{}

def enc_seed_action(a: SeedAction) -> Nat:
  match a:
    case SaLeave{}: 0n
    case SaSetDefault{}: 1n
    case SaNormalize{}: 2n

def dec_timeout_kind(n: Nat) -> TimeoutKind:
  match n:
    case 0n: TkEmpty{}
    case 1n+m:
      match m:
        case 0n: TkPosSafeInt{}
        case 1n+_: TkInvalid{}

def enc_timeout_action(a: TimeoutAction) -> Nat:
  match a:
    case TaDefault{}: 0n
    case TaUseParsed{}: 1n

def probe_allow_external(b: Nat, d: Nat, s: Nat, y: Nat, g: Nat) -> Bool:
  allow_external(dec_backend(b), dec_tri(d), dec_tri(s), dec_tri(y), dec_tri(g))

def probe_allow_unpinned(b: Nat, d: Nat, s: Nat) -> Bool:
  allow_unpinned(dec_backend(b), dec_tri(d), dec_tri(s))

def probe_seed_action(reproducible: Bool, is_object: Bool, kind: Nat) -> Nat:
  enc_seed_action(payload_seed_action(reproducible, is_object, dec_seed_kind(kind)))

def probe_timeout_action(kind: Nat) -> Nat:
  enc_timeout_action(ready_timeout_action(dec_timeout_kind(kind)))

def dec_listener_probe(n: Nat) -> ListenerProbe:
  match n:
    case 0n: LpUnknown{}
    case 1n+m1:
      match m1:
        case 0n: LpEmpty{}
        case 1n+m2:
          match m2:
            case 0n: LpOwned{}
            case 1n+_: LpForeign{}

def probe_managed_port_owned(lp: Nat) -> Bool:
  managed_port_owned(dec_listener_probe(lp))

def probe_managed_session_healthy(probe_ok: Bool, state_ok: Bool, lp: Nat) -> Bool:
  managed_session_healthy(probe_ok, state_ok, dec_listener_probe(lp))
