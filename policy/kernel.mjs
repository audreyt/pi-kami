function word_to_u32(w) {
  let x = 0;
  for (let i = 0; w.$ === "WCon"; i++) {
    x |= Number(w.head) << i;
    w = w.tail;
  }
  return x >>> 0;
}

function u32_to_word(x) {
  let w = {$: "WNil"};
  for (let i = 31; i >= 0; i--) {
    w = {$: "WCon", head: ((x >>> i) & 1) === 1, tail: w};
  }
  return w;
}

function cmp_new(a, b) {
  return {$: a < b ? "LT" : a === b ? "EQ" : "GT"};
}

function tup_new(a, b) {
  return {$: "Tuple", fst: a, snd: b};
}

function nat_divmod(a, b) {
  return tup_new(b && Math.trunc(a / b), b ? a % b : a);
}

function nat_chk(n) {
  if (n > 281474976710655) {
    throw "bend: a Nat past the largest immediate 2^48-1";
  }
  return n;
}

function nat_in(n) {
  if (!Number.isInteger(n) || n < 0 || n > 2 ** 53) {
    throw "bend: expected a Nat host number: an integer from 0 to 2^53";
  }
  return n;
}

function f32_show(x) {
  let s = "nan";
  for (let p = 1; x === x && p <= 9 && f32_round(s) !== x; p += 1) {
    s = String(Number(x.toExponential(p - 1)));
  }
  return (Object.is(x, -0) ? "-0" : s).replace("Infinity", "inf");
}

function f32_bits(x) {
  return new Uint32Array(new Float32Array([x]).buffer)[0];
}

function f32_from_bits(u) {
  return new Float32Array(new Uint32Array([u]).buffer)[0];
}

function f32_read(s) {
  const re = /^[\t\n\v\f\r ]*[+-]?((\d+(?:\.\d*)?|\.\d+)(e[+-]?\d+)?|inf(inity)?|nan)$/i;
  return re.test(s) ? {$: "Some", value: f32_round(
    s.replace(/inf\w*/i, "Infinity"))} : {$: "None"};
}

const f32_round = function f32_round(s) {
  const d = Number(s);
  const a = Math.abs(d);
  const f = Math.fround(a);
  const g = 2 * a - Math.min(f, 2 ** 128);
  if (g === f || Math.fround(g) !== g || g === Infinity) {
    return Math.sign(d) * f;
  }
  let k = 0;
  while (a * 2 ** k % 1 !== 0) {
    k += 1;
  }
  const [, i, r, e] = /(\d*)\.?(\d*)(?:e([+-]?\d+))?$/i.exec(s);
  const n = Number(e ?? 0) - r.length;
  const x = BigInt(i + r) * 2n ** BigInt(k) * 10n ** BigInt(Math.max(n, 0));
  const y = BigInt(a * 2 ** k) * 10n ** BigInt(Math.max(-n, 0));
  return Math.sign(d) * (x === y || x > y !== g > f ? f : g);
};

const char_new = function char_new(c) {
  return c < 55296 ? String.fromCharCode(c) : c >= 57344 && c <= 1114111 ? String.fromCodePoint(c) : String.fromCharCode(56320, c >>> 22, c >>> 11 & 2047, c & 2047);
};

function char_len(s, at = 0) {
  const c = s.codePointAt(at);
  return c === 0xDC00 ? 4 : c > 0xFFFF ? 2 : 1;
}

function char_code(s) {
  return s.length < 4 ? s.codePointAt(0)
    : (s.charCodeAt(1) << 22 | s.charCodeAt(2) << 11 | s.charCodeAt(3)) >>> 0;
}

function string_contains(s, p) {
  // A match starts at a Char, not inside a packed U32 code.
  for (let at = 0; at <= s.length; at += char_len(s, at)) {
    if (s.startsWith(p, at)) {
      return true;
    }
  }
  return false;
}

function str_out(s) {
  return s.replace(/\uDC00[^]{3}/gu, "\uFFFD");
}

function str_in(s) {
  return s.replace(/\p{Cs}/gu, "\uFFFD");
}

// Array
// =====

function array_new(d, v, lgs) {
  if (d > 31 - lgs) {
    throw "bend: an array past the deepest block class 31 (depth + log2 words per cell)";
  }
  return Array(2 ** d).fill(v);
}

function array_node(a, b) {
  if (a.length !== b.length) {
    throw "bend: runtime fail-stop";
  }
  return a.concat(b);
}

