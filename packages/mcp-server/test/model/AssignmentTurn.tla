---- MODULE AssignmentTurn ----
EXTENDS Naturals
CONSTANT ConfirmAssignment
VARIABLES writer, issued, live, stage, request, commits, history, shutdown
vars == <<writer, issued, live, stage, request, commits, history, shutdown>>

Init ==
  /\ shutdown = "active"
  /\ writer = "turn" /\ issued = 0 /\ live = {}
  /\ stage = "idle" /\ request = 0
  /\ commits = [i \in 1..2 |-> 0] /\ history = 0

Delegate ==
  /\ writer = "turn" /\ issued < 2
  /\ issued' = issued + 1 /\ live' = live \cup {issued'}
  /\ UNCHANGED <<writer, stage, request, commits, history>>

Revoke ==
  /\ \E id \in live: live' = live \ {id}
  /\ UNCHANGED <<writer, issued, stage, request, commits, history>>

Prepare ==
  /\ stage = "idle" /\ stage' = "queued"
  /\ \E id \in live: commits[id] = 0 /\ request' = id
  /\ UNCHANGED <<writer, issued, live, commits, history>>

Permit ==
  /\ stage = "queued"
  /\ stage' = IF request \in live THEN "permitted" ELSE "idle"
  /\ UNCHANGED <<writer, issued, live, request, commits, history>>

Publish ==
  /\ stage = "permitted" /\ stage' = "reply"
  /\ commits' = IF writer = "turn" /\ (~ConfirmAssignment \/ request \in live)
                THEN [commits EXCEPT ![request] = @ + 1] ELSE commits
  /\ UNCHANGED <<writer, issued, live, request, history>>

Reply ==
  /\ stage = "reply" /\ stage' = "idle"
  /\ UNCHANGED <<writer, issued, live, request, commits, history>>

Stop ==
  /\ writer = "turn" /\ writer' = "manual" /\ live' = {}
  /\ history' = IF commits[1] + commits[2] > 0 THEN 1 ELSE 0
  /\ UNCHANGED <<issued, stage, request, commits>>

Unknown ==
  /\ stage # "idle"
  /\ Stop
  /\ shutdown' = "unknown"

Cleanup ==
  /\ shutdown \in {"stopped", "unknown"}
  /\ shutdown' = "cleaned"
  /\ UNCHANGED <<writer, issued, live, stage, request, commits, history>>

Next ==
  \/ (Delegate \/ Revoke \/ Prepare \/ Permit \/ Publish \/ Reply) /\ UNCHANGED shutdown
  \/ Stop /\ shutdown' = "stopped"
  \/ Unknown
  \/ Cleanup
Spec == Init /\ [][Next]_vars
Revoked == shutdown # "active" => live = {} /\ writer = "manual"
NoReplay == [][shutdown # "active" => UNCHANGED <<issued, commits, history>>]_vars
SingleWriter == live # {} => writer = "turn" /\ live \subseteq 1..issued
OneBatchEach == \A i \in 1..2: commits[i] <= 1
OneHistory == history = IF writer = "manual" /\ commits[1]+commits[2] > 0 THEN 1 ELSE 0
Authorized == [][commits' # commits => request \in live /\ writer = "turn"]_vars
HoldLock == [][Revoke => writer' = "turn"]_vars
====
