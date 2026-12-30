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

# Watchdog stop decision laws (active clients or undecidable probes leave server alone)
law active_tcp_clients_prevent_stop:
  {K.watchdog_should_stop(True{}, K.LspZero{}, K.CpActive{}) == False{} : Bool}

law unknown_tcp_clients_prevent_stop:
  {K.watchdog_should_stop(True{}, K.LspZero{}, K.CpUnknown{}) == False{} : Bool}

law active_leases_prevent_stop:
  for +c: K.ClientProbe
  {K.watchdog_should_stop(True{}, K.LspActive{}, c) == False{} : Bool}

law unknown_leases_prevent_stop:
  for +c: K.ClientProbe
  {K.watchdog_should_stop(True{}, K.LspUnknown{}, c) == False{} : Bool}

law unverified_server_never_stopped:
  for +l: K.LeaseProbe
  for +c: K.ClientProbe
  {K.watchdog_should_stop(False{}, l, c) == False{} : Bool}

law idle_verified_server_stops:
  {K.watchdog_should_stop(True{}, K.LspZero{}, K.CpNone{}) == True{} : Bool}

# lsof probe classification laws (tolerate benign mount warnings on stderr; fail safe on errors or invalid output)
law lsof_other_exit_is_unknown:
  for +out: K.LsofStdout
  for +err: K.LsofStderr
  {K.lsof_client_probe(K.LeOther{}, out, err) == K.CpUnknown{} : K.ClientProbe}

law lsof_stderr_error_is_unknown:
  for +code: K.LsofExit
  for +out: K.LsofStdout
  {K.lsof_client_probe(code, out, K.LsError{}) == K.CpUnknown{} : K.ClientProbe}

law lsof_invalid_stdout_is_unknown:
  for +code: K.LsofExit
  for +err: K.LsofStderr
  {K.lsof_client_probe(code, K.LoInvalid{}, err) == K.CpUnknown{} : K.ClientProbe}

law lsof_exit_one_empty_warning_is_none:
  {K.lsof_client_probe(K.LeOne{}, K.LoEmpty{}, K.LsWarningOnly{}) == K.CpNone{} : K.ClientProbe}

law lsof_exit_one_empty_clean_is_none:
  {K.lsof_client_probe(K.LeOne{}, K.LoEmpty{}, K.LsClean{}) == K.CpNone{} : K.ClientProbe}

law lsof_exit_zero_empty_clean_is_none:
  {K.lsof_client_probe(K.LeZero{}, K.LoEmpty{}, K.LsClean{}) == K.CpNone{} : K.ClientProbe}

law lsof_entries_clean_is_active:
  {K.lsof_client_probe(K.LeZero{}, K.LoEntries{}, K.LsClean{}) == K.CpActive{} : K.ClientProbe}

law lsof_entries_with_warning_is_active:
  {K.lsof_client_probe(K.LeOne{}, K.LoEntries{}, K.LsWarningOnly{}) == K.CpActive{} : K.ClientProbe}

# Model ID matching laws (reject arbitrary substrings; allow exact, repo, and canonical quantised IDs on ds4/splash)
law model_id_rejects_substring_only_match:
  for +b: K.Backend
  {K.model_id_matches(b, K.MidSubstringOnly{}) == False{} : Bool}

law model_id_rejects_none:
  for +b: K.Backend
  {K.model_id_matches(b, K.MidNone{}) == False{} : Bool}

law basalt_requires_exact_case_model_id:
  {K.model_id_matches(K.BkBasalt{}, K.MidExactFold{}) == False{} : Bool}

law basalt_rejects_quantized_model_id:
  {K.model_id_matches(K.BkBasalt{}, K.MidQuantized{}) == False{} : Bool}

law yasakani_rejects_quantized_model_id:
  {K.model_id_matches(K.BkYasakani{}, K.MidQuantized{}) == False{} : Bool}

law exact_case_model_id_always_matches:
  for +b: K.Backend
  {K.model_id_matches(b, K.MidExactCase{}) == True{} : Bool}

law ds4_accepts_repo_model_id:
  {K.model_id_matches(K.BkDs4{}, K.MidExactRepo{}) == True{} : Bool}

law ds4_accepts_quantized_model_id:
  {K.model_id_matches(K.BkDs4{}, K.MidQuantized{}) == True{} : Bool}

law splash_accepts_repo_model_id:
  {K.model_id_matches(K.BkSplash{}, K.MidExactRepo{}) == True{} : Bool}

law splash_accepts_quantized_model_id:
  {K.model_id_matches(K.BkSplash{}, K.MidQuantized{}) == True{} : Bool}

# Lease entry validation laws (strict JSON, filename PID parity, boolean uses flag, TTL, identity)
law lease_rejects_invalid_json:
  for +fp: Bool
  for +u: Bool
  for +f: Bool
  for +id: Bool
  {K.lease_entry_valid(False{}, fp, u, f, id) == False{} : Bool}

law lease_rejects_filename_pid_mismatch:
  for +j: Bool
  for +u: Bool
  for +f: Bool
  for +id: Bool
  {K.lease_entry_valid(j, False{}, u, f, id) == False{} : Bool}

law lease_rejects_inactive_uses_flag:
  for +j: Bool
  for +fp: Bool
  for +f: Bool
  for +id: Bool
  {K.lease_entry_valid(j, fp, False{}, f, id) == False{} : Bool}

law lease_rejects_stale_mtime:
  for +j: Bool
  for +fp: Bool
  for +u: Bool
  for +id: Bool
  {K.lease_entry_valid(j, fp, u, False{}, id) == False{} : Bool}

law lease_rejects_unverified_identity:
  for +j: Bool
  for +fp: Bool
  for +u: Bool
  for +f: Bool
  {K.lease_entry_valid(j, fp, u, f, False{}) == False{} : Bool}

law lease_accepts_valid_entry:
  {K.lease_entry_valid(True{}, True{}, True{}, True{}, True{}) == True{} : Bool}

# Running watchdog argv matching laws (require exact shell and script/dir arguments)
law watchdog_args_rejects_wrong_shell:
  for +inv: Bool
  {K.watchdog_args_match(False{}, inv) == False{} : Bool}

law watchdog_args_rejects_substring_invocation:
  {K.watchdog_args_match(True{}, False{}) == False{} : Bool}

law watchdog_args_accepts_exact_invocation:
  {K.watchdog_args_match(True{}, True{}) == True{} : Bool}

# Launcher CLI help option matching laws
law cli_option_rejects_substring_only:
  {K.cli_option_matches(K.OmSubstringOnly{}) == False{} : Bool}

law cli_option_rejects_none:
  {K.cli_option_matches(K.OmNone{}) == False{} : Bool}

law cli_option_accepts_exact_token:
  {K.cli_option_matches(K.OmExactToken{}) == True{} : Bool}