function array_swap(a, i, v) {
  const old = a[i &= a.length - 1];
  a[i] = v;
  return tup_new(a, old);
}

// Run
// ===

function run_tail(f, x) {
  return {$: "$JMP", f: f.j?.f === f ? f.j : f, x};
}

function run_clo(j) {
  const f = (x) => run_loop(j(x));
  f.j = j;
  j.f = f;
  return f;
}

function run_loop(r) {
  while (r !== null && typeof r === "object" && r.$ === "$JMP") {
    r = r.f(r.x);
  }
  return r;
}

function run_lib(f, n) {
  return (...a) => a.length < n ? run_lib((...b) => f(...a, ...b), n - a.length)
    : run_loop(f(...a));
}

// Effect
// ======

const $0eff = Object.create(null);
const io_file_append = new Set();

function io_eff(k, run) {
  if (arguments.length > 2) {
    throw new Error("bend: " + k + " takes no need: an effect that waits parks itself");
  }
  if (k in $0eff) {
    throw new Error("bend: two effects register " + k);
  }
  $0eff[k] = run;
}
// Program
// =======

function $first_tri(_a_0, _b_0) {
  if (_a_0.$ === "TfUnset") {
    return _b_0;
  } else if (_a_0.$ === "TfOff") {
    return {$: "TfOff"};
  } else {
    return {$: "TfOn"};
  }
}

function $tri_on(_f_0) {
  if (_f_0.$ === "TfOn") {
    return true;
  } else if (_f_0.$ === "TfOff") {
    return false;
  } else {
    return false;
  }
}

function $allow_external(_b_0, _ds4_ext_0, _splash_ext_0, _yskn_ext_0, _global_ext_0) {
  if (_b_0.$ === "BkBasalt") {
    return true;
  } else if (_b_0.$ === "BkYasakani") {
    return $tri_on($$first_tri(_yskn_ext_0, _global_ext_0));
  } else if (_b_0.$ === "BkSplash") {
    return $tri_on($$first_tri(_splash_ext_0, _global_ext_0));
  } else {
    return $tri_on($$first_tri(_ds4_ext_0, $$first_tri(_splash_ext_0, _global_ext_0)));
  }
}

function $allow_unpinned(_b_0, _ds4_unp_0, _splash_unp_0) {
  if (_b_0.$ === "BkDs4") {
    return $tri_on($$first_tri(_ds4_unp_0, _splash_unp_0));
  } else if (_b_0.$ === "BkSplash") {
    return $tri_on(_splash_unp_0);
  } else if (_b_0.$ === "BkYasakani") {
    return false;
  } else {
    return false;
  }
}

function $payload_seed_action(_reproducible_0, _is_object_0, _kind_0) {
  if (!_reproducible_0) {
    return {$: "SaLeave"};
  } else {
    if (!_is_object_0) {
      return {$: "SaLeave"};
    } else {
      if (_kind_0.$ === "SkOptOutNum") {
        return {$: "SaLeave"};
      } else if (_kind_0.$ === "SkPosSafeNum") {
        return {$: "SaLeave"};
      } else if (_kind_0.$ === "SkOptOutStr") {
        return {$: "SaNormalize"};
      } else if (_kind_0.$ === "SkPosSafeStr") {
        return {$: "SaNormalize"};
      } else if (_kind_0.$ === "SkMissing") {
        return {$: "SaSetDefault"};
      } else if (_kind_0.$ === "SkInvalid") {
        return {$: "SaSetDefault"};
      } else {
        return {$: "SaSetDefault"};
      }
    }
  }
}

function $process_identity_matches(_pid_ok_0, _managed_ok_0, _recorded_known_0, _live_known_0, _starts_equal_0) {
  if (!_pid_ok_0) {
    return false;
  } else {
    if (!_managed_ok_0) {
      return false;
    } else {
      if (!_recorded_known_0) {
        return false;
      } else {
        if (!_live_known_0) {
          return false;
        } else {
          return _starts_equal_0;
        }
      }
    }
  }
}

function $ready_timeout_action(_kind_0) {
  if (_kind_0.$ === "TkPosSafeInt") {
    return {$: "TaUseParsed"};
  } else if (_kind_0.$ === "TkEmpty") {
    return {$: "TaDefault"};
  } else {
    return {$: "TaDefault"};
  }
}

