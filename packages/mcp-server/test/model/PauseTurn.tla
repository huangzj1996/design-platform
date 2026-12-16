---- MODULE PauseTurn ----
EXTENDS Naturals, FiniteSets
CONSTANT RevokeOnPause
VARIABLES limit, writer, step, live, pending, commits
vars == <<limit, writer, step, live, pending, commits>>

\* Separate grants for the same slot, plus an optional independent worker.
Init ==
  /\ limit \in 1..2 /\ writer = "turn" /\ step = "list"
  /\ live = IF limit = 1 THEN {"first"} ELSE {"first", "nav"}
  /\ pending = "none" /\ commits = {}

Pause ==
  /\ step = "list" /\ step' = "paused"
  /\ live' = IF RevokeOnPause THEN live \ {"first"} ELSE live
  /\ UNCHANGED <<limit, writer, pending, commits>>

\* TaskReview serializes new grants behind an unacknowledged batch.
Dispatch ==
  /\ pending = "none" /\ Cardinality(live) < limit
  /\ \/ /\ step = "paused" /\ step' = "moving" /\ live' = live \cup {"move"}
     \/ /\ step = "moved" /\ step' = "resumed" /\ live' = live \cup {"fresh"}
  /\ UNCHANGED <<limit, writer, pending, commits>>

Permit ==
  /\ pending = "none" /\ pending' \in live \ commits
  /\ UNCHANGED <<limit, writer, step, live, commits>>

Publish ==
  /\ pending # "none" /\ pending' = "none"
  /\ commits' = IF pending \in live THEN commits \cup {pending} ELSE commits
  /\ UNCHANGED <<limit, writer, step, live>>

Complete ==
  /\ pending = "none"
  /\ \/ /\ "nav" \in live /\ live' = live \ {"nav"} /\ step' = step
     \/ /\ step = "moving" /\ live' = live \ {"move"} /\ step' = "moved"
     \/ /\ step = "resumed" /\ live' = live \ {"fresh"} /\ step' = "done"
  /\ UNCHANGED <<limit, writer, pending, commits>>

Check ==
  /\ step = "done" /\ live = {} /\ pending = "none"
  /\ step' = "checking"
  /\ UNCHANGED <<limit, writer, live, pending, commits>>

Stop ==
  /\ writer = "turn" /\ writer' = "manual" /\ step' = "stopped"
  /\ live' = {}
  /\ UNCHANGED <<limit, pending, commits>>

Next == Pause \/ Dispatch \/ Permit \/ Publish \/ Complete \/ Check \/ Stop
Spec == Init /\ [][Next]_vars
Held == (writer = "turn") = (step # "stopped")
Slots == Cardinality(live) <= limit
Released == step \in {"paused", "moved"} => live \subseteq {"nav"}
Fresh == step = "resumed" => live \ {"nav"} = {"fresh"}
Closed == step \in {"checking", "stopped"} => live = {}
CanTakeOver == (step \in {"paused", "moved"} /\ pending = "none") => ENABLED Dispatch
Isolated == [][Pause => ("nav" \in live) = ("nav" \in live') /\ commits' = commits]_vars
Authorized == [][commits' # commits => pending \in live /\ writer = "turn"]_vars
====
