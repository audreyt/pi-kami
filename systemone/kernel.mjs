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

function $pick_ds4_then_splash(_ds4_0, _splash_0) {
  if (_ds4_0.$ === "PsValid") {
    return {$: "PcUseDs4"};
  } else if (_ds4_0.$ === "PsInvalid") {
    return {$: "PcRejectDs4"};
  } else {
    if (_splash_0.$ === "PsValid") {
      return {$: "PcUseSplash"};
    } else if (_splash_0.$ === "PsInvalid") {
      return {$: "PcRejectSplash"};
    } else {
      return {$: "PcDefaultMain"};
    }
  }
}

function $pick_splash_then_ds4(_splash_0, _ds4_0) {
  if (_splash_0.$ === "PsValid") {
    return {$: "PcUseSplash"};
  } else if (_splash_0.$ === "PsInvalid") {
    return {$: "PcRejectSplash"};
  } else {
    if (_ds4_0.$ === "PsValid") {
      return {$: "PcUseDs4"};
    } else if (_ds4_0.$ === "PsInvalid") {
      return {$: "PcRejectDs4"};
    } else {
      return {$: "PcDefaultMain"};
    }
  }
}

function $pick_yasakani_chain(_yasakani_0, _ds4_0, _splash_0) {
  if (_yasakani_0.$ === "PsValid") {
    return {$: "PcUseYasakani"};
  } else if (_yasakani_0.$ === "PsInvalid") {
    return {$: "PcRejectYasakani"};
  } else {
    return $pick_ds4_then_splash(_ds4_0, _splash_0);
  }
}

function $pick_port(_backend_0, _basalt_0, _yasakani_0, _ds4_0, _splash_0) {
  if (_backend_0.$ === "PbBasalt") {
    if (_basalt_0.$ === "PsValid") {
      return {$: "PcUseBasalt"};
    } else if (_basalt_0.$ === "PsInvalid") {
      return {$: "PcRejectBasalt"};
    } else {
      return {$: "PcDefaultBasalt"};
    }
  } else if (_backend_0.$ === "PbDs4") {
    return $pick_ds4_then_splash(_ds4_0, _splash_0);
  } else if (_backend_0.$ === "PbSplash") {
    return $pick_splash_then_ds4(_splash_0, _ds4_0);
  } else if (_backend_0.$ === "PbYasakani") {
    return $pick_yasakani_chain(_yasakani_0, _ds4_0, _splash_0);
  } else {
    return $pick_yasakani_chain(_yasakani_0, _ds4_0, _splash_0);
  }
}

function $scalar_span_ok(_value_is_string_0, _pair_shape_0, _ints_ok_0, _non_neg_0, _ordered_0, _in_bounds_0, _text_eq_0) {
  if (!_value_is_string_0) {
    return false;
  } else {
    if (!_pair_shape_0) {
      return false;
    } else {
      if (!_ints_ok_0) {
        return false;
      } else {
        if (!_non_neg_0) {
          return false;
        } else {
          if (!_ordered_0) {
            return false;
          } else {
            if (!_in_bounds_0) {
              return false;
            } else {
              return _text_eq_0;
            }
          }
        }
      }
    }
  }
}

function $list_span_outcome(_has_any_span_0, _arity_match_0, _all_present_0, _all_items_ok_0) {
  if (!_has_any_span_0) {
    return {$: "LsoNone"};
  } else {
    if (!_arity_match_0) {
      return {$: "LsoMismatch"};
    } else {
      if (!_all_present_0) {
        return {$: "LsoMismatch"};
      } else {
        if (!_all_items_ok_0) {
          return {$: "LsoMismatch"};
        } else {
          return {$: "LsoOk"};
        }
      }
    }
  }
}

function $should_hold(_threshold_active_0, _conf_0) {
  if (!_threshold_active_0) {
    return false;
  } else {
    if (_conf_0.$ === "CsMissing") {
      return false;
    } else if (_conf_0.$ === "CsNonFinite") {
      return true;
    } else if (_conf_0.$ === "CsBelow") {
      return true;
    } else {
      return false;
    }
  }
}

function $check_field_spec(_colon_ok_0, _name_ok_0, _type_ok_0, _duplicate_0) {
  if (!_colon_ok_0) {
    return {$: "FsrRejectSyntax"};
  } else {
    if (!_name_ok_0) {
      return {$: "FsrRejectSyntax"};
    } else {
      if (!_type_ok_0) {
        return {$: "FsrRejectType"};
      } else {
        if (_duplicate_0) {
          return {$: "FsrRejectDuplicate"};
        } else {
          return {$: "FsrAccept"};
        }
      }
    }
  }
}

function $span_source_valid(_has_state_text_0, _matches_caller_state_0) {
  if (!_has_state_text_0) {
    return true;
  } else {
    return _matches_caller_state_0;
  }
}

