import Base
import ./kernel.bend as K

# External-mode isolation and fallback laws
law basalt_always_external:
  for +d: K.TriFlag
  for +s: K.TriFlag
  for +y: K.TriFlag
  for +g: K.TriFlag
  {K.allow_external(K.BkBasalt{}, d, s, y, g) == True{} : Bool}

law splash_ignores_ds4_external:
  for +d: K.TriFlag
  for +s: K.TriFlag
  for +y: K.TriFlag
  for +g: K.TriFlag
  {K.allow_external(K.BkSplash{}, d, s, y, g) == K.allow_external(K.BkSplash{}, K.TfUnset{}, s, K.TfUnset{}, g) : Bool}

law splash_explicit_off_beats_global_on:
  for +d: K.TriFlag
  for +y: K.TriFlag
  {K.allow_external(K.BkSplash{}, d, K.TfOff{}, y, K.TfOn{}) == False{} : Bool}

law splash_unset_falls_through_to_global_on:
  for +d: K.TriFlag
  for +y: K.TriFlag
  {K.allow_external(K.BkSplash{}, d, K.TfUnset{}, y, K.TfOn{}) == True{} : Bool}

law ds4_unset_falls_through_to_global_on:
  for +y: K.TriFlag
  {K.allow_external(K.BkDs4{}, K.TfUnset{}, K.TfUnset{}, y, K.TfOn{}) == True{} : Bool}

law ds4_explicit_off_beats_legacy_and_global_on:
  for +y: K.TriFlag
  {K.allow_external(K.BkDs4{}, K.TfOff{}, K.TfOn{}, y, K.TfOn{}) == False{} : Bool}

law ds4_legacy_splash_external_fallback:
  for +y: K.TriFlag
  for +g: K.TriFlag
  {K.allow_external(K.BkDs4{}, K.TfUnset{}, K.TfOn{}, y, g) == True{} : Bool}

law yasakani_ignores_ds4_and_splash_external:
  for +d: K.TriFlag
  for +s: K.TriFlag
  for +y: K.TriFlag
  for +g: K.TriFlag
  {K.allow_external(K.BkYasakani{}, d, s, y, g) == K.allow_external(K.BkYasakani{}, K.TfUnset{}, K.TfUnset{}, y, g) : Bool}

law yasakani_unset_falls_through_to_global_on:
  for +d: K.TriFlag
  for +s: K.TriFlag
  {K.allow_external(K.BkYasakani{}, d, s, K.TfUnset{}, K.TfOn{}) == True{} : Bool}

law yasakani_explicit_off_beats_global_on:
  for +d: K.TriFlag
  for +s: K.TriFlag
  {K.allow_external(K.BkYasakani{}, d, s, K.TfOff{}, K.TfOn{}) == False{} : Bool}

# Unpinned fallback and isolation laws
law ds4_unpinned_falls_through_to_splash:
  {K.allow_unpinned(K.BkDs4{}, K.TfUnset{}, K.TfOn{}) == True{} : Bool}

law ds4_unpinned_off_overrides_splash:
  {K.allow_unpinned(K.BkDs4{}, K.TfOff{}, K.TfOn{}) == False{} : Bool}

law splash_unpinned_ignores_ds4:
  for +d: K.TriFlag
  for +s: K.TriFlag
  {K.allow_unpinned(K.BkSplash{}, d, s) == K.allow_unpinned(K.BkSplash{}, K.TfUnset{}, s) : Bool}

# Reproducible seed sanitization laws
law seed_disabled_leaves_payload:
  for +o: Bool
  for +k: K.SeedKind
  {K.payload_seed_action(False{}, o, k) == K.SaLeave{} : K.SeedAction}

law seed_non_object_leaves_payload:
  for +k: K.SeedKind
  {K.payload_seed_action(True{}, False{}, k) == K.SaLeave{} : K.SeedAction}

law seed_invalid_uses_default:
  {K.payload_seed_action(True{}, True{}, K.SkInvalid{}) == K.SaSetDefault{} : K.SeedAction}