function $managed_port_owned(_lp_0) {
  if (_lp_0.$ === "LpOwned") {
    return true;
  } else if (_lp_0.$ === "LpEmpty") {
    return false;
  } else if (_lp_0.$ === "LpForeign") {
    return false;
  } else {
    return false;
  }
}

function $managed_session_healthy(_probe_ok_0, _state_ok_0, _lp_0) {
  if (!_probe_ok_0) {
    return false;
  } else {
    if (!_state_ok_0) {
      return false;
    } else {
      return $managed_port_owned(_lp_0);
    }
  }
}

function $watchdog_server_matches(_pid_ok_0, _managed_ok_0, _recorded_known_0, _live_known_0, _starts_equal_0, _args_hint_0) {
  if (!_recorded_known_0) {
    return false;
  } else {
    return $process_identity_matches(_pid_ok_0, _managed_ok_0, true, _live_known_0, _starts_equal_0);
  }
}

function $watchdog_should_stop(_server_verified_0, _leases_0, _clients_0) {
  if (!_server_verified_0) {
    return false;
  } else {
    if (_leases_0.$ === "LspActive") {
      return false;
    } else if (_leases_0.$ === "LspUnknown") {
      return false;
    } else {
      if (_clients_0.$ === "CpNone") {
        return true;
      } else if (_clients_0.$ === "CpActive") {
        return false;
      } else {
        return false;
      }
    }
  }
}

function $lsof_stdout_to_clients(_out_0) {
  if (_out_0.$ === "LoEmpty") {
    return {$: "CpNone"};
  } else if (_out_0.$ === "LoEntries") {
    return {$: "CpActive"};
  } else {
    return {$: "CpUnknown"};
  }
}

function $lsof_client_probe(_code_0, _out_0, _err_0) {
  if (_code_0.$ === "LeOther") {
    return {$: "CpUnknown"};
  } else if (_code_0.$ === "LeZero") {
    if (_err_0.$ === "LsError") {
      return {$: "CpUnknown"};
    } else if (_err_0.$ === "LsClean") {
      return $lsof_stdout_to_clients(_out_0);
    } else {
      return $lsof_stdout_to_clients(_out_0);
    }
  } else {
    if (_err_0.$ === "LsError") {
      return {$: "CpUnknown"};
    } else if (_err_0.$ === "LsClean") {
      return $lsof_stdout_to_clients(_out_0);
    } else {
      return $lsof_stdout_to_clients(_out_0);
    }
  }
}

function $model_id_matches(_b_0, _m_0) {
  if (_b_0.$ === "BkBasalt") {
    if (_m_0.$ === "MidExactCase") {
      return true;
    } else if (_m_0.$ === "MidExactFold") {
      return false;
    } else if (_m_0.$ === "MidExactRepo") {
      return false;
    } else if (_m_0.$ === "MidQuantized") {
      return false;
    } else if (_m_0.$ === "MidSubstringOnly") {
      return false;
    } else {
      return false;
    }
  } else if (_b_0.$ === "BkYasakani") {
    if (_m_0.$ === "MidExactCase") {
      return true;
    } else if (_m_0.$ === "MidExactFold") {
      return true;
    } else if (_m_0.$ === "MidExactRepo") {
      return false;
    } else if (_m_0.$ === "MidQuantized") {
      return false;
    } else if (_m_0.$ === "MidSubstringOnly") {
      return false;
    } else {
      return false;
    }
  } else if (_b_0.$ === "BkDs4") {
    if (_m_0.$ === "MidExactCase") {
      return true;
    } else if (_m_0.$ === "MidExactFold") {
      return true;
    } else if (_m_0.$ === "MidExactRepo") {
      return true;
    } else if (_m_0.$ === "MidQuantized") {
      return true;
    } else if (_m_0.$ === "MidSubstringOnly") {
      return false;
    } else {
      return false;
    }
  } else {
    if (_m_0.$ === "MidExactCase") {
      return true;
    } else if (_m_0.$ === "MidExactFold") {
      return true;
    } else if (_m_0.$ === "MidExactRepo") {
      return true;
    } else if (_m_0.$ === "MidQuantized") {
      return true;
    } else if (_m_0.$ === "MidSubstringOnly") {
      return false;
    } else {
      return false;
    }
  }
}

function $lease_entry_valid(_json_ok_0, _filename_pid_matches_0, _uses_server_0, _fresh_0, _identity_ok_0) {
  if (!_json_ok_0) {
    return false;
  } else {
    if (!_filename_pid_matches_0) {
      return false;
    } else {
      if (!_uses_server_0) {
        return false;
      } else {
        if (!_fresh_0) {
          return false;
        } else {
          return _identity_ok_0;
        }
      }
    }
  }
}