function $extract_result_ok(_all_spans_ok_0, _all_fields_present_0, _state_text_ok_0) {
  if (!_all_spans_ok_0) {
    return false;
  } else {
    if (!_all_fields_present_0) {
      return false;
    } else {
      return _state_text_ok_0;
    }
  }
}

function $decide_answer_ok(_shape_0) {
  if (_shape_0.$ === "DasValid") {
    return true;
  } else if (_shape_0.$ === "DasMissingKey") {
    return false;
  } else if (_shape_0.$ === "DasBadType") {
    return false;
  } else if (_shape_0.$ === "DasBadNoul") {
    return false;
  } else if (_shape_0.$ === "DasBadChoice") {
    return false;
  } else {
    return false;
  }
}

function $response_success_ok(_flag_0) {
  if (_flag_0.$ === "SfAbsent") {
    return true;
  } else if (_flag_0.$ === "SfTrue") {
    return true;
  } else if (_flag_0.$ === "SfFalse") {
    return false;
  } else {
    return false;
  }
}

function $url_port_allowed(_state_0) {
  if (_state_0.$ === "UpImplicit") {
    return true;
  } else if (_state_0.$ === "UpValid") {
    return true;
  } else {
    return false;
  }
}

function $dec_backend(_n_0) {
  if (_n_0 == 0) {
    return {$: "PbAuto"};
  } else if (_n_0 == 1) {
    return {$: "PbYasakani"};
  } else if (_n_0 == 2) {
    return {$: "PbDs4"};
  } else if (_n_0 == 3) {
    return {$: "PbSplash"};
  } else {
    return {$: "PbBasalt"};
  }
}

function $dec_slot(_n_0) {
  if (_n_0 == 0) {
    return {$: "PsUnset"};
  } else if (_n_0 == 1) {
    return {$: "PsValid"};
  } else {
    return {$: "PsInvalid"};
  }
}

function $enc_choice(_c_0) {
  if (_c_0.$ === "PcUseBasalt") {
    return 0;
  } else if (_c_0.$ === "PcUseYasakani") {
    return 1;
  } else if (_c_0.$ === "PcUseDs4") {
    return 2;
  } else if (_c_0.$ === "PcUseSplash") {
    return 3;
  } else if (_c_0.$ === "PcDefaultMain") {
    return 4;
  } else if (_c_0.$ === "PcDefaultBasalt") {
    return 5;
  } else if (_c_0.$ === "PcRejectBasalt") {
    return 6;
  } else if (_c_0.$ === "PcRejectYasakani") {
    return 7;
  } else if (_c_0.$ === "PcRejectDs4") {
    return 8;
  } else {
    return 9;
  }
}

function $probe_pick_port(_b_0, _ba_0, _y_0, _d_0, _s_0) {
  return $enc_choice($$pick_port($$dec_backend(_b_0), $$dec_slot(_ba_0), $$dec_slot(_y_0), $$dec_slot(_d_0), $$dec_slot(_s_0)));
}

function $enc_list_span(_o_0) {
  if (_o_0.$ === "LsoNone") {
    return 0;
  } else if (_o_0.$ === "LsoOk") {
    return 1;
  } else {
    return 2;
  }
}

function $probe_list_span(_has_any_0, _arity_0, _all_present_0, _items_ok_0) {
  return $enc_list_span($$list_span_outcome(_has_any_0, _arity_0, _all_present_0, _items_ok_0));
}

function $dec_conf(_n_0) {
  if (_n_0 == 0) {
    return {$: "CsMissing"};
  } else if (_n_0 == 1) {
    return {$: "CsNonFinite"};
  } else if (_n_0 == 2) {
    return {$: "CsBelow"};
  } else {
    return {$: "CsAtOrAbove"};
  }
}

function $probe_should_hold(_active_0, _conf_0) {
  return $should_hold(_active_0, $$dec_conf(_conf_0));
}

function $enc_field_spec(_r_0) {
  if (_r_0.$ === "FsrAccept") {
    return 0;
  } else if (_r_0.$ === "FsrRejectSyntax") {
    return 1;
  } else if (_r_0.$ === "FsrRejectType") {
    return 2;
  } else {
    return 3;
  }
}

function $probe_field_spec(_colon_ok_0, _name_ok_0, _type_ok_0, _dup_0) {
  return $enc_field_spec($$check_field_spec(_colon_ok_0, _name_ok_0, _type_ok_0, _dup_0));
}

function $dec_decide_shape(_n_0) {
  if (_n_0 == 0) {
    return {$: "DasValid"};
  } else if (_n_0 == 1) {
    return {$: "DasMissingKey"};
  } else if (_n_0 == 2) {
    return {$: "DasBadType"};
  } else if (_n_0 == 3) {
    return {$: "DasBadNoul"};
  } else if (_n_0 == 4) {
    return {$: "DasBadChoice"};
  } else {
    return {$: "DasBadScore"};
  }
}

function $probe_decide_answer_ok(_shape_0) {
  return $decide_answer_ok($$dec_decide_shape(_shape_0));
}