law seed_nonpositive_uses_default:
  {K.payload_seed_action(True{}, True{}, K.SkNonPositive{}) == K.SaSetDefault{} : K.SeedAction}

law seed_missing_uses_default:
  {K.payload_seed_action(True{}, True{}, K.SkMissing{}) == K.SaSetDefault{} : K.SeedAction}

law seed_opt_out_num_preserved:
  {K.payload_seed_action(True{}, True{}, K.SkOptOutNum{}) == K.SaLeave{} : K.SeedAction}

law seed_pos_num_preserved:
  {K.payload_seed_action(True{}, True{}, K.SkPosSafeNum{}) == K.SaLeave{} : K.SeedAction}

law seed_opt_out_str_normalized:
  {K.payload_seed_action(True{}, True{}, K.SkOptOutStr{}) == K.SaNormalize{} : K.SeedAction}

law seed_pos_str_normalized:
  {K.payload_seed_action(True{}, True{}, K.SkPosSafeStr{}) == K.SaNormalize{} : K.SeedAction}

# Process identity verification laws
law unknown_recorded_start_never_matches:
  for +p: Bool
  for +m: Bool
  for +l: Bool
  for +e: Bool
  {K.process_identity_matches(p, m, False{}, l, e) == False{} : Bool}

law unknown_live_start_never_matches:
  for +p: Bool
  for +m: Bool
  for +r: Bool
  for +e: Bool
  {K.process_identity_matches(p, m, r, False{}, e) == False{} : Bool}

law verified_process_identity_matches:
  {K.process_identity_matches(True{}, True{}, True{}, True{}, True{}) == True{} : Bool}

law mismatched_start_rejected:
  {K.process_identity_matches(True{}, True{}, True{}, True{}, False{}) == False{} : Bool}

# Ready timeout laws
law valid_ready_timeout_uses_parsed:
  {K.ready_timeout_action(K.TkPosSafeInt{}) == K.TaUseParsed{} : K.TimeoutAction}

law invalid_ready_timeout_uses_default:
  {K.ready_timeout_action(K.TkInvalid{}) == K.TaDefault{} : K.TimeoutAction}

law empty_ready_timeout_uses_default:
  {K.ready_timeout_action(K.TkEmpty{}) == K.TaDefault{} : K.TimeoutAction}

# Port listener ownership and managed session health laws
law unknown_port_listener_is_not_owned:
  for +probe_ok: Bool
  for +state_ok: Bool
  {K.managed_session_healthy(probe_ok, state_ok, K.LpUnknown{}) == False{} : Bool}

law empty_port_listener_is_not_owned:
  for +probe_ok: Bool
  for +state_ok: Bool
  {K.managed_session_healthy(probe_ok, state_ok, K.LpEmpty{}) == False{} : Bool}

law foreign_port_listener_is_not_owned:
  for +probe_ok: Bool
  for +state_ok: Bool
  {K.managed_session_healthy(probe_ok, state_ok, K.LpForeign{}) == False{} : Bool}

law unhealthy_probe_never_healthy_session:
  for +state_ok: Bool
  for +lp: K.ListenerProbe
  {K.managed_session_healthy(False{}, state_ok, lp) == False{} : Bool}

law missing_state_never_healthy_session:
  for +probe_ok: Bool
  for +lp: K.ListenerProbe
  {K.managed_session_healthy(probe_ok, False{}, lp) == False{} : Bool}

law owned_port_listener_is_healthy:
  {K.managed_session_healthy(True{}, True{}, K.LpOwned{}) == True{} : Bool}

# Watchdog server identity laws (no args-hint fallback when processStart is missing)
law watchdog_missing_start_ignores_args_hint:
  for +p: Bool
  for +m: Bool
  for +l: Bool
  for +e: Bool
  {K.watchdog_server_matches(p, m, False{}, l, e, True{}) == False{} : Bool}

law watchdog_verified_server_matches_regardless_of_args_hint:
  for +h: Bool
  {K.watchdog_server_matches(True{}, True{}, True{}, True{}, True{}, h) == True{} : Bool}
