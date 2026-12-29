import Base
import ./kernel.bend as K
import ./LAWS.bend as L

def L.invalid_size_hides_bar_and_eta(done, elapsed_ok, gained): {==}
def L.completed_hides_eta(elapsed_ok, gained): {==}
def L.subsecond_hides_eta(gained): {==}
def L.zero_gain_hides_eta(): {==}
def L.active_gained_over_one_second_shows_eta(): {==}
def L.completed_never_shows_remaining_hint(eq): {==}
def L.incomplete_equal_labels_show_remaining_hint(): {==}
def L.incomplete_distinct_labels_hide_remaining_hint(): {==}
def L.exact_eta_does_not_round_up(): {==}
def L.positive_remainder_rounds_up(): {==}
