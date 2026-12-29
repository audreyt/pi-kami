import Base
import ./kernel.bend as K

law invalid_size_hides_bar_and_eta:
  for +done: Bool
  for +elapsed_ok: Bool
  for +gained: Bool
  {K.progress_mode(False{}, done, elapsed_ok, gained) == K.PmUnknownSize{} : K.ProgressMode}

law completed_hides_eta:
  for +elapsed_ok: Bool
  for +gained: Bool
  {K.progress_mode(True{}, True{}, elapsed_ok, gained) == K.PmComplete{} : K.ProgressMode}

law subsecond_hides_eta:
  for +gained: Bool
  {K.progress_mode(True{}, False{}, False{}, gained) == K.PmActiveNoEta{} : K.ProgressMode}

law zero_gain_hides_eta:
  {K.progress_mode(True{}, False{}, True{}, False{}) == K.PmActiveNoEta{} : K.ProgressMode}

law active_gained_over_one_second_shows_eta:
  {K.progress_mode(True{}, False{}, True{}, True{}) == K.PmActiveWithEta{} : K.ProgressMode}

law completed_never_shows_remaining_hint:
  for +eq: Bool
  {K.show_remaining_hint(True{}, eq) == False{} : Bool}

law incomplete_equal_labels_show_remaining_hint:
  {K.show_remaining_hint(False{}, True{}) == True{} : Bool}

law incomplete_distinct_labels_hide_remaining_hint:
  {K.show_remaining_hint(False{}, False{}) == False{} : Bool}

law exact_eta_does_not_round_up:
  {K.eta_ceil_step(False{}) == K.CsExact{} : K.CeilStep}

law positive_remainder_rounds_up:
  {K.eta_ceil_step(True{}) == K.CsPlusOne{} : K.CeilStep}