function $watchdog_args_match(_shell_ok_0, _invocation_exact_0) {
  if (!_shell_ok_0) {
    return false;
  } else {
    return _invocation_exact_0;
  }
}

function $cli_option_matches(_m_0) {
  if (_m_0.$ === "OmExactToken") {
    return true;
  } else if (_m_0.$ === "OmSubstringOnly") {
    return false;
  } else {
    return false;
  }
}

function $dec_backend(_n_0) {
  if (_n_0 == 0) {
    return {$: "BkDs4"};
  } else if (_n_0 == 1) {
    return {$: "BkSplash"};
  } else if (_n_0 == 2) {
    return {$: "BkYasakani"};
  } else {
    return {$: "BkBasalt"};
  }
}

function $dec_tri(_n_0) {
  if (_n_0 == 0) {
    return {$: "TfUnset"};
  } else if (_n_0 == 1) {
    return {$: "TfOff"};
  } else {
    return {$: "TfOn"};
  }
}

function $dec_seed_kind(_n_0) {
  if (_n_0 == 0) {
    return {$: "SkMissing"};
  } else if (_n_0 == 1) {
    return {$: "SkInvalid"};
  } else if (_n_0 == 2) {
    return {$: "SkNonPositive"};
  } else if (_n_0 == 3) {
    return {$: "SkOptOutNum"};
  } else if (_n_0 == 4) {
    return {$: "SkOptOutStr"};
  } else if (_n_0 == 5) {
    return {$: "SkPosSafeNum"};
  } else {
    return {$: "SkPosSafeStr"};
  }
}

function $enc_seed_action(_a_0) {
  if (_a_0.$ === "SaLeave") {
    return 0;
  } else if (_a_0.$ === "SaSetDefault") {
    return 1;
  } else {
    return 2;
  }
}

function $dec_timeout_kind(_n_0) {
  if (_n_0 == 0) {
    return {$: "TkEmpty"};
  } else if (_n_0 == 1) {
    return {$: "TkPosSafeInt"};
  } else {
    return {$: "TkInvalid"};
  }
}

function $enc_timeout_action(_a_0) {
  if (_a_0.$ === "TaDefault") {
    return 0;
  } else {
    return 1;
  }
}

function $probe_allow_external(_b_0, _d_0, _s_0, _y_0, _g_0) {
  return $allow_external($$dec_backend(_b_0), $$dec_tri(_d_0), $$dec_tri(_s_0), $$dec_tri(_y_0), $$dec_tri(_g_0));
}

function $probe_allow_unpinned(_b_0, _d_0, _s_0) {
  return $allow_unpinned($$dec_backend(_b_0), $$dec_tri(_d_0), $$dec_tri(_s_0));
}

function $probe_seed_action(_reproducible_0, _is_object_0, _kind_0) {
  return $enc_seed_action($$payload_seed_action(_reproducible_0, _is_object_0, $$dec_seed_kind(_kind_0)));
}

function $probe_timeout_action(_kind_0) {
  return $enc_timeout_action($$ready_timeout_action($$dec_timeout_kind(_kind_0)));
}

function $dec_listener_probe(_n_0) {
  if (_n_0 == 0) {
    return {$: "LpUnknown"};
  } else if (_n_0 == 1) {
    return {$: "LpEmpty"};
  } else if (_n_0 == 2) {
    return {$: "LpOwned"};
  } else {
    return {$: "LpForeign"};
  }
}

function $probe_managed_port_owned(_lp_0) {
  return $managed_port_owned($$dec_listener_probe(_lp_0));
}

function $probe_managed_session_healthy(_probe_ok_0, _state_ok_0, _lp_0) {
  return $managed_session_healthy(_probe_ok_0, _state_ok_0, $$dec_listener_probe(_lp_0));
}

function $dec_lease_probe(_n_0) {
  if (_n_0 == 0) {
    return {$: "LspZero"};
  } else if (_n_0 == 1) {
    return {$: "LspActive"};
  } else {
    return {$: "LspUnknown"};
  }
}

function $dec_client_probe(_n_0) {
  if (_n_0 == 0) {
    return {$: "CpNone"};
  } else if (_n_0 == 1) {
    return {$: "CpActive"};
  } else {
    return {$: "CpUnknown"};
  }
}

