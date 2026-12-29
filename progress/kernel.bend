import Base

type ProgressMode is Data:
  PmUnknownSize{}
  PmComplete{}
  PmActiveNoEta{}
  PmActiveWithEta{}

type CeilStep is Data:
  CsExact{}
  CsPlusOne{}

def progress_mode(size_pos: Bool, done: Bool, elapsed_ge_1s: Bool, gained_bytes: Bool) -> ProgressMode:
  match size_pos:
    case False{}: PmUnknownSize{}
    case True{}:
      match done:
        case True{}: PmComplete{}
        case False{}:
          match elapsed_ge_1s:
            case False{}: PmActiveNoEta{}
            case True{}:
              match gained_bytes:
                case False{}: PmActiveNoEta{}
                case True{}: PmActiveWithEta{}

def show_remaining_hint(done: Bool, labels_equal: Bool) -> Bool:
  match done:
    case True{}: False{}
    case False{}: labels_equal

def eta_ceil_step(rem_pos: Bool) -> CeilStep:
  match rem_pos:
    case False{}: CsExact{}
    case True{}: CsPlusOne{}

def enc_mode(m: ProgressMode) -> Nat:
  match m:
    case PmUnknownSize{}: 0n
    case PmComplete{}: 1n
    case PmActiveNoEta{}: 2n
    case PmActiveWithEta{}: 3n

def probe_progress_mode(size_pos: Bool, done: Bool, elapsed_ge_1s: Bool, gained_bytes: Bool) -> Nat:
  enc_mode(progress_mode(size_pos, done, elapsed_ge_1s, gained_bytes))

def enc_ceil(c: CeilStep) -> Nat:
  match c:
    case CsExact{}: 0n
    case CsPlusOne{}: 1n

def probe_eta_ceil_step(rem_pos: Bool) -> Nat:
  enc_ceil(eta_ceil_step(rem_pos))