function $dec_success_flag(_n_0) {
  if (_n_0 == 0) {
    return {$: "SfAbsent"};
  } else if (_n_0 == 1) {
    return {$: "SfTrue"};
  } else if (_n_0 == 2) {
    return {$: "SfFalse"};
  } else {
    return {$: "SfOther"};
  }
}

function $probe_response_success_ok(_flag_0) {
  return $response_success_ok($$dec_success_flag(_flag_0));
}

function $dec_url_port(_n_0) {
  if (_n_0 == 0) {
    return {$: "UpImplicit"};
  } else if (_n_0 == 1) {
    return {$: "UpValid"};
  } else {
    return {$: "UpInvalid"};
  }
}

function $probe_url_port_allowed(_state_0) {
  return $url_port_allowed($$dec_url_port(_state_0));
}

const $$dec_backend = $dec_backend;
const $$dec_slot = $dec_slot;
const $$pick_port = $pick_port;
const $$list_span_outcome = $list_span_outcome;
const $$dec_conf = $dec_conf;
const $$check_field_spec = $check_field_spec;
const $$dec_decide_shape = $dec_decide_shape;
const $$dec_success_flag = $dec_success_flag;
const $$dec_url_port = $dec_url_port;export default {
  "pick_ds4_then_splash": run_lib((a0,a1) => run_loop($pick_ds4_then_splash(a0,a1)), 2),
  "pick_splash_then_ds4": run_lib((a0,a1) => run_loop($pick_splash_then_ds4(a0,a1)), 2),
  "pick_yasakani_chain": run_lib((a0,a1,a2) => run_loop($pick_yasakani_chain(a0,a1,a2)), 3),
  "pick_port": run_lib((a0,a1,a2,a3,a4) => run_loop($pick_port(a0,a1,a2,a3,a4)), 5),
  "scalar_span_ok": run_lib((a0,a1,a2,a3,a4,a5,a6) => run_loop($scalar_span_ok(a0,a1,a2,a3,a4,a5,a6)), 7),
  "list_span_outcome": run_lib((a0,a1,a2,a3) => run_loop($list_span_outcome(a0,a1,a2,a3)), 4),
  "should_hold": run_lib((a0,a1) => run_loop($should_hold(a0,a1)), 2),
  "check_field_spec": run_lib((a0,a1,a2,a3) => run_loop($check_field_spec(a0,a1,a2,a3)), 4),
  "span_source_valid": run_lib((a0,a1) => run_loop($span_source_valid(a0,a1)), 2),
  "extract_result_ok": run_lib((a0,a1,a2) => run_loop($extract_result_ok(a0,a1,a2)), 3),
  "decide_answer_ok": run_lib((a0) => run_loop($decide_answer_ok(a0)), 1),
  "response_success_ok": run_lib((a0) => run_loop($response_success_ok(a0)), 1),
  "url_port_allowed": run_lib((a0) => run_loop($url_port_allowed(a0)), 1),
  "dec_backend": run_lib((a0) => run_loop($dec_backend(nat_in(a0))), 1),
  "dec_slot": run_lib((a0) => run_loop($dec_slot(nat_in(a0))), 1),
  "enc_choice": run_lib((a0) => run_loop($enc_choice(a0)), 1),
  "probe_pick_port": run_lib((a0,a1,a2,a3,a4) => run_loop($probe_pick_port(nat_in(a0),nat_in(a1),nat_in(a2),nat_in(a3),nat_in(a4))), 5),
  "enc_list_span": run_lib((a0) => run_loop($enc_list_span(a0)), 1),
  "probe_list_span": run_lib((a0,a1,a2,a3) => run_loop($probe_list_span(a0,a1,a2,a3)), 4),
  "dec_conf": run_lib((a0) => run_loop($dec_conf(nat_in(a0))), 1),
  "probe_should_hold": run_lib((a0,a1) => run_loop($probe_should_hold(a0,nat_in(a1))), 2),
  "enc_field_spec": run_lib((a0) => run_loop($enc_field_spec(a0)), 1),
  "probe_field_spec": run_lib((a0,a1,a2,a3) => run_loop($probe_field_spec(a0,a1,a2,a3)), 4),
  "dec_decide_shape": run_lib((a0) => run_loop($dec_decide_shape(nat_in(a0))), 1),
  "probe_decide_answer_ok": run_lib((a0) => run_loop($probe_decide_answer_ok(nat_in(a0))), 1),
  "dec_success_flag": run_lib((a0) => run_loop($dec_success_flag(nat_in(a0))), 1),
  "probe_response_success_ok": run_lib((a0) => run_loop($probe_response_success_ok(nat_in(a0))), 1),
  "dec_url_port": run_lib((a0) => run_loop($dec_url_port(nat_in(a0))), 1),
  "probe_url_port_allowed": run_lib((a0) => run_loop($probe_url_port_allowed(nat_in(a0))), 1),
};