function $probe_watchdog_should_stop(_server_verified_0, _leases_0, _clients_0) {
  return $watchdog_should_stop(_server_verified_0, $$dec_lease_probe(_leases_0), $$dec_client_probe(_clients_0));
}

function $dec_lsof_exit(_n_0) {
  if (_n_0 == 0) {
    return {$: "LeZero"};
  } else if (_n_0 == 1) {
    return {$: "LeOne"};
  } else {
    return {$: "LeOther"};
  }
}

function $dec_lsof_stdout(_n_0) {
  if (_n_0 == 0) {
    return {$: "LoEmpty"};
  } else if (_n_0 == 1) {
    return {$: "LoEntries"};
  } else {
    return {$: "LoInvalid"};
  }
}

function $dec_lsof_stderr(_n_0) {
  if (_n_0 == 0) {
    return {$: "LsClean"};
  } else if (_n_0 == 1) {
    return {$: "LsWarningOnly"};
  } else {
    return {$: "LsError"};
  }
}

function $enc_client_probe(_c_0) {
  if (_c_0.$ === "CpNone") {
    return 0;
  } else if (_c_0.$ === "CpActive") {
    return 1;
  } else {
    return 2;
  }
}

function $probe_lsof_client_probe(_code_0, _out_0, _err_0) {
  return $enc_client_probe($$lsof_client_probe($$dec_lsof_exit(_code_0), $$dec_lsof_stdout(_out_0), $$dec_lsof_stderr(_err_0)));
}

function $dec_model_id_match(_n_0) {
  if (_n_0 == 0) {
    return {$: "MidNone"};
  } else if (_n_0 == 1) {
    return {$: "MidExactCase"};
  } else if (_n_0 == 2) {
    return {$: "MidExactFold"};
  } else if (_n_0 == 3) {
    return {$: "MidExactRepo"};
  } else if (_n_0 == 4) {
    return {$: "MidQuantized"};
  } else {
    return {$: "MidSubstringOnly"};
  }
}

function $probe_model_id_matches(_b_0, _m_0) {
  return $model_id_matches($$dec_backend(_b_0), $$dec_model_id_match(_m_0));
}

function $dec_option_match(_n_0) {
  if (_n_0 == 0) {
    return {$: "OmNone"};
  } else if (_n_0 == 1) {
    return {$: "OmExactToken"};
  } else {
    return {$: "OmSubstringOnly"};
  }
}

function $probe_cli_option_matches(_m_0) {
  return $cli_option_matches($$dec_option_match(_m_0));
}

