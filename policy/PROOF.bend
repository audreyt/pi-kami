import Base
import ./kernel.bend as K
import ./LAWS.bend as L

def L.basalt_always_external(d, s, y, g): {==}
def L.splash_ignores_ds4_external(d, s, y, g): {==}
def L.splash_explicit_off_beats_global_on(d, y): {==}
def L.splash_unset_falls_through_to_global_on(d, y): {==}
def L.ds4_unset_falls_through_to_global_on(y): {==}
def L.ds4_explicit_off_beats_legacy_and_global_on(y): {==}
def L.ds4_legacy_splash_external_fallback(y, g): {==}
def L.yasakani_ignores_ds4_and_splash_external(d, s, y, g): {==}
def L.yasakani_unset_falls_through_to_global_on(d, s): {==}
def L.yasakani_explicit_off_beats_global_on(d, s): {==}
def L.ds4_unpinned_falls_through_to_splash(): {==}
def L.ds4_unpinned_off_overrides_splash(): {==}
def L.splash_unpinned_ignores_ds4(d, s): {==}
def L.seed_disabled_leaves_payload(o, k): {==}
def L.seed_non_object_leaves_payload(k): {==}
def L.seed_invalid_uses_default(): {==}
def L.seed_nonpositive_uses_default(): {==}
def L.seed_missing_uses_default(): {==}
def L.seed_opt_out_num_preserved(): {==}
def L.seed_pos_num_preserved(): {==}
def L.seed_opt_out_str_normalized(): {==}
def L.seed_pos_str_normalized(): {==}
def L.unknown_recorded_start_never_matches(p, m, l, e):
  match p:
    case False{}: {==}
    case True{}:
      match m:
        case False{}: {==}
        case True{}: {==}

def L.unknown_live_start_never_matches(p, m, r, e):
  match p:
    case False{}: {==}
    case True{}:
      match m:
        case False{}: {==}
        case True{}:
          match r:
            case False{}: {==}
            case True{}: {==}
def L.verified_process_identity_matches(): {==}
def L.mismatched_start_rejected(): {==}
def L.valid_ready_timeout_uses_parsed(): {==}
def L.invalid_ready_timeout_uses_default(): {==}
def L.empty_ready_timeout_uses_default(): {==}

def L.unknown_port_listener_is_not_owned(probe_ok, state_ok):
  match probe_ok:
    case False{}: {==}
    case True{}:
      match state_ok:
        case False{}: {==}
        case True{}: {==}

def L.empty_port_listener_is_not_owned(probe_ok, state_ok):
  match probe_ok:
    case False{}: {==}
    case True{}:
      match state_ok:
        case False{}: {==}
        case True{}: {==}

def L.foreign_port_listener_is_not_owned(probe_ok, state_ok):
  match probe_ok:
    case False{}: {==}
    case True{}:
      match state_ok:
        case False{}: {==}
        case True{}: {==}

def L.unhealthy_probe_never_healthy_session(state_ok, lp): {==}

def L.missing_state_never_healthy_session(probe_ok, lp):
  match probe_ok:
    case False{}: {==}
    case True{}: {==}

def L.owned_port_listener_is_healthy(): {==}

def L.watchdog_missing_start_ignores_args_hint(p, m, l, e): {==}

def L.watchdog_verified_server_matches_regardless_of_args_hint(h): {==}
