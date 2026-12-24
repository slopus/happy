import SyncProofs

/-! Prints the axioms each main theorem rests on. `check.sh` fails on
anything beyond Lean's `propext`, `Classical.choice` and `Quot.sound`
(an unfinished proof shows `sorryAx`). -/

open SyncProofs

#print axioms Versions.applied_only_on_its_base
#print axioms Versions.old_news_is_free
#print axioms Versions.after_monotone
#print axioms Versions.no_read_means_current
#print axioms Versions.merge_all
#print axioms Versions.Chain.reread_iff_missed
#print axioms Versions.Chain.applied_iff_next
#print axioms Versions.Chain.step_monotone
#print axioms Versions.Chain.in_order_never_rereads
#print axioms Refresh.inv_step
#print axioms Refresh.quiet_is_current
#print axioms Refresh.resume_is_current
#print axioms Refresh.reads_le
#print axioms Refresh.no_staleness_no_reads
#print axioms Refresh.reads_count_raises
#print axioms Refresh.dropped_never_moves
#print axioms Refresh.merged_keeps_up
#print axioms Refresh.merged_turn_is_the_loop
#print axioms Delta.grow_merges
#print axioms Delta.grow_gives_up_iff_gap
#print axioms Delta.replay_is_free
#print axioms Stream.Server.apply_range
#print axioms Stream.Server.run_ok
#print axioms Stream.Server.shows_what_the_computer_had
#print axioms Stream.lost_delta_is_held
#print axioms Stream.offset_only_can_splice
#print axioms Stream.Server.streamed_never_goes_back
#print axioms Stream.stale_partial_is_dropped
#print axioms Stream.deleted_stays
#print axioms Stream.deleted_never_shows
#print axioms Stream.created_after_deletion
#print axioms Stream.later_read_restores
#print axioms Stream.Server.final_is_kept
#print axioms Stream.Server.converges_when_delivered
#print axioms Stream.Server.converges_after_reread
#print axioms Cursor.fresh_cursor_taken
#print axioms Cursor.reconnect_then_resumes
#print axioms Cursor.frames_keep_resuming
#print axioms Cursor.at_most_one_gap
#print axioms Cursor.max_policy_loops
#print axioms Cursor.reset_skips_nothing
#print axioms Cursor.ordered_keeps_cover