const $$first_tri = $first_tri;
const $$dec_backend = $dec_backend;
const $$dec_tri = $dec_tri;
const $$dec_seed_kind = $dec_seed_kind;
const $$payload_seed_action = $payload_seed_action;
const $$dec_timeout_kind = $dec_timeout_kind;
const $$ready_timeout_action = $ready_timeout_action;
const $$dec_listener_probe = $dec_listener_probe;
const $$dec_lease_probe = $dec_lease_probe;
const $$dec_client_probe = $dec_client_probe;
const $$dec_lsof_exit = $dec_lsof_exit;
const $$dec_lsof_stdout = $dec_lsof_stdout;
const $$dec_lsof_stderr = $dec_lsof_stderr;
const $$lsof_client_probe = $lsof_client_probe;
const $$dec_model_id_match = $dec_model_id_match;
const $$dec_option_match = $dec_option_match;export default {
  "first_tri": run_lib((a0,a1) => run_loop($first_tri(a0,a1)), 2),
  "tri_on": run_lib((a0) => run_loop($tri_on(a0)), 1),
  "allow_external": run_lib((a0,a1,a2,a3,a4) => run_loop($allow_external(a0,a1,a2,a3,a4)), 5),
  "allow_unpinned": run_lib((a0,a1,a2) => run_loop($allow_unpinned(a0,a1,a2)), 3),
  "payload_seed_action": run_lib((a0,a1,a2) => run_loop($payload_seed_action(a0,a1,a2)), 3),
  "process_identity_matches": run_lib((a0,a1,a2,a3,a4) => run_loop($process_identity_matches(a0,a1,a2,a3,a4)), 5),
  "ready_timeout_action": run_lib((a0) => run_loop($ready_timeout_action(a0)), 1),
  "managed_port_owned": run_lib((a0) => run_loop($managed_port_owned(a0)), 1),
  "managed_session_healthy": run_lib((a0,a1,a2) => run_loop($managed_session_healthy(a0,a1,a2)), 3),
  "watchdog_server_matches": run_lib((a0,a1,a2,a3,a4,a5) => run_loop($watchdog_server_matches(a0,a1,a2,a3,a4,a5)), 6),
  "watchdog_should_stop": run_lib((a0,a1,a2) => run_loop($watchdog_should_stop(a0,a1,a2)), 3),
  "lsof_stdout_to_clients": run_lib((a0) => run_loop($lsof_stdout_to_clients(a0)), 1),
  "lsof_client_probe": run_lib((a0,a1,a2) => run_loop($lsof_client_probe(a0,a1,a2)), 3),
  "model_id_matches": run_lib((a0,a1) => run_loop($model_id_matches(a0,a1)), 2),
  "lease_entry_valid": run_lib((a0,a1,a2,a3,a4) => run_loop($lease_entry_valid(a0,a1,a2,a3,a4)), 5),
  "watchdog_args_match": run_lib((a0,a1) => run_loop($watchdog_args_match(a0,a1)), 2),
  "cli_option_matches": run_lib((a0) => run_loop($cli_option_matches(a0)), 1),
  "dec_backend": run_lib((a0) => run_loop($dec_backend(nat_in(a0))), 1),
  "dec_tri": run_lib((a0) => run_loop($dec_tri(nat_in(a0))), 1),
  "dec_seed_kind": run_lib((a0) => run_loop($dec_seed_kind(nat_in(a0))), 1),
  "enc_seed_action": run_lib((a0) => run_loop($enc_seed_action(a0)), 1),
  "dec_timeout_kind": run_lib((a0) => run_loop($dec_timeout_kind(nat_in(a0))), 1),
  "enc_timeout_action": run_lib((a0) => run_loop($enc_timeout_action(a0)), 1),
  "probe_allow_external": run_lib((a0,a1,a2,a3,a4) => run_loop($probe_allow_external(nat_in(a0),nat_in(a1),nat_in(a2),nat_in(a3),nat_in(a4))), 5),
  "probe_allow_unpinned": run_lib((a0,a1,a2) => run_loop($probe_allow_unpinned(nat_in(a0),nat_in(a1),nat_in(a2))), 3),
  "probe_seed_action": run_lib((a0,a1,a2) => run_loop($probe_seed_action(a0,a1,nat_in(a2))), 3),
  "probe_timeout_action": run_lib((a0) => run_loop($probe_timeout_action(nat_in(a0))), 1),
  "dec_listener_probe": run_lib((a0) => run_loop($dec_listener_probe(nat_in(a0))), 1),
  "probe_managed_port_owned": run_lib((a0) => run_loop($probe_managed_port_owned(nat_in(a0))), 1),
  "probe_managed_session_healthy": run_lib((a0,a1,a2) => run_loop($probe_managed_session_healthy(a0,a1,nat_in(a2))), 3),
  "dec_lease_probe": run_lib((a0) => run_loop($dec_lease_probe(nat_in(a0))), 1),
  "dec_client_probe": run_lib((a0) => run_loop($dec_client_probe(nat_in(a0))), 1),
  "probe_watchdog_should_stop": run_lib((a0,a1,a2) => run_loop($probe_watchdog_should_stop(a0,nat_in(a1),nat_in(a2))), 3),
  "dec_lsof_exit": run_lib((a0) => run_loop($dec_lsof_exit(nat_in(a0))), 1),
  "dec_lsof_stdout": run_lib((a0) => run_loop($dec_lsof_stdout(nat_in(a0))), 1),
  "dec_lsof_stderr": run_lib((a0) => run_loop($dec_lsof_stderr(nat_in(a0))), 1),
  "enc_client_probe": run_lib((a0) => run_loop($enc_client_probe(a0)), 1),
  "probe_lsof_client_probe": run_lib((a0,a1,a2) => run_loop($probe_lsof_client_probe(nat_in(a0),nat_in(a1),nat_in(a2))), 3),
  "dec_model_id_match": run_lib((a0) => run_loop($dec_model_id_match(nat_in(a0))), 1),
  "probe_model_id_matches": run_lib((a0,a1) => run_loop($probe_model_id_matches(nat_in(a0),nat_in(a1))), 2),
  "dec_option_match": run_lib((a0) => run_loop($dec_option_match(nat_in(a0))), 1),
  "probe_cli_option_matches": run_lib((a0) => run_loop($probe_cli_option_matches(nat_in(a0))), 1),
};
