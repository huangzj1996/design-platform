---- MODULE AssignmentTurn ----
EXTENDS Naturals
CONSTANT ConfirmAssignment
VARIABLES writer, issued, live, stage, request, commits, history
vars == <<writer, issued, live, stage, request, commits, history>>

Init ==
  /\ writer = "turn" /\ issued = 0 /\ live = 0
  /\ stage = "idle" /\ request = 0
  /\ commits = [i \in 1..2 |-> 0] /\ history = 0

Delegate ==
  /\ writer = "turn" /\ live = 0 /\ issued < 2
  /\ issued' = issued + 1 /\ live' = issued'
  /\ UNCHANGED <<writer, stage, request, commits, history>>

Revoke ==
  /\ live # 0 /\ live' = 0
  /\ UNCHANGED <<writer, issued, stage, request, commits, history>>

Prepare ==
  /\ stage = "idle" /\ live # 0 /\ commits[live] = 0
  /\ stage' = "queued" /\ request' = live
  /\ UNCHANGED <<writer, issued, live, commits, history>>

Permit ==
  /\ stage = "queued"
  /\ stage' = IF request = live THEN "permitted" ELSE "idle"
  /\ UNCHANGED <<writer, issued, live, request, commits, history>>

Publish ==
  /\ stage = "permitted" /\ stage' = "reply"
  /\ commits' = IF writer = "turn" /\ (~ConfirmAssignment \/ request = live)
                THEN [commits EXCEPT ![request] = @ + 1] ELSE commits
  /\ UNCHANGED <<writer, issued, live, request, history>>

Reply ==
  /\ stage = "reply" /\ stage' = "idle"
  /\ UNCHANGED <<writer, issued, live, request, commits, history>>

Stop ==
  /\ writer = "turn" /\ writer' = "manual" /\ live' = 0
  /\ history' = IF commits[1] + commits[2] > 0 THEN 1 ELSE 0
  /\ UNCHANGED <<issued, stage, request, commits>>

Next == Delegate \/ Revoke \/ Prepare \/ Permit \/ Publish \/ Reply \/ Stop
Spec == Init /\ [][Next]_vars
SingleWriter == live # 0 => writer = "turn" /\ live = issued
OneBatchEach == \A i \in 1..2: commits[i] <= 1
OneHistory == history = IF writer = "manual" /\ commits[1]+commits[2] > 0 THEN 1 ELSE 0
Authorized == [][commits' # commits => request = live /\ live # 0 /\ writer = "turn"]_vars
HoldLock == [][Revoke => writer' = "turn"]_vars
====
